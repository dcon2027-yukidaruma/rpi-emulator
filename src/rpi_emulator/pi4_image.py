"""Prepare one compressed QEMU microSD from a verified Raspberry Pi OS Lite image."""

import argparse
import fcntl
import hashlib
import json
import lzma
import os
import shutil
import struct
import subprocess
import tempfile
from pathlib import Path
from urllib.request import urlopen

GIB = 1024**3
STATE = Path(".pi4")
RELEASE = "2026-12-11"
OS_NAME = f"{RELEASE}-raspios-trixie-arm64-lite.img.xz"
ARTIFACTS = {
    "raspios-lite.img.xz": (
        f"https://downloads.raspberrypi.com/raspios_lite_arm64/images/raspios_lite_arm64-{RELEASE}/{OS_NAME}",
        "90ecad90745ae6eaaed5d3ae1641496ad076d77a9117a752ed98afbbd6ad92d4",
        650_000_000,
    ),
    "yukimiru_client-0.3.0-py3-none-any.whl": (
        "https://github.com/dcon2027-yukidaruma/yukimiru-client/releases/download/"
        "offline-83d3f6152b88/yukimiru_client-0.3.0-py3-none-any.whl",
        "1f3936eabd904790fb03bb3aaefd1a0874e0d59a4cc7ee8214aba56c69bfd137",
        100_000,
    ),
    "pyserial-3.5-py2.py3-none-any.whl": (
        "https://files.pythonhosted.org/packages/07/bc/587a445451b253b285629263eb51c2d8e9bcea4fc97826266d186f96f558/"
        "pyserial-3.5-py2.py3-none-any.whl",
        "c4451db6ba391ca6ca299fb3ec7bae67a5c55dde170964c7a14ceefec02f2cf0",
        100_000,
    ),
}
BOOT_FILES = ("kernel8.img", "initramfs8", "bcm2711-rpi-4-b.dtb")
CARD = "microsd.qcow2"
CONFIG = "boot.json"
MGMT_UART = "/soc/serial@7e201000"
SENSOR_UART = "/soc/serial@7e215040"


def artifact(name: str, directory: Path) -> Path:
    url, expected, limit = ARTIFACTS[name]
    file = directory / name
    if not file.exists():
        print(f"Downloading {name}", flush=True)
        draft = file.with_suffix(file.suffix + ".download")
        try:
            with urlopen(url, timeout=60) as response, draft.open("wb") as output:
                remaining = limit
                while chunk := response.read(1024 * 1024):
                    remaining -= len(chunk)
                    if remaining < 0:
                        raise ValueError(f"Download exceeded the size limit: {name}")
                    output.write(chunk)
            verify_artifact(draft, expected)
            draft.replace(file)
        finally:
            draft.unlink(missing_ok=True)
    else:
        verify_artifact(file, expected)
    return file


def verify_artifact(path: Path, expected: str):
    with path.open("rb") as file:
        if hashlib.file_digest(file, "sha256").hexdigest() != expected:
            raise ValueError(f"SHA-256 mismatch: {path.name}")


def sparse_raw(compressed: Path, raw: Path):
    size = 0
    with lzma.open(compressed, "rb") as source, raw.open("wb") as target:
        while block := source.read(1024 * 1024):
            size += len(block)
            if size > 4 * GIB:
                raise ValueError("Raspberry Pi OS image exceeded its size limit")
            if block.strip(b"\0"):
                target.write(block)
            else:
                target.seek(len(block), os.SEEK_CUR)
        if not size:
            raise ValueError("Raspberry Pi OS image is empty")
        # The SD model expects a power-of-two virtual capacity.
        target.truncate(1 << (size - 1).bit_length())


def boot_offset(raw: Path) -> int:
    with raw.open("rb") as file:
        mbr = file.read(512)
    if len(mbr) != 512 or mbr[510:512] != b"\x55\xaa" or mbr[450] not in {0x0B, 0x0C}:
        raise ValueError("Expected Raspberry Pi OS MBR and first FAT32 partition")
    return struct.unpack_from("<I", mbr, 454)[0] * 512


def qemu_kernel_args(root: str) -> str:
    # QEMU boots the stock kernel directly, without the Pi firmware's config.txt overlays.
    return (
        f"{root} rootfstype=ext4 rw rootwait fsck.mode=skip "
        "console=ttyAMA0,115200 earlycon=pl011,mmio32,0xfe201000 "
        "loglevel=5 panic=1 8250.nr_uarts=4 systemd.mask=serial-getty@ttyAMA0.service "
        "systemd.mask=rpi-resize.service systemd.mask=rpi-resize-swap-file.service "
        "systemd.mask=dev-zram0.swap systemd.mask=regenerate_ssh_host_keys.service "
        "systemd.mask=ldconfig.service "
        "systemd.run=/boot/firmware/yukimiru-guest.sh systemd.unit=kernel-command-line.target"
    )


def configure_board(board: Path):
    def put(kind, node, name, *values):
        subprocess.run(["fdtput", "-t", kind, board, node, name, *values], check=True)

    for node in (MGMT_UART, SENSOR_UART):
        put("s", node, "status", "okay")
    for alias, node in (("serial0", MGMT_UART), ("serial1", SENSOR_UART)):
        put("s", "/aliases", alias, node)

    # The firmware normally seeds UART clocks. Direct boot starts with them unset.
    for name, phandle, frequency in (
        ("aux", "1000", 250_000_000),
        ("pl011", "1001", 48_000_000),
    ):
        node = f"/clocks/emulator-{name}"
        subprocess.run(["fdtput", "-c", board, node], check=True)
        put("s", node, "compatible", "fixed-clock")
        put("x", node, "#clock-cells", "0")
        put("u", node, "clock-frequency", str(frequency))
        put("x", node, "phandle", phandle)
    put("x", "/soc/aux@7e215000", "clocks", "1000")
    put("x", SENSOR_UART, "clocks", "1000")
    put("u", SENSOR_UART, "clock-frequency", "250000000")
    put("x", MGMT_UART, "clocks", "1001", "1001")
    subprocess.run(["fdtput", "-d", board, SENSOR_UART, "skip-init"], check=True)

    # Mirror the Pi firmware's dwc2 host overlay for the private USB serial link.
    usb = "/soc/usb@7e980000"
    put("s", usb, "compatible", "brcm,bcm2835-usb")
    put("s", usb, "dr_mode", "host")
    put("s", usb, "status", "okay")

    # The stock initramfs disarms the watchdog. Its PM register write resets QEMU.
    put("s", "/soc/watchdog@7e100000", "status", "disabled")


def build(state: Path):
    state.mkdir(parents=True, exist_ok=True)
    with (state / ".prepare.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if (state / CONFIG).is_file():
            print(f"Using existing Raspberry Pi OS microSD at {state}", flush=True)
            return
        if (state / CARD).exists():
            raise ValueError(f"Found an existing microSD image without {CONFIG}: {state}")
        if shutil.disk_usage(state).free < 6 * GIB:
            raise ValueError(
                "Pi 4 image preparation needs 6 GiB of free space for temporary files"
            )
        archive = artifact("raspios-lite.img.xz", state)
        with tempfile.TemporaryDirectory(dir=state) as temp:
            work = Path(temp)
            raw = work / "raspios.img"
            print("Expanding the official image as a sparse working file", flush=True)
            sparse_raw(archive, raw)
            fat = f"{raw}@@{boot_offset(raw)}"

            def mcopy(*args):
                subprocess.run(["mcopy", "-i", fat, *args], check=True)

            for name in (*BOOT_FILES, "cmdline.txt"):
                mcopy(f"::{name}", str(work / name))
            root = next(
                (
                    flag
                    for flag in (work / "cmdline.txt").read_text().split()
                    if flag.startswith("root=PARTUUID=")
                ),
                None,
            )
            if not root:
                raise ValueError("Raspberry Pi OS cmdline did not specify its root PARTUUID")
            configure_board(work / BOOT_FILES[2])
            launcher = work / "yukimiru-guest.sh"
            launcher.write_text(
                "#!/bin/sh\nexec /usr/bin/python3 /boot/firmware/pi4_guest.py\n"
            )
            mcopy(str(launcher), "::yukimiru-guest.sh")
            mcopy(str(Path(__file__).with_name("pi4_guest.py")), "::pi4_guest.py")
            for name in ARTIFACTS:
                if name.endswith(".whl"):
                    mcopy(str(artifact(name, work)), f"::{name}")
            print("Compressing the writable microSD image", flush=True)
            subprocess.run(
                [
                    "qemu-img",
                    "convert",
                    "-c",
                    "-f",
                    "raw",
                    "-O",
                    "qcow2",
                    "-o",
                    "compression_type=zstd",
                    raw,
                    work / CARD,
                ],
                check=True,
            )
            (work / CONFIG).write_text(
                json.dumps({"release": RELEASE, "kernel_args": qemu_kernel_args(root)})
            )
            for name in (*BOOT_FILES, CARD, CONFIG):
                (work / name).replace(state / name)
        archive.unlink()
        bytes_used = (state / CARD).stat().st_blocks * 512
        print(f"Ready: microSD uses {bytes_used / 1024**2:.0f} MiB on disk", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--state", type=Path, default=STATE)
    args = parser.parse_args()
    try:
        build(args.state.resolve())
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"Pi 4 image: {error}\n")


if __name__ == "__main__":
    main()
