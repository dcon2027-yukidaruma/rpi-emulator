"""Python sensor logging application and virtual microSD storage."""

import json
import os
import re
import tempfile
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4

from yukimiru.sensors import Reader, collect

_RECORD_NAME = re.compile(r"readings-\d{8}T\d{6}Z-[0-9a-f]{32}\.json")


def sd_directory():
    return Path(os.environ.get("RPI_EMULATOR_SD", ".micro-sd"))


def _metadata(file: Path):
    stat = file.stat()
    return {
        "name": file.name,
        "size": stat.st_size,
        "modified_at": datetime.fromtimestamp(stat.st_mtime, UTC).isoformat(),
    }


def saved_files(directory: Path):
    try:
        files = [
            _metadata(file)
            for file in directory.iterdir()
            if _RECORD_NAME.fullmatch(file.name) and not file.is_symlink() and file.is_file()
        ]
    except FileNotFoundError:
        return []
    return sorted(
        files, key=lambda entry: (entry["modified_at"], entry["name"]), reverse=True
    )


def record_path(directory: Path, filename: str):
    file = directory / filename
    if not _RECORD_NAME.fullmatch(filename) or file.is_symlink() or not file.is_file():
        raise FileNotFoundError(filename)
    return file


def record_sensors(reader: Reader, sensor_ids: list[str], directory: Path):
    """Read the app's sensor interface and persist one complete JSON record."""
    recorded_at = datetime.now(UTC)
    document = {
        "recorded_at": recorded_at.isoformat(),
        "readings": collect(reader, sensor_ids),
    }
    filename = f"readings-{recorded_at:%Y%m%dT%H%M%SZ}-{uuid4().hex}.json"
    directory.mkdir(parents=True, exist_ok=True)
    temporary_path = None
    try:
        with tempfile.NamedTemporaryFile(
            dir=directory, mode="w", encoding="utf-8", delete=False
        ) as temporary:
            temporary_path = Path(temporary.name)
            json.dump(document, temporary, ensure_ascii=False, allow_nan=False, indent=2)
            temporary.write("\n")
        target = directory / filename
        temporary_path.replace(target)
        return {"file": _metadata(target), **document}
    finally:
        if temporary_path is not None:
            temporary_path.unlink(missing_ok=True)
