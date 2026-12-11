import io
import json
import lzma
import struct
import subprocess
import sys

import pytest

from rpi_emulator import pi4, pi4_guest, pi4_image

MODEL = "Raspberry Pi 4 Model B"
FAKE_QEMU = r"""
import json, pathlib, socket, sys

uart = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
uart.bind(sys.argv[1])
uart.listen()
management = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
management.bind(str(pathlib.Path(sys.argv[1]).with_name("control.sock")))
management.listen()
channel, _ = uart.accept()
control, _ = management.accept()
print("boot log", flush=True)
def reply(message):
    control.sendall(("YUKIMIRU " + json.dumps(message) + "\n").encode())
reply({"ready":{"model":"Raspberry Pi 4 Model B"}})
for line in control.makefile("r"):
    request = json.loads(line)
    result = {}
    if request["action"] == "shutdown":
        break
    if request["action"] == "capture":
        channel.sendall(b"\x55")
        result = {"received": channel.recv(4).hex()}
    if request["action"] == "read":
        reply({"id": request["id"], "missing": True})
        continue
    reply({"id": request["id"], "result": result})
"""


def test_qemu_command_uses_pi4_and_a_writable_sd_card(tmp_path):
    (tmp_path / pi4_image.CONFIG).write_text('{"kernel_args":"root=PARTUUID=abcdef-02"}')
    args = pi4.qemu_command(tmp_path, tmp_path / "uart.sock")
    assert args[args.index("-machine") + 1] == "raspi4b"
    assert "if=sd,format=qcow2" in args[args.index("-drive") + 1]
    assert args[args.index("-nic") + 1] == "none"


def test_bridge_answers_only_the_virtual_uart_and_closes(tmp_path, monkeypatch):
    (tmp_path / pi4_image.CONFIG).touch()
    monkeypatch.setattr(
        pi4,
        "qemu_command",
        lambda _, uart: [sys.executable, "-u", "-c", FAKE_QEMU, str(uart)],
    )
    vm = pi4.Pi4(tmp_path)
    try:
        assert vm.request("capture", frame=b"\xff\x00\x14\x13") == {"received": "ff001413"}
        assert vm.info == {"model": MODEL}
        with pytest.raises(FileNotFoundError):
            vm.request("read", filename="missing.json")
        assert vm.request("list") == {}
    finally:
        vm.close()
    assert vm.process is None


def test_missing_vm_is_an_error_instead_of_a_mock_result(tmp_path):
    vm = pi4.Pi4(tmp_path)
    with pytest.raises(pi4.Pi4Error, match="microSD"):
        vm.request("capture")
    assert vm.process is None


def test_boot_failure_preserves_qemu_diagnostics(tmp_path, monkeypatch):
    (tmp_path / pi4_image.CONFIG).touch()
    monkeypatch.setattr(
        pi4, "qemu_command", lambda *_: [sys.executable, "-c", "raise SystemExit('bad sd')"]
    )
    vm = pi4.Pi4(tmp_path)
    with pytest.raises(pi4.Pi4Error, match="bad sd"):
        vm.request("info")
    assert vm.runtime is None


def test_image_uses_official_partition_and_discards_the_source(tmp_path, monkeypatch):
    mbr = bytearray(512)
    mbr[450] = 0x0C
    struct.pack_into("<I", mbr, 454, 2048)
    mbr[510:] = b"\x55\xaa"
    archive = lzma.compress(bytes(mbr) + bytes(1024 * 1024))
    from hashlib import sha256

    assets = {"raspios-lite.img.xz": archive, "example.whl": b"wheel"}
    monkeypatch.setattr(
        pi4_image,
        "ARTIFACTS",
        {
            name: (f"https://example.invalid/{name}", sha256(data).hexdigest(), 2**20)
            for name, data in assets.items()
        },
    )
    monkeypatch.setattr(
        pi4_image, "urlopen", lambda url, **_: io.BytesIO(assets[url.rsplit("/", 1)[1]])
    )

    def external(command, check):
        assert check
        if command[0] == "mcopy" and command[3].startswith("::"):
            destination = tmp_path / command[4]
            contents = (
                b"root=PARTUUID=12345678-02 rootwait\n"
                if destination.name == "cmdline.txt"
                else b"boot"
            )
            destination.write_bytes(contents)
        elif command[0] == "qemu-img":
            command[-1].write_bytes(b"qcow2")

    monkeypatch.setattr(pi4_image.subprocess, "run", external)
    pi4_image.build(tmp_path)
    assert not (tmp_path / "raspios-lite.img.xz").exists()
    assert (tmp_path / pi4_image.CARD).read_bytes() == b"qcow2"
    assert (
        "root=PARTUUID=12345678-02"
        in json.loads((tmp_path / pi4_image.CONFIG).read_text())["kernel_args"]
    )
    pi4_image.build(tmp_path)


def test_image_rejects_an_unverified_download(tmp_path, monkeypatch):
    monkeypatch.setattr(pi4_image, "urlopen", lambda *_, **__: io.BytesIO(b"not the image"))
    with pytest.raises(ValueError, match="SHA-256"):
        pi4_image.artifact("raspios-lite.img.xz", tmp_path)
    assert not list(tmp_path.iterdir())


def test_guest_persists_the_real_command_output(tmp_path, monkeypatch):
    monkeypatch.setattr(pi4_guest, "RECORDS", tmp_path / "guest-disk")
    synced = []
    monkeypatch.setattr(
        pi4_guest, "clock_settime_ns", lambda clock, value: synced.append((clock, value))
    )
    port = tmp_path / "ttyS0"
    info = {"model": MODEL}

    def product(command, **_):
        assert command[1:] == [
            "-m",
            "yukimiru",
            "read",
            "--sensor",
            "uart",
            "--uart-port",
            str(port),
            "--json",
        ]
        return subprocess.CompletedProcess(
            command, 0, b'{"mode":"read","readings":{"uart":{"status":"ok"}}}', b""
        )

    monkeypatch.setattr(pi4_guest.subprocess, "run", product)
    assert pi4_guest.dispatch({"action": "info"}, port, info) == info
    assert pi4_guest.dispatch({"action": "list"}, port, info) == {"files": []}
    wall_time = 1797000000000000000
    result = pi4_guest.dispatch({"action": "capture", "clock_ns": wall_time}, port, info)
    assert synced == [(pi4_guest.CLOCK_REALTIME, wall_time)]
    file = result.pop("file")
    assert pi4_guest.dispatch({"action": "list"}, port, info) == {"files": [file]}
    saved = pi4_guest.dispatch({"action": "read", "filename": file["name"]}, port, info)
    assert json.loads(saved["document"]) == result
    assert result["guest"] == info
    with pytest.raises(FileNotFoundError):
        pi4_guest.dispatch({"action": "read", "filename": "../outside"}, port, info)
    with pytest.raises(ValueError):
        pi4_guest.dispatch({"action": "unknown"}, port, info)


def test_guest_selects_the_ci_wheel_for_this_boot(tmp_path, monkeypatch):
    from base64 import b64encode
    from hashlib import sha256

    boot = tmp_path / "boot"
    boot.mkdir()
    default = boot / "yukimiru_client-0.3.0-py3-none-any.whl"
    serial = boot / "pyserial-3.5-py2.py3-none-any.whl"
    for wheel in (default, serial):
        wheel.touch()
    volatile = tmp_path / "volatile"
    monkeypatch.setattr(pi4_guest, "BOOT", boot)
    monkeypatch.setattr(pi4_guest, "RECORDS", tmp_path / "sd")
    monkeypatch.setattr(pi4_guest, "CHECK_WHEEL", volatile)

    def product(command, *, env, **kwargs):
        assert env["PYTHONPATH"].split(pi4_guest.os.pathsep) == [
            str(volatile / name),
            str(serial),
        ]
        return subprocess.CompletedProcess(command, 0, b'{"readings":{}}')

    monkeypatch.setattr(pi4_guest.subprocess, "run", product)
    name = "yukimiru_client-0.4.0-py3-none-any.whl"
    with pytest.raises(ValueError, match="filename"):
        pi4_guest.stage_wheel("../" + name, "YQ==")
    with pytest.raises(ValueError, match="size"):
        pi4_guest.stage_wheel(name, "")
    data = b"wheel built from the commit under test"
    encoded = b64encode(data).decode()
    result = pi4_guest.dispatch(
        {"action": "stage-wheel", "name": name, "data": encoded}, boot, {}
    )
    assert result == {"wheel_sha256": sha256(data).hexdigest()}
    with pytest.raises(ValueError, match="already active"):
        pi4_guest.stage_wheel(name, encoded)
    assert pi4_guest.capture(boot, {})["readings"] == {}
    assert default.read_bytes() == b""


def test_cli_checks_wheel_digest_and_guest_uart_cases(monkeypatch, capsys):
    from hashlib import sha256

    from rpi_emulator import pi4_smoke

    wheel = b"candidate wheel"

    class Guest:
        def __init__(self, path):
            assert path.name == "guest"
            self.closed = False
            self.distance = None
            self.digest = sha256(wheel).hexdigest()

        def request(self, action, **fields):
            if action == "stage-wheel":
                return {"wheel_sha256": self.digest}
            if action == "info":
                return {"model": MODEL, "boot_id": "same-boot"}
            if action == "capture":
                self.distance = (
                    int.from_bytes(fields["frame"][1:3]) if fields["frame"] else None
                )
                return {
                    "file": {"name": "record.json"},
                    "readings": self.readings(),
                    "guest": self.request("info"),
                }
            assert action == "read" and fields["filename"] == "record.json"
            return {
                "document": json.dumps(
                    {"readings": self.readings(), "guest": self.request("info")}
                )
            }

        def readings(self):
            return {
                "uart": {
                    "status": "ok",
                    "values": {"distance_mm": self.distance},
                }
                if self.distance
                else {
                    "status": "read_error",
                    "error": "no complete SEN0598 frame",
                }
            }

        def close(self):
            self.closed = True

    from pathlib import Path

    guest = Guest(Path("guest"))
    monkeypatch.setattr(pi4_smoke, "Pi4", lambda path: guest)
    monkeypatch.setattr(
        pi4_smoke.sys, "stdin", type("Input", (), {"buffer": io.BytesIO(wheel)})()
    )
    monkeypatch.setattr(
        pi4_smoke.sys,
        "argv",
        ["pi4_smoke", "--state", "guest", "--wheel-name", "client.whl"],
    )
    pi4_smoke.main()
    assert json.loads(capsys.readouterr().out)["cases"] == 3
    assert guest.closed
    guest.digest = ""
    with pytest.raises(pi4.Pi4Error, match="checksum"):
        pi4_smoke.check(guest, "client.whl", wheel)
