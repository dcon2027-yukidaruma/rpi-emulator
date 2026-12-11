import json
from threading import Thread
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import pytest

from rpi_emulator.emulator import example
from rpi_emulator.server import make_server


@pytest.fixture
def server(tmp_path):
    (tmp_path / "index.html").write_text("<h1>Example</h1>", encoding="utf-8")
    (tmp_path / "empty").mkdir()
    with make_server("127.0.0.1", 0, tmp_path) as http:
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
