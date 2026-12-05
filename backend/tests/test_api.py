"""HTTP and WebSocket integration tests."""

from __future__ import annotations

import json
import struct
import time

from app import content
from app.simulation import EXPERIMENTS, create


def ws_json(ws, limit: int = 200) -> dict:
    for _ in range(limit):
        msg = ws.receive()
        if msg.get("type") == "websocket.close":
            raise AssertionError("websocket closed unexpectedly")
        if "text" in msg:
            return json.loads(msg["text"])
    raise AssertionError("no JSON message received")


def ws_bytes(ws, limit: int = 200) -> bytes:
    for _ in range(limit):
        msg = ws.receive()
        if msg.get("type") == "websocket.close":
            raise AssertionError("websocket closed unexpectedly")
        if "bytes" in msg:
            return msg["bytes"]
    raise AssertionError("no binary frame received")


def parse_header(frame: bytes):
    kind, flags, _, generation, length, _ = struct.unpack("<BBHIII", frame[:16])
    return kind, flags, generation, length


def test_health(client):
    r = client.get("/api/health")
    assert r.status_code == 200
    assert r.json()["status"] == "ok"
    assert r.json()["offline"] is True


def test_catalogue_has_all_eight_experiments_with_real_previews(client):
    r = client.get("/api/experiments")
    assert r.status_code == 200
    data = r.json()
    assert data["count"] == 8
    ids = {e["id"] for e in data["experiments"]}
    assert ids == set(EXPERIMENTS)
    for exp in data["experiments"]:
        assert exp["preview"]["kind"] != "none", exp["id"]
        assert exp["preview"]["data"]
        assert exp["controls"]


def test_experiment_detail(client):
    r = client.get("/api/experiments/life")
    assert r.status_code == 200
    body = r.json()
    assert body["name"] == "Conway's Game of Life"
    assert body["explanation"]["levels"]["math"]
    assert len(body["presets"]) >= 10
    assert client.get("/api/experiments/nope").status_code == 404


def test_presets_are_valid_and_runnable():
    assert content.validate_presets() == []
    data = content.presets()
    for exp_id, cls in EXPERIMENTS.items():
        items = data.get(exp_id, [])
        if exp_id != "mandelbrot":
            assert len(items) >= 5
        for preset in items:
            exp = cls(preset["config"])
            if not exp.STATIC:
                exp.step(3)
            assert exp.preview(32)["data"]


def test_preset_counts_meet_the_curated_minimum():
    counts = {k: len(v) for k, v in content.presets().items() if k != "lab_demos"}
    assert counts["life"] >= 10
    assert counts["brians_brain"] >= 5
    assert counts["langtons_ant"] >= 5
    assert counts["eca"] >= 10
    assert counts["reaction_diffusion"] >= 8
    assert counts["boids"] >= 5
    assert counts["lorenz"] >= 5
    assert counts["mandelbrot"] >= 5
    assert len(content.presets()["lab_demos"]) >= 5


def test_daily_discovery_is_deterministic(client):
    a = client.get("/api/daily?date=2026-11-14").json()
    b = client.get("/api/daily?date=2026-11-14").json()
    assert a == b
    assert a["experiment"] in EXPERIMENTS
    assert a["observation"] and a["why"]
    c = client.get("/api/daily?date=2026-11-15").json()
    assert c["date"] != a["date"]


def test_archive_http_lifecycle(client):
    payload = {
        "kind": "favorite",
        "experiment": "life",
        "title": "My glider",
        "description": "Saved from a test",
        "config": {"width": 64, "height": 64, "pattern": "glider"},
        "seed": 1,
        "generation": 0,
    }
    r = client.post("/api/archive", json=payload)
    assert r.status_code == 200, r.text
    item = r.json()
    assert item["title"] == "My glider"
    assert item["preview"]["data"]
    listing = client.get("/api/archive").json()
    assert listing["counts"]["total"] == 1
    assert client.get(f"/api/archive/{item['id']}").json()["id"] == item["id"]
    assert client.get("/api/archive/missing").status_code == 404
    assert client.delete(f"/api/archive/{item['id']}").status_code == 200
    assert client.get("/api/archive").json()["counts"]["total"] == 0


def test_archive_validation(client):
    bad = client.post("/api/archive", json={"kind": "favorite", "experiment": "life", "title": ""})
    assert bad.status_code == 422
    bad2 = client.post("/api/archive", json={"kind": "favorite", "experiment": "nope", "title": "x"})
    assert bad2.status_code == 400
    bad3 = client.post("/api/archive", json={
        "kind": "favorite", "experiment": "life", "title": "x",
        "preview": {"kind": "png", "data": "not-a-data-url"},
    })
    assert bad3.status_code == 400


def test_archive_export_and_import_over_http(client):
    client.post("/api/archive", json={"kind": "favorite", "experiment": "eca", "title": "Rule 30",
                                      "config": {"rule": 30}, "generation": 0})
    export = client.get("/api/archive/export")
    assert export.status_code == 200
    assert "attachment" in export.headers["content-disposition"]
    body = export.json()
    assert body["items"]
    client.post("/api/archive/clear?confirm=true")
    imported = client.post("/api/archive/import", json=body)
    assert imported.status_code == 200, imported.text
    assert imported.json()["imported"] == 1
    assert client.get("/api/archive").json()["counts"]["total"] == 1


def test_system_reports_storage(client):
    data = client.get("/api/system").json()
    assert data["storage"]["database"].endswith("archive.db")
    assert "telemetry" in data["privacy"].lower()


def test_discovery_http_job(client):
    r = client.post("/api/discovery/jobs", json={"experiment": "life", "budget": "quick", "runs": 2, "seed": 1})
    assert r.status_code == 200
    job_id = r.json()["id"]
    deadline = time.time() + 60
    while time.time() < deadline:
        job = client.get(f"/api/discovery/jobs/{job_id}").json()
        if job["status"] in ("done", "error", "cancelled"):
            break
        time.sleep(0.05)
    assert job["status"] == "done", job.get("error")
    assert job["results"]
    assert job["archived"]
    assert client.get("/api/discovery/jobs/does-not-exist").status_code == 404
    bad = client.post("/api/discovery/jobs", json={"experiment": "life", "budget": "huge"})
    assert bad.status_code == 422


def test_websocket_simulation_lifecycle(client):
    with client.websocket_connect("/ws/sim") as ws:
        ws.send_json({
            "type": "init", "experiment": "life", "autoplay": False,
            "config": {"width": 64, "height": 64, "pattern": "glider", "seed": 1},
        })
        meta = ws_json(ws)
        assert meta["type"] == "meta"
        assert meta["experiment"] == "life"
        assert meta["render"]["mode"] == "bits"
        assert meta["speedSpec"]["default"] > 0
        frame = ws_bytes(ws)
        kind, flags, generation, length = parse_header(frame)
        assert kind == 1 and length == len(frame) - 16

        ws.send_json({"type": "step", "n": 4})
        for _ in range(60):
            msg = ws.receive()
            if "bytes" in msg:
                kind, flags, generation, _ = parse_header(msg["bytes"])
                break
        assert generation == 4

        ws.send_json({"type": "pause"})
        ws.send_json({"type": "config", "patch": {"wrap": False}})
        for _ in range(80):
            msg = ws.receive()
            if "text" in msg:
                payload = json.loads(msg["text"])
                if payload.get("type") == "meta":
                    assert payload["config"]["wrap"] is False
                    break
        else:
            raise AssertionError("no meta after config change")

        ws.send_json({"type": "config", "patch": {"pattern": "not-a-pattern"}})
        for _ in range(80):
            msg = ws.receive()
            if "text" in msg:
                payload = json.loads(msg["text"])
                if payload.get("type") == "error":
                    assert "pattern" in payload["message"].lower()
                    break
        else:
            raise AssertionError("invalid config was not rejected")


def test_websocket_rejects_unknown_experiment(client):
    with client.websocket_connect("/ws/sim") as ws:
        ws.send_json({"type": "init", "experiment": "not-real"})
        message = ws_json(ws)
        assert message["type"] == "error"


def test_websocket_lab_compares_two_simulations(client):
    with client.websocket_connect("/ws/lab") as ws:
        ws.send_json({
            "type": "init", "experiment": "life", "autoplay": False,
            "config": {"width": 64, "height": 64, "pattern": "r_pentomino"},
        })
        meta = ws_json(ws)
        assert meta["type"] == "meta" and meta["kind"] == "lab"
        sides = []
        for _ in range(80):
            msg = ws.receive()
            if "bytes" in msg:
                kind, flags, _, _ = parse_header(msg["bytes"])
                sides.append((flags >> 1) & 1)
            if len(sides) == 2:
                break
        assert sorted(sides) == [0, 1]

        ws.send_json({"type": "step"})
        stats = None
        for _ in range(120):
            msg = ws.receive()
            if "text" in msg:
                payload = json.loads(msg["text"])
                if payload.get("type") == "stats":
                    stats = payload
                    break
        assert stats is not None
        assert stats["divergence"] == 0.0 or stats["divergence"] > 0
        assert "similarity" in stats


def test_lab_rejects_static_experiment(client):
    with client.websocket_connect("/ws/lab") as ws:
        ws.send_json({"type": "init", "experiment": "mandelbrot"})
        message = ws_json(ws)
        assert message["type"] == "error"


def test_snapshot_endpoint_uses_the_live_session(client):
    with client.websocket_connect("/ws/sim") as ws:
        ws.send_json({
            "type": "init", "experiment": "langtons_ant", "autoplay": False,
            "config": {"width": 128, "height": 128, "ants": 1},
        })
        meta = ws_json(ws)
        ws_bytes(ws)
        session_id = meta["session_id"]
        ws.send_json({"type": "step", "n": 25})
        ws_json_or_bytes = None
        for _ in range(80):
            msg = ws.receive()
            if "bytes" in msg:
                break

        response = client.post(f"/api/sessions/{session_id}/snapshot", json={"title": "Ant snapshot"})
        assert response.status_code == 200, response.text
        item = response.json()
        assert item["kind"] == "snapshot"
        assert item["snapshot_file"]
        state = client.post(f"/api/archive/{item['id']}/reproduce").json()
        assert state["mode"] == "snapshot"
        restored = create("langtons_ant", item["config"])
        from app.archive.store import ArchiveStore

        archive = ArchiveStore(client.app.state.archive.root)
        arrays = archive.read_snapshot(item["id"])
        assert arrays is not None
        restored.load_state(arrays)
        assert restored.grid.shape == (128, 128)
