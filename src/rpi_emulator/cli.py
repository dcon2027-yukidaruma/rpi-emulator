import argparse
import json
import sys
from pathlib import Path

from yukimiru.sensors import SENSORS, collect, pin_map

from .emulator import PRESETS, Emulator, example


def parser():
    command = argparse.ArgumentParser(
        prog="rpi-emulator", description="Raspberry Pi GPIO emulator"
    )
    sub = command.add_subparsers(dest="command", required=True)
    pins = sub.add_parser("pins", help="show BCM GPIO and physical header numbers")
    pins.add_argument("--json", action="store_true")
    fixture = sub.add_parser("example", help="print an editable wiring scenario")
    fixture.add_argument("--preset", choices=PRESETS, default="normal")
    simulator = sub.add_parser("simulate", help="validate a virtual GPIO wiring scenario")
    source = simulator.add_mutually_exclusive_group()
    source.add_argument("--preset", choices=PRESETS, default="normal")
    source.add_argument("--scenario", type=Path)
    simulator.add_argument("--sensor", choices=SENSORS, action="append")
    simulator.add_argument("--json", action="store_true")
    return command


def main(argv=None):
    args = parser().parse_args(argv)
    if args.command == "example":
        print(json.dumps(example(args.preset), ensure_ascii=False, indent=2))
        return 0
    if args.command == "pins":
        mapping = pin_map()
        if args.json:
            print(json.dumps(mapping, indent=2))
        else:
            for name, sensor in mapping.items():
                pins = ", ".join(
                    f"{role}=GPIO{pin['bcm']} (pin {pin['header']})"
                    for role, pin in sensor["pins"].items()
                )
                print(f"{name} [{sensor['bus']}]: {pins}")
        return 0
    try:
        emulator = (
            Emulator.from_file(args.scenario)
            if args.scenario
            else Emulator(example(args.preset))
        )
        chosen = list(dict.fromkeys(args.sensor)) if args.sensor else list(SENSORS)
        readings = collect(emulator, chosen)
    except (OSError, ValueError) as error:
        print(f"rpi-emulator: {error}", file=sys.stderr)
        return 2
    if args.json:
        print(json.dumps({"mode": "simulate", "readings": readings}, indent=2))
    else:
        for name, value in readings.items():
            detail = (
                json.dumps(value["values"], ensure_ascii=False)
                if value["status"] == "ok"
                else value["error"]
            )
            print(f"{name:<12} {value['status']:<13} {detail}")
    return int(any(reading["status"] != "ok" for reading in readings.values()))


def entrypoint():
    raise SystemExit(main())
