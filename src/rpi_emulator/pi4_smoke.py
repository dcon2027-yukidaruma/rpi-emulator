"""Check a freshly built product wheel using the private Pi 4 guest link."""

import argparse
import base64
import hashlib
import json
import sys
from pathlib import Path

from .pi4 import Pi4, Pi4Error
from .pi4_guest import MAX_WHEEL


def check(guest: Pi4, name: str, wheel: bytes) -> dict:
    expected = hashlib.sha256(wheel).hexdigest()
    result = guest.request("stage-wheel", name=name, data=base64.b64encode(wheel).decode())
    if result["wheel_sha256"] != expected:
        raise Pi4Error("Guest wheel checksum mismatch")
    info = guest.request("info")
    for frame, distance in (("ff 07 a1 a7", 1953), (None, None), ("ff 00 14 13", 20)):
        result = guest.request("capture", frame=bytes.fromhex(frame) if frame else None)
        if result["guest"]["boot_id"] != info["boot_id"]:
            raise Pi4Error("Guest rebooted after staging the candidate wheel")
        reading = result["readings"]["uart"]
        if frame:
            if reading["status"] != "ok" or reading["values"]["distance_mm"] != distance:
                raise Pi4Error(f"Unexpected UART reading: {reading}")
        elif reading[
            "status"
        ] != "read_error" or "no complete SEN0598 frame" not in reading.get("error", ""):
            raise Pi4Error(f"Expected a UART timeout: {reading}")
        document = json.loads(
            guest.request("read", filename=result["file"]["name"])["document"]
        )
        if document != {key: value for key, value in result.items() if key != "file"}:
            raise Pi4Error("Guest microSD read-back mismatch")
    return {"wheel_sha256": expected, "guest": info, "cases": 3}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--state", type=Path, required=True)
    parser.add_argument("--wheel-name", required=True)
    options = parser.parse_args()
    wheel = sys.stdin.buffer.read(MAX_WHEEL + 1)
    if not 0 < len(wheel) <= MAX_WHEEL:
        parser.error("Invalid wheel size")
    guest = Pi4(options.state)
    try:
        print(json.dumps(check(guest, options.wheel_name, wheel), indent=2))
    finally:
        guest.close()


if __name__ == "__main__":
    main()
