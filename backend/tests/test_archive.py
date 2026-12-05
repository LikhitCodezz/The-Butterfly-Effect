"""Archive CRUD, snapshots, export/import and persistence."""

from __future__ import annotations

import numpy as np
import pytest

from app.archive.store import ArchiveStore


def make_item(**overrides):
    base = {
        "kind": "discovery",
        "experiment": "life",
        "title": "Test discovery",
        "description": "A real run",
        "config": {"width": 64, "height": 64, "pattern": "glider"},
        "seed": 7,
        "generation": 42,
        "metrics": {"population": 5},
        "preview": {"kind": "grid", "w": 2, "h": 2, "data": "AAAA"},
        "score": 71.5,
    }
    base.update(overrides)
    return base


def test_add_get_list_delete(archive):
    item = archive.add(make_item())
    assert item["id"]
    assert archive.get(item["id"])["title"] == "Test discovery"
    assert archive.list()[0]["id"] == item["id"]
    assert archive.list(q="glider") == []  # search covers text fields, not config
    assert len(archive.list(q="discovery")) == 1
    assert archive.delete(item["id"]) is True
    assert archive.get(item["id"]) is None
    assert archive.delete(item["id"]) is False


def test_invalid_kind_rejected(archive):
    with pytest.raises(ValueError):
        archive.add(make_item(kind="nonsense"))


def test_persistence_across_reopen(tmp_path):
    first = ArchiveStore(tmp_path / "data")
    item = first.add(make_item(title="Persisted"))
    second = ArchiveStore(tmp_path / "data")
    assert second.get(item["id"])["title"] == "Persisted"
    assert second.counts()["total"] == 1


def test_snapshot_written_and_read(tmp_path):
    store = ArchiveStore(tmp_path / "data")
    item = store.add(make_item(kind="snapshot"))
    arrays = {"grid": np.arange(16, dtype=np.uint8).reshape(4, 4)}
    name = store.write_snapshot(item["id"], arrays)
    assert name.endswith(".npz")
    loaded = store.read_snapshot(item["id"])
    assert loaded is not None and np.array_equal(loaded["grid"], arrays["grid"])
    store.delete(item["id"])
    assert not (store.snapshots / name).exists()


def test_filter_sort_and_counts(tmp_path):
    store = ArchiveStore(tmp_path / "data")
    store.add(make_item(title="B item", score=10, kind="discovery"))
    store.add(make_item(title="A item", score=90, kind="snapshot"))
    store.add(make_item(title="C item", score=50, experiment="eca", kind="discovery"))
    assert store.counts()["total"] == 3
    assert store.counts()["discovery"] == 2
    assert [i["title"] for i in store.list(sort="score")][0] == "A item"
    assert [i["title"] for i in store.list(sort="title")][0] == "A item"
    assert len(store.list(kind="discovery")) == 2
    assert len(store.list(experiment="eca")) == 1


def test_export_import_round_trip(tmp_path):
    source = ArchiveStore(tmp_path / "one")
    item = source.add(make_item(kind="snapshot", title="Exported"))
    source.write_snapshot(item["id"], {"grid": np.zeros((8, 8), dtype=np.uint8)})
    payload = source.export()
    assert payload["format"] == "butterfly-engine-archive"
    assert payload["items"][0]["snapshot_b64"]

    target = ArchiveStore(tmp_path / "two")
    result = target.import_payload(payload)
    assert result["imported"] == 1
    items = target.list()
    assert items[0]["title"] == "Exported"
    assert "imported" in items[0]["tags"]
    state = target.read_snapshot(items[0]["id"])
    assert state is not None and state["grid"].shape == (8, 8)


def test_import_rejects_foreign_files(archive):
    with pytest.raises(ValueError):
        archive.import_payload({"format": "something-else", "items": []})


def test_import_skips_unknown_experiments(archive):
    result = archive.import_payload({
        "format": "butterfly-engine-archive",
        "version": 1,
        "items": [make_item(experiment="does_not_exist")],
    })
    assert result["imported"] == 0
    assert result["skipped"]


def test_clear_removes_everything(tmp_path):
    store = ArchiveStore(tmp_path / "data")
    item = store.add(make_item(kind="snapshot"))
    store.write_snapshot(item["id"], {"grid": np.zeros((2, 2), dtype=np.uint8)})
    assert store.clear() == 1
    assert store.counts()["total"] == 0
    assert not list(store.snapshots.glob("*.npz"))
