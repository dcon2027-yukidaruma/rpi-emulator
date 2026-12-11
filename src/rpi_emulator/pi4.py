"""Run Raspberry Pi OS on QEMU's Raspberry Pi 4 board."""

import json
import os
import select
import socket
import subprocess
import tempfile
from collections import deque
from pathlib import Path
from threading import Lock
from time import monotonic, sleep, time_ns
from uuid import uuid4

from .pi4_image import BOOT_FILES, CARD, CONFIG

PREFIX = b"YUKIMIRU "
MAX_MESSAGE = 1024 * 1024
BOOT_TIMEOUT = 240
READ_TIMEOUT = 25


class Pi4Error(RuntimeError):
    """The Raspberry Pi OS guest is unavailable or did not complete an operation."""


def qemu_command(state: Path, uart: Path) -> list[str]:
    config = json.loads((state / CONFIG).read_text())
    kernel, initrd, dtb = [str(state / name) for name in BOOT_FILES]
    disk = str(state / CARD).replace(",", ",,")
    return [
        "qemu-system-aarch64",
        "-machine",
        "raspi4b",
        "-accel",
        "tcg",
        "-m",
        "2G",
        "-smp",
        "4",
        "-display",
        "none",
        "-monitor",
        "none",
        "-nic",
        "none",
        "-no-reboot",
        "-kernel",
        kernel,
        "-initrd",
        initrd,
        "-dtb",
        dtb,
        "-append",
        config["kernel_args"],
        "-drive",
        f"file={disk},if=sd,format=qcow2",
        "-chardev",
        f"stdio,id=console,signal=off,logfile={uart.with_name('console.log')}",
        "-serial",
        "chardev:console",
        "-chardev",
        f"socket,id=sen0598,path={uart},server=on,wait=off",
        "-serial",
        "chardev:sen0598",
        "-usb",
        "-chardev",
        f"socket,id=control,path={uart.with_name('control.sock')},server=on,wait=off",
        "-device",
        "usb-serial,chardev=control",
    ]


class Pi4:
    def __init__(self, state: Path):
        self.state = state.resolve()
        self.lock = Lock()
        self.process: subprocess.Popen | None = None
        self.runtime: tempfile.TemporaryDirectory | None = None
        self.uart: socket.socket | None = None
        self.control: socket.socket | None = None
        self.buffer = b""
        self.console = b""
        self.log: deque[str] = deque(maxlen=80)
        self.info: dict | None = None

    def _receive(self, deadline: float, match, frame: bytes | None = None) -> dict:
        assert self.process and self.process.stdout and self.uart and self.control
        stdout = self.process.stdout
        while (remaining := deadline - monotonic()) > 0:
            ready = select.select([stdout, self.uart, self.control], [], [], remaining)[0]
            for source in ready:
                if source == stdout:
                    self._read_console(stdout.fileno())
                elif source == self.uart:
                    request = self.uart.recv(4096)
                    if not request:
                        raise Pi4Error(self._diagnostic("QEMU UART disconnected"))
                    if frame and b"\x55" in request:
                        self.uart.sendall(frame)
                        frame = None
                else:
                    reply = self.control.recv(65536)
                    if not reply:
                        raise Pi4Error(self._diagnostic("Guest USB control disconnected"))
                    self.buffer += reply
                    if len(self.buffer) > MAX_MESSAGE:
                        raise Pi4Error("Raspberry Pi OS sent an oversized response")
                    while b"\n" in self.buffer:
                        line, self.buffer = self.buffer.split(b"\n", 1)
                        if line.startswith(PREFIX):
                            message = json.loads(line[len(PREFIX) :])
                            if match(message):
                                return message
        raise Pi4Error(self._diagnostic("Raspberry Pi OS の応答がタイムアウトしました"))

    def _read_console(self, fd: int):
        data = os.read(fd, 65_536)
        if not data:
            raise Pi4Error(self._diagnostic("QEMU exited"))
        self.console += data
        while b"\n" in self.console:
            line, self.console = self.console.split(b"\n", 1)
            self.log.append(line.decode(errors="replace").strip())
            if b"System halted" in line:
                raise Pi4Error(self._diagnostic("Raspberry Pi OS halted"))
        self.console = self.console[-8192:]

    def _diagnostic(self, detail: str) -> str:
        clues = [
            line
            for line in self.log
            if "guest.sh[" in line or "kernel-command-line.service:" in line
        ]
        output = " ".join(clues[-8:] or list(self.log)[-8:]).strip()
        return f"{detail} ({output[-1000:]})" if output else detail

    def _start(self):
        if self.process and self.process.poll() is None and self.info:
            return
        self._close()
        if not (self.state / CONFIG).is_file():
            raise Pi4Error("Pi 4 の microSD を準備してください。手順は README にあります。")
        self.runtime = tempfile.TemporaryDirectory(prefix="pi4-")
        channel = Path(self.runtime.name) / "uart.sock"
        self.process = subprocess.Popen(
            qemu_command(self.state, channel),
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            bufsize=0,
        )
        deadline = monotonic() + BOOT_TIMEOUT
        self.uart = self._connect(channel, deadline)
        self.control = self._connect(channel.with_name("control.sock"), deadline)
        ready = self._receive(
            deadline, lambda reply: "ready" in reply or "boot_error" in reply
        )
        if "boot_error" in ready:
            raise Pi4Error(ready["boot_error"])
        self.info = ready["ready"]

    def _connect(self, path: Path, deadline: float):
        assert self.process and self.process.stdout
        link = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        link.settimeout(3)
        try:
            while True:
                try:
                    link.connect(str(path))
                    return link
                except (FileNotFoundError, ConnectionRefusedError) as error:
                    if self.process.poll() is not None:
                        diagnostic = self.process.stdout.read(4096).decode(errors="replace")
                        raise Pi4Error(f"QEMU startup failed: {diagnostic}") from error
                    if monotonic() >= deadline:
                        raise Pi4Error(f"QEMU did not open {path.name}") from error
                    sleep(0.05)
        except BaseException:
            link.close()
            raise

    def request(self, action: str, *, frame: bytes | None = None, **fields) -> dict:
        with self.lock:
            try:
                self._start()
                token = uuid4().hex
                assert self.control
                if action == "capture":
                    fields["clock_ns"] = time_ns()
                request = json.dumps({"id": token, "action": action, **fields}).encode()
                self.control.sendall(request + b"\n")
                reply = self._receive(
                    monotonic() + READ_TIMEOUT, lambda item: item.get("id") == token, frame
                )
            except (OSError, ValueError, Pi4Error) as error:
                self._close()
                raise Pi4Error(str(error)) from error
            if reply.get("missing"):
                raise FileNotFoundError(fields.get("filename"))
            if "error" in reply:
                raise Pi4Error(reply["error"])
            return reply["result"]

    def _close(self):
        if self.process:
            if self.process.poll() is None:
                if self.info and self.control:
                    try:
                        self.control.sendall(b'{"id":"shutdown","action":"shutdown"}\n')
                        self.process.wait(timeout=8)
                    except (OSError, subprocess.TimeoutExpired):
                        pass
                if self.process.poll() is None:
                    self.process.terminate()
                    try:
                        self.process.wait(timeout=4)
                    except subprocess.TimeoutExpired:
                        self.process.kill()
                        self.process.wait()
            if self.process.stdout:
                self.process.stdout.close()
        for link in (self.control, self.uart):
            if link:
                link.close()
        if self.runtime:
            self.runtime.cleanup()
        self.process = self.uart = self.control = self.runtime = self.info = None
        self.buffer = self.console = b""
        self.log.clear()

    def close(self):
        with self.lock:
            self._close()
