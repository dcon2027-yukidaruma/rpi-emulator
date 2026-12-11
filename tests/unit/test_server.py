import json
from threading import Thread
from unittest.mock import Mock
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import pytest

from rpi_emulator.emulator import Emulator, example
from rpi_emulator.pi4 import Pi4Error
from rpi_emulator.server import make_server, sen0598_frame


@pytest.fixture
def guest():
    return Mock()


@pytest.fixture
def server(tmp_path, guest):
    directory = tmp_path / "static"
    directory.mkdir()
    (directory / "index.html").write_text("<h1>Example</h1>", encoding="utf-8")
    (directory / "empty").mkdir()
    with make_server("127.0.0.1", 0, directory, guest) as http:
        thread = Thread(
            target=http.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True
        )
        thread.start()
        try:
            yield f"http://127.0.0.1:{http.server_port}"
        finally:
            http.shutdown()
            thread.join(timeout=2)


def read_json(server, route, body=None):
    data = json.dumps(body).encode() if body is not None else None
    with urlopen(
        Request(f"{server}{route}", data=data, headers={"Content-Type": "application/json"}),
        timeout=3,
    ) as response:
        assert response.headers["Cache-Control"] == "no-store"
        return json.load(response)


def test_catalog_presets_and_validation(server):
    catalog = read_json(server, "/api/catalog")
    assert len(catalog["header"]) == 40
    assert catalog["header"][7] == {"physical": 8, "bcm": 14, "name": "GPIO14"}
    assert read_json(server, "/api/preset/empty") == {"sensors": {}}
    scenario = read_json(server, "/api/preset/normal")
    assert scenario == catalog["defaults"]
    result = read_json(server, "/api/validate", scenario)["readings"]
    assert result["uart"]["values"]["distance_mm"] == 1953
    assert all(item["status"] == "ok" for item in result.values())
    result = read_json(server, "/api/validate", example("miswired"))["readings"]
    assert result["uart"]["status"] == "wiring_error"


@pytest.mark.parametrize(
    ("path", "data", "content_type", "status"),
    [
        ("/api/unknown", None, "application/json", 404),
        ("/api/preset/unknown", None, "application/json", 404),
        ("/empty/", None, "text/plain", 404),
        ("/api/unknown", b"{}", "application/json", 404),
        ("/api/validate", b"{}", "text/plain", 415),
        ("/api/validate", b"", "application/json", 413),
        ("/api/validate", b"{" + b"x" * 131072, "application/json", 413),
        ("/api/validate", b"{", "application/json", 400),
        ("/api/validate", b"{}", "application/json", 400),
    ],
)
def test_invalid_api_requests(server, path, data, content_type, status):
    with pytest.raises(HTTPError) as error:
        urlopen(
            Request(server + path, data=data, headers={"Content-Type": content_type}),
            timeout=3,
        )
    assert error.value.code == status


def test_static_index(server):
    with urlopen(server, timeout=3) as response:
        assert response.read() == b"<h1>Example</h1>"


def test_capture_routes_frames_and_retrieves_only_guest_files(server, guest):
    guest.request.side_effect = [
        {"model": "Raspberry Pi 4 Model B"},
        {"readings": {"uart": {"status": "ok"}}},
        {"readings": {"uart": {"status": "read_error"}}},
        {"files": [{"name": "sample.json"}]},
        {"document": '{"guest":"test","readings":{}}'},
        FileNotFoundError,
    ]
    assert read_json(server, "/api/pi4")["model"] == "Raspberry Pi 4 Model B"
    assert (
        read_json(server, "/api/capture", example("normal"))["readings"]["uart"]["status"]
        == "ok"
    )
    assert (
        read_json(server, "/api/capture", example("miswired"))["readings"]["uart"]["status"]
        == "read_error"
    )
    assert read_json(server, "/api/sd") == {"files": [{"name": "sample.json"}]}
    assert read_json(server, "/api/sd/sample.json") == {"guest": "test", "readings": {}}
    with pytest.raises(HTTPError) as error:
        read_json(server, "/api/sd/../static/index.html")
    assert error.value.code == 404
    assert guest.request.call_args_list[1].kwargs == {"frame": bytes.fromhex("ff 07 a1 a7")}
    assert guest.request.call_args_list[2].kwargs == {"frame": None}


def test_capture_does_not_return_simulated_values_if_guest_fails(server, guest):
    guest.request.side_effect = Pi4Error("Pi 4 image unavailable")
    for path, payload in (("/api/capture", example("normal")), ("/api/sd", None)):
        with pytest.raises(HTTPError) as error:
            read_json(server, path, payload)
        assert error.value.code == 503
        assert json.load(error.value) == {"error": "Pi 4 image unavailable"}


@pytest.mark.parametrize(
    ("sample", "frame"), [(17, None), ("bad value", None), ("ff 01", b"\xff\x01")]
)
def test_uart_bridge_accepts_only_raw_uart_bytes(sample, frame):
    case = example("normal")
    case["sensors"]["uart"]["sample"] = sample
    assert sen0598_frame(Emulator(case)) == frame
