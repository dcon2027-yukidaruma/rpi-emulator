import argparse
import json
import os
import signal
from functools import partial
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from yukimiru.sensors import SENSORS, SensorError, collect, pin_map

from .emulator import PRESETS, Emulator, example
from .pi4 import Pi4, Pi4Error

# Header in physical order, top to bottom. Integers are BCM numbers.
HEADER = (
    "3V3",
    "5V",
    2,
    "5V",
    3,
    "GND",
    4,
    14,
    "GND",
    15,
    17,
    18,
    27,
    "GND",
    22,
    23,
    "3V3",
    24,
    10,
    "GND",
    9,
    25,
    11,
    8,
    "GND",
    7,
    0,
    1,
    5,
    "GND",
    6,
    12,
    13,
    "GND",
    19,
    16,
    26,
    20,
    "GND",
    21,
)
MAX_BODY = 128 * 1024


def catalog():
    return {
        "devices": pin_map(),
        "header": [
            {
                "physical": number,
                "bcm": item if isinstance(item, int) else None,
                "name": f"GPIO{item}" if isinstance(item, int) else item,
            }
            for number, item in enumerate(HEADER, 1)
        ],
        "presets": ["empty", *PRESETS],
        "defaults": example("normal"),
    }


def sen0598_frame(emulator: Emulator):
    try:
        sample = emulator.read("uart")
    except SensorError:
        return None
    if not isinstance(sample, str):
        return None
    try:
        return bytes.fromhex(sample)[:4]
    except ValueError:
        return None


class Handler(SimpleHTTPRequestHandler):
    timeout = 10

    def __init__(self, *args, guest: Pi4, **kwargs):
        self.guest = guest
        super().__init__(*args, **kwargs)

    def send_json(self, payload, status=HTTPStatus.OK):
        body = json.dumps(payload, ensure_ascii=False, allow_nan=False).encode()
        self.send_json_bytes(body, status)

    def send_json_bytes(self, body, status=HTTPStatus.OK):
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == "/api/catalog":
            self.send_json(catalog())
        elif path.startswith("/api/preset/"):
            name = path.removeprefix("/api/preset/")
            if name == "empty":
                self.send_json({"sensors": {}})
            elif name in PRESETS:
                self.send_json(example(name))
            else:
                self.send_json({"error": "unknown preset"}, HTTPStatus.NOT_FOUND)
        elif path == "/api/pi4":
            self.guest_response("info")
        elif path == "/api/sd":
            self.guest_response("list")
        elif path.startswith("/api/sd/"):
            self.guest_response("read", filename=path.removeprefix("/api/sd/"))
        elif path.startswith("/api/"):
            self.send_json({"error": "unknown endpoint"}, HTTPStatus.NOT_FOUND)
        else:
            super().do_GET()

    def guest_response(self, action, **fields):
        try:
            result = self.guest.request(action, **fields)
        except FileNotFoundError:
            self.send_json({"error": "保存ファイルが見つかりません。"}, HTTPStatus.NOT_FOUND)
        except Pi4Error as error:
            self.send_json({"error": str(error)}, HTTPStatus.SERVICE_UNAVAILABLE)
        else:
            if action == "read":
                self.send_json_bytes(result["document"].encode("utf-8"))
            else:
                self.send_json(
                    result, HTTPStatus.CREATED if action == "capture" else HTTPStatus.OK
                )

    def do_POST(self):
        path = urlsplit(self.path).path
        if path not in {"/api/validate", "/api/capture"}:
            self.send_json({"error": "unknown endpoint"}, HTTPStatus.NOT_FOUND)
            return
        if self.headers.get_content_type() != "application/json":
            self.send_json({"error": "expected JSON"}, HTTPStatus.UNSUPPORTED_MEDIA_TYPE)
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= MAX_BODY:
                self.send_json(
                    {"error": "invalid body size"}, HTTPStatus.REQUEST_ENTITY_TOO_LARGE
                )
                return
            scenario = json.loads(self.rfile.read(length))
            emulator = Emulator(scenario)
        except (ValueError, RecursionError) as error:
            self.send_json({"error": str(error)}, HTTPStatus.BAD_REQUEST)
            return
        except TimeoutError:
            self.close_connection = True
            return

        if path == "/api/capture":
            self.guest_response("capture", frame=sen0598_frame(emulator))
        else:
            self.send_json({"readings": collect(emulator, list(SENSORS))})

    def list_directory(self, path):
        self.send_error(HTTPStatus.NOT_FOUND)
        return None


def make_server(host, port, directory, guest):
    return ThreadingHTTPServer(
        (host, port), partial(Handler, directory=str(directory), guest=guest)
    )


def main():
    args = argparse.ArgumentParser(description="Serve the local Raspberry Pi 4 workbench")
    args.add_argument("--host", default="127.0.0.1")
    args.add_argument("--port", type=int, default=8765)
    args.add_argument("--static", type=Path, default=Path("web/dist"))
    args.add_argument(
        "--pi4", type=Path, default=Path(os.environ.get("RPI_EMULATOR_PI4", ".pi4"))
    )
    options = args.parse_args()
    guest = Pi4(options.pi4)

    def stop(_signal, _frame):
        raise SystemExit

    signal.signal(signal.SIGTERM, stop)
    try:
        with make_server(options.host, options.port, options.static, guest) as server:
            print(
                f"Raspberry Pi workbench at http://{options.host}:{options.port}", flush=True
            )
            server.serve_forever()
    finally:
        guest.close()


if __name__ == "__main__":
    main()
