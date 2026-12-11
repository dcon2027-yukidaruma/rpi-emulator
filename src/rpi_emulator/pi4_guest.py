"""Runs inside Raspberry Pi OS. The product wheel performs the hardware reads."""

import base64
import hashlib
import json
import os
import platform
import re
import subprocess
import sys
import termios
import tty
from datetime import UTC, datetime
from pathlib import Path
from time import CLOCK_REALTIME, clock_settime_ns, sleep
from uuid import uuid4

BOOT = Path("/boot/firmware")
RECORDS = Path("/var/lib/yukimiru/measurements")
CHECK_WHEEL = Path("/run/yukimiru-ci")
WHEEL_NAME = re.compile(r"yukimiru_client-[\w.!+]+-py3-none-any\.whl", re.ASCII)
MAX_WHEEL = 64 * 1024
MAX_REQUEST = 128 * 1024
PREFIX = b"YUKIMIRU "
NAME = re.compile(r"readings-\d{8}T\d{6}Z-[0-9a-f]{32}\.json")


def board_tty(prefix: str, address: str):
    # Match the parent platform device, not the enumeration order of character devices.
    for device in Path("/sys/class/tty").glob(f"{prefix}*"):
        if f"{address}.serial" in device.resolve().parts:
            node = Path("/dev") / device.name
            if node.exists():
                return node
    return None


def sensor_device() -> Path:
    for _ in range(50):
        if port := board_tty("ttyS", "fe215040"):
            return port
        sleep(0.1)
    raise RuntimeError("Raspberry Pi OS did not expose its mini UART at fe215040")


def guest_info(sensor_port: Path) -> dict:
    root = next(
        line.split(" - ", 1)[1].split()[:2]
        for line in Path("/proc/self/mountinfo").read_text().splitlines()
        if line.split()[4] == "/"
    )
    return {
        "model": Path("/proc/device-tree/model").read_text().rstrip("\0"),
        "os": Path("/etc/rpi-issue").read_text().splitlines()[0],
        "kernel": platform.release(),
        "boot_id": Path("/proc/sys/kernel/random/boot_id").read_text().strip(),
        "root_device": root[1],
        "root_filesystem": root[0],
        "uart_device": str(sensor_port),
    }


def metadata(file: Path) -> dict:
    stat = file.stat()
    return {
        "name": file.name,
        "size": stat.st_size,
        "modified_at": datetime.fromtimestamp(stat.st_mtime, UTC).isoformat(),
    }


def stage_wheel(name: str, encoded: str) -> dict:
    if not WHEEL_NAME.fullmatch(name):
        raise ValueError("Expected a yukimiru-client wheel filename")
    data = base64.b64decode(encoded, validate=True)
    if not 0 < len(data) <= MAX_WHEEL:
        raise ValueError("Invalid yukimiru-client wheel size")
    CHECK_WHEEL.mkdir(exist_ok=True)
    if any(CHECK_WHEEL.iterdir()):
        raise ValueError("A client wheel is already active in this boot")
    (CHECK_WHEEL / name).write_bytes(data)
    return {"wheel_sha256": hashlib.sha256(data).hexdigest()}


def capture(sensor_port: Path, info: dict) -> dict:
    product = list(CHECK_WHEEL.glob("*.whl")) or list(BOOT.glob("yukimiru_client-*.whl"))
    dependencies = BOOT.glob("pyserial-*.whl")
    environment = {
        **os.environ,
        "PYTHONPATH": os.pathsep.join(str(path) for path in (*product, *dependencies)),
    }
    command = [
        sys.executable,
        "-m",
        "yukimiru",
        "read",
        "--sensor",
        "uart",
        "--uart-port",
        str(sensor_port),
        "--json",
    ]
    process = subprocess.run(
        command, env=environment, capture_output=True, timeout=20, check=False
    )
    if process.returncode not in (0, 1):
        raise RuntimeError(
            process.stderr.decode(errors="replace").strip() or "yukimiru read failed"
        )
    reading = json.loads(process.stdout)
    now = datetime.now(UTC)
    record = {
        "recorded_at": now.isoformat(),
        "readings": reading["readings"],
        "guest": info,
    }
    RECORDS.mkdir(parents=True, exist_ok=True)
    target = RECORDS / f"readings-{now:%Y%m%dT%H%M%SZ}-{uuid4().hex}.json"
    draft = target.with_suffix(".tmp")
    try:
        with draft.open("x") as output:
            json.dump(record, output, ensure_ascii=False, allow_nan=False, indent=2)
            output.write("\n")
            output.flush()
            os.fsync(output.fileno())
        draft.replace(target)
        directory = os.open(RECORDS, os.O_RDONLY)
        try:
            os.fsync(directory)
        finally:
            os.close(directory)
    finally:
        draft.unlink(missing_ok=True)
    return {"file": metadata(target), **record}


def dispatch(request: dict, sensor_port: Path, info: dict) -> dict:
    action = request["action"]
    if action == "shutdown":
        return {}
    if action == "info":
        return info
    if action == "stage-wheel":
        return stage_wheel(request["name"], request["data"])
    if action == "capture":
        # Pi 4 has no RTC in this configuration and the guest has no network.
        clock_settime_ns(CLOCK_REALTIME, request["clock_ns"])
        return capture(sensor_port, info)
    if action == "list":
        files = (
            [metadata(file) for file in RECORDS.iterdir() if NAME.fullmatch(file.name)]
            if RECORDS.is_dir()
            else []
        )
        return {"files": sorted(files, key=lambda item: item["modified_at"], reverse=True)}
    if action == "read":
        name = request["filename"]
        if not NAME.fullmatch(name):
            raise FileNotFoundError(name)
        return {"document": (RECORDS / name).read_text(encoding="utf-8")}
    raise ValueError("unknown guest operation")


def main():
    control = Path("/dev/ttyUSB0")
    for _ in range(150):
        if control.exists():
            break
        sleep(0.1)
    fd = os.open(control, os.O_RDWR | os.O_NOCTTY | os.O_NONBLOCK)
    with os.fdopen(fd, "r+b", buffering=0) as link:
        tty.setraw(fd, termios.TCSANOW)
        attrs = termios.tcgetattr(fd)
        attrs[2] |= termios.CLOCAL | termios.CREAD
        termios.tcsetattr(fd, termios.TCSANOW, attrs)
        os.set_blocking(fd, True)
        try:
            sensor_port = sensor_device()
            info = guest_info(sensor_port)
        except (OSError, RuntimeError) as error:
            link.write(
                b"\n" + PREFIX + json.dumps({"boot_error": str(error)}).encode() + b"\n"
            )
            raise
        link.write(b"\n" + PREFIX + json.dumps({"ready": info}).encode() + b"\n")
        with open(link.fileno(), "rb", closefd=False) as incoming:
            while line := incoming.readline(MAX_REQUEST):
                token = None
                try:
                    request = json.loads(line)
                    token = request["id"]
                    response = {"result": dispatch(request, sensor_port, info)}
                except FileNotFoundError:
                    response = {"missing": True}
                except (
                    KeyError,
                    TypeError,
                    ValueError,
                    OSError,
                    RuntimeError,
                    subprocess.SubprocessError,
                ) as error:
                    response = {"error": str(error)}
                reply = (
                    PREFIX
                    + json.dumps({"id": token, **response}, ensure_ascii=False).encode()
                    + b"\n"
                )
                link.write(reply)
                if token == "shutdown" and "result" in response:
                    subprocess.run(["systemctl", "poweroff", "--no-block"], check=False)
                    return


if __name__ == "__main__":
    main()
