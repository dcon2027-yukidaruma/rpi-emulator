import json
from threading import Thread
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import pytest

from rpi_emulator.emulator import example
from rpi_emulator.server import make_server


@pytest.fixture
def server(tmp_path):
    directory = tmp_path / "static"
    directory.mkdir()
    (directory / "index.html").write_text("<h1>Example</h1>", encoding="utf-8")
    (directory / "empty").mkdir()
    with make_server("127.0.0.1", 0, directory, tmp_path / "sd") as http:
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


def test_capture_writes_status_and_values_to_sd(server, tmp_path):
    assert read_json(server, "/api/sd") == {"files": []}
    assert read_json(server, "/api/validate", example("normal"))["readings"]
    assert read_json(server, "/api/sd") == {"files": []}

    success = read_json(server, "/api/capture", example("normal"))
    fault = read_json(server, "/api/capture", example("miswired"))
    assert success["readings"]["uart"]["values"]["distance_mm"] == 1953
    assert fault["readings"]["uart"]["status"] == "wiring_error"
    assert read_json(server, "/api/sd")["files"] == [fault["file"], success["file"]]
    manifest = success.pop("file")
    filename = manifest["name"]
    stored = tmp_path / "sd" / filename
    assert stored.stat().st_size == manifest["size"]
    assert json.loads(stored.read_text()) == success
    assert read_json(server, f"/api/sd/{filename}") == success
    with pytest.raises(HTTPError) as error:
        read_json(server, "/api/sd/../static/index.html")
    assert error.value.code == 404


def test_capture_surfaces_sd_write_failure(server, tmp_path):
    (tmp_path / "sd").write_text("an invalid mount", encoding="utf-8")
    for path, payload in (("/api/capture", example("normal")), ("/api/sd", None)):
        with pytest.raises(HTTPError) as error:
            read_json(server, path, payload)
        assert error.value.code == 500
        assert "microSD" in json.load(error.value)["error"]
