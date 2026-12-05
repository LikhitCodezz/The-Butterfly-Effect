"""SQLite-backed local archive for snapshots, discoveries and comparisons."""

from __future__ import annotations

import base64
import json
import sqlite3
import time
import uuid
from pathlib import Path
from typing import Any

import numpy as np

SCHEMA = """
CREATE TABLE IF NOT EXISTS items (
    id            TEXT PRIMARY KEY,
    kind          TEXT NOT NULL,
    experiment    TEXT NOT NULL,
    title         TEXT NOT NULL,
    description   TEXT NOT NULL DEFAULT '',
    config_json   TEXT NOT NULL DEFAULT '{}',
    seed          INTEGER,
    generation    INTEGER NOT NULL DEFAULT 0,
    metrics_json  TEXT NOT NULL DEFAULT '{}',
    preview_json  TEXT NOT NULL DEFAULT '{}',
    snapshot_file TEXT,
    tags          TEXT NOT NULL DEFAULT '',
    score         REAL,
    created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_items_created ON items(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_items_kind ON items(kind);
CREATE INDEX IF NOT EXISTS idx_items_experiment ON items(experiment);
"""

KINDS = ("discovery", "snapshot", "comparison", "favorite")

SORTS = {
    "newest": "created_at DESC",
    "oldest": "created_at ASC",
    "score": "COALESCE(score, -1) DESC, created_at DESC",
    "title": "title COLLATE NOCASE ASC",
}


def _row_to_item(row: sqlite3.Row) -> dict:
    item = {k: row[k] for k in row.keys()}
    item["config"] = json.loads(item.pop("config_json") or "{}")
    item["metrics"] = json.loads(item.pop("metrics_json") or "{}")
    item["preview"] = json.loads(item.pop("preview_json") or "{}")
    item["tags"] = [t for t in (item.get("tags") or "").split(",") if t]
    return item


class ArchiveStore:
    def __init__(self, root: Path):
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)
        self.snapshots = self.root / "snapshots"
        self.snapshots.mkdir(parents=True, exist_ok=True)
        self.db_path = self.root / "archive.db"
        with self._connect() as conn:
            conn.executescript(SCHEMA)

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path, timeout=15.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA synchronous=NORMAL")
        return conn

    # -- CRUD --------------------------------------------------------------
    def add(self, data: dict[str, Any]) -> dict:
        kind = data.get("kind", "snapshot")
        if kind not in KINDS:
            raise ValueError(f"Unknown archive kind '{kind}'")
        item_id = data.get("id") or uuid.uuid4().hex[:12]
        created = data.get("created_at") or time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        tags = data.get("tags") or []
        row = (
            item_id,
            kind,
            data["experiment"],
            (data.get("title") or "Untitled").strip()[:120] or "Untitled",
            (data.get("description") or "").strip()[:2000],
            json.dumps(data.get("config") or {}),
            data.get("seed"),
            int(data.get("generation") or 0),
            json.dumps(data.get("metrics") or {}),
            json.dumps(data.get("preview") or {}),
            data.get("snapshot_file"),
            ",".join(tags) if isinstance(tags, list) else str(tags),
            data.get("score"),
            created,
        )
        with self._connect() as conn:
            conn.execute(
                "INSERT OR REPLACE INTO items (id, kind, experiment, title, description, config_json,"
                " seed, generation, metrics_json, preview_json, snapshot_file, tags, score, created_at)"
                " VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                row,
            )
        return self.get(item_id)

    def get(self, item_id: str) -> dict | None:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM items WHERE id = ?", (item_id,)).fetchone()
        return _row_to_item(row) if row else None

    def list(self, q: str = "", kind: str = "", experiment: str = "",
             sort: str = "newest", limit: int = 300) -> list[dict]:
        clauses, params = [], []
        if q:
            clauses.append("(title LIKE ? OR description LIKE ? OR experiment LIKE ? OR tags LIKE ?)")
            like = f"%{q}%"
            params.extend([like, like, like, like])
        if kind:
            clauses.append("kind = ?")
            params.append(kind)
        if experiment:
            clauses.append("experiment = ?")
            params.append(experiment)
        where = f" WHERE {' AND '.join(clauses)}" if clauses else ""
        order = SORTS.get(sort, SORTS["newest"])
        sql = f"SELECT * FROM items{where} ORDER BY {order} LIMIT ?"
        params.append(max(1, min(int(limit), 1000)))
        with self._connect() as conn:
            rows = conn.execute(sql, params).fetchall()
        return [_row_to_item(r) for r in rows]

    def delete(self, item_id: str) -> bool:
        item = self.get(item_id)
        if not item:
            return False
        with self._connect() as conn:
            conn.execute("DELETE FROM items WHERE id = ?", (item_id,))
        snap = item.get("snapshot_file")
        if snap:
            path = (self.snapshots / Path(snap).name).resolve()
            if path.parent == self.snapshots.resolve():
                path.unlink(missing_ok=True)
        return True

    def counts(self) -> dict:
        with self._connect() as conn:
            rows = conn.execute("SELECT kind, COUNT(*) AS n FROM items GROUP BY kind").fetchall()
            total = conn.execute("SELECT COUNT(*) AS n FROM items").fetchone()["n"]
        return {"total": total, **{r["kind"]: r["n"] for r in rows}}

    # -- snapshots ---------------------------------------------------------
    def write_snapshot(self, item_id: str, arrays: dict[str, np.ndarray]) -> str:
        name = f"{item_id}.npz"
        np.savez_compressed(self.snapshots / name, **arrays)
        with self._connect() as conn:
            conn.execute("UPDATE items SET snapshot_file = ? WHERE id = ?", (name, item_id))
        return name

    def read_snapshot(self, item_id: str) -> dict[str, np.ndarray] | None:
        item = self.get(item_id)
        if not item or not item.get("snapshot_file"):
            return None
        path = self.snapshots / Path(item["snapshot_file"]).name
        if not path.exists():
            return None
        with np.load(path, allow_pickle=False) as data:
            return {k: data[k] for k in data.files}

    # -- export / import ---------------------------------------------------
    def export(self) -> dict:
        items = self.list(limit=1000)
        out = []
        for item in items:
            copy = dict(item)
            if item.get("snapshot_file"):
                path = self.snapshots / Path(item["snapshot_file"]).name
                if path.exists():
                    copy["snapshot_b64"] = base64.b64encode(path.read_bytes()).decode("ascii")
            out.append(copy)
        return {
            "format": "butterfly-engine-archive",
            "version": 1,
            "exported_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "items": out,
        }

    def import_payload(self, payload: dict) -> dict:
        if payload.get("format") != "butterfly-engine-archive":
            raise ValueError("Not a Butterfly Engine archive file")
        items = payload.get("items")
        if not isinstance(items, list):
            raise ValueError("Archive file has no items array")
        imported, skipped = 0, []
        for raw in items[:1000]:
            if not isinstance(raw, dict):
                skipped.append("malformed item")
                continue
            experiment = raw.get("experiment")
            if experiment not in _known_experiments():
                skipped.append(f"unknown experiment '{experiment}'")
                continue
            try:
                item_id = uuid.uuid4().hex[:12]
                data = {
                    "id": item_id,
                    "kind": raw.get("kind", "snapshot"),
                    "experiment": experiment,
                    "title": raw.get("title", "Imported item"),
                    "description": raw.get("description", ""),
                    "config": raw.get("config") or {},
                    "seed": raw.get("seed"),
                    "generation": raw.get("generation") or 0,
                    "metrics": raw.get("metrics") or {},
                    "preview": raw.get("preview") or {},
                    "tags": (raw.get("tags") or []) + ["imported"],
                    "score": raw.get("score"),
                    "created_at": raw.get("created_at"),
                }
                self.add(data)
                blob = raw.get("snapshot_b64")
                if blob:
                    raw_bytes = base64.b64decode(blob)
                    if len(raw_bytes) > 8 * 1024 * 1024:
                        skipped.append("snapshot too large")
                        continue
                    name = f"{item_id}.npz"
                    (self.snapshots / name).write_bytes(raw_bytes)
                    with self._connect() as conn:
                        conn.execute("UPDATE items SET snapshot_file = ? WHERE id = ?", (name, item_id))
                imported += 1
            except Exception as exc:  # keep importing the rest
                skipped.append(str(exc))
        return {"imported": imported, "skipped": skipped}

    def clear(self) -> int:
        n = self.counts()["total"]
        with self._connect() as conn:
            conn.execute("DELETE FROM items")
        for path in self.snapshots.glob("*.npz"):
            path.unlink(missing_ok=True)
        return n


def _known_experiments() -> set[str]:
    from ..simulation import EXPERIMENTS

    return set(EXPERIMENTS)
