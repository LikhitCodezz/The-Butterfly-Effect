import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))

from app.archive.store import ArchiveStore  # noqa: E402
from app.main import create_app  # noqa: E402


@pytest.fixture()
def archive(tmp_path):
    return ArchiveStore(tmp_path / "data")


@pytest.fixture()
def client(tmp_path):
    frontend = tmp_path / "frontend"
    frontend.mkdir()
    (frontend / "index.html").write_text("<!doctype html><title>test</title>", encoding="utf-8")
    app = create_app(tmp_path / "data", frontend)
    from fastapi.testclient import TestClient

    with TestClient(app) as test_client:
        yield test_client
