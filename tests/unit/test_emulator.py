import json

import pytest
from yukimiru.sensors import collect

from rpi_emulator.cli import main
from rpi_emulator.emulator import Emulator, example


@pytest.mark.parametrize(
    ("preset", "failure"),
    [
        ("normal", None),
        ("disconnected", "disconnected"),
        ("miswired", "wiring_error"),
        ("bad-data", "read_error"),
    ],
)
def test_cli_presets_and_report(preset, failure, capsys):
    assert main(["simulate", "--preset", preset, "--json"]) == bool(failure)
    readings = json.loads(capsys.readouterr().out)["readings"]
    assert readings["ads1115"]["status"] == "ok"
    assert {item["status"] for item in readings.values()} == (
        {"ok", failure} if failure else {"ok"}
    )


def test_cli_controls(tmp_path, capsys):
    assert main(["pins"]) == 0
    assert "tx=GPIO14 (pin 8)" in capsys.readouterr().out
    assert main(["pins", "--json"]) == 0
    assert json.loads(capsys.readouterr().out)["uart"]["pins"]["tx"]["bcm"] == 14
    assert main(["example"]) == 0
    raw = capsys.readouterr().out
    scenario = tmp_path / "test.json"
    scenario.write_text(raw, encoding="utf-8")
    assert main(["simulate", "--scenario", str(scenario), "--sensor", "uart"]) == 0
    assert "1953" in capsys.readouterr().out
    scenario.write_text("invalid", encoding="utf-8")
    assert main(["simulate", "--scenario", str(scenario)]) == 2
    assert "rpi-emulator:" in capsys.readouterr().err


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("ff 00 14 13", 20),
        ("ff 0b b8 c2", 3000),
        ("ff 00 13 12", None),
        ("ff 0b b9 c3", None),
        ("ff 00 14 00", None),
    ],
)
def test_sen0598_frame(raw, expected):
    scenario = example("normal")
    scenario["sensors"]["uart"]["sample"] = raw
    result = collect(Emulator(scenario), ["uart"])["uart"]
    if expected is None:
        assert result["status"] == "read_error"
    else:
        assert result["values"]["distance_mm"] == expected


@pytest.mark.parametrize(
    "scenario",
    [
        None,
        {"sensors": []},
        {"sensors": {"unknown": {}}},
        {"sensors": {"uart": []}},
        {"sensors": {"uart": {"pins": {"rx": 29}, "sample": "FF"}}},
        {"sensors": {"uart": {"pins": {"unknown": 1}, "sample": "FF"}}},
    ],
)
def test_bad_scenario_is_rejected(scenario):
    with pytest.raises(ValueError):
        Emulator(scenario)


def test_open_no_response_and_collision():
    scenario = example("normal")
    scenario["sensors"]["ads1115"]["sample"] = None
    scenario["sensors"]["uart"]["pins"]["tx"] = None
    scenario["sensors"]["am2302"]["pins"]["data"] = 4
    report = collect(Emulator(scenario), ["ds18b20", "ads1115", "uart"])
    assert {name: item["status"] for name, item in report.items()} == {
        "ds18b20": "wiring_error",
        "ads1115": "read_error",
        "uart": "disconnected",
    }


def test_offline_capture_remains_distinct_from_pi4(tmp_path, capsys):
    assert main(["capture", "--sensor", "uart", "--sd", str(tmp_path), "--json"]) == 0
    result = json.loads(capsys.readouterr().out)
    stored = tmp_path / result["file"]["name"]
    assert json.loads(stored.read_text())["readings"] == result["readings"]
