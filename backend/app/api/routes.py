"""REST endpoints for experiments, presets, discovery, archive and storage."""

from __future__ import annotations

import base64
import io
import json
import time
import zipfile
from pathlib import Path

from fastapi import APIRouter, Body, HTTPException, Query, Request
from fastapi.responses import JSONResponse, Response
from starlette.concurrency import run_in_threadpool

from .. import content
from ..archive.store import KINDS
from ..discovery.engine import BUDGETS, BASE_STEPS
from ..models.schemas import ArchiveCreate, ArchiveImport, DiscoveryRequest, SnapshotRequest
from ..simulation import EXPERIMENTS, ORDER, catalogue, get_class
from ..simulation.base import ConfigError
from . import ws

router = APIRouter(prefix="/api")
VERSION = "1.0.0"


def _archive(request: Request):
    return request.app.state.archive


def _discovery(request: Request):
    return request.app.state.discovery


def _sanitize_preview(preview: dict | None) -> dict:
    if not preview:
        return {}
    kind = preview.get("kind")
    if kind == "png":
        data = str(preview.get("data") or "")
        if not data.startswith("data:image/png;base64,") or len(data) > 900_000:
            raise HTTPException(400, "Preview image must be a PNG data URL under 900 kB.")
        return {"kind": "png", "data": data}
    if kind in ("grid", "points", "trail", "escape"):
        data = str(preview.get("data") or "")
        if len(data) > 600_000:
            raise HTTPException(400, "Preview data is too large.")
        try:
            base64.b64decode(data, validate=True)
        except Exception:
            raise HTTPException(400, "Preview data is not valid base64.") from None
        clean = {"kind": kind, "data": data}
        for key in ("w", "h", "states", "n", "maxIter", "accent", "palette"):
            if key in preview and isinstance(preview[key], (int, float, str)):
                clean[key] = preview[key]
        return clean
    return {}


@router.get("/health")
def health():
    return {"status": "ok", "version": VERSION, "experiments": len(EXPERIMENTS), "offline": True}


@router.get("/experiments")
async def list_experiments():
    data = await run_in_threadpool(catalogue, True)
    return {"experiments": data, "count": len(data)}


@router.get("/experiments/{experiment_id}")
async def experiment_detail(experiment_id: str):
    if experiment_id not in EXPERIMENTS:
        raise HTTPException(404, f"No experiment called '{experiment_id}'.")
    cls = get_class(experiment_id)
    item = next((e for e in await run_in_threadpool(catalogue, True) if e["id"] == experiment_id), None)
    return {
        "experiment": item,
        "explanation": content.explanation_for(experiment_id),
        "presets": content.presets_for(experiment_id),
        "glossary": content.explanations().get("glossary", []),
        "name": cls.NAME,
    }


@router.get("/presets")
def all_presets():
    data = content.presets()
    counts = {key: len(value) for key, value in data.items() if isinstance(value, list)}
    return {"presets": {k: v for k, v in data.items() if k != "lab_demos"},
            "lab_demos": content.lab_demos(), "counts": counts}


@router.get("/explanations")
def all_explanations():
    return content.explanations()


@router.get("/glossary")
def glossary():
    return {"glossary": content.explanations().get("glossary", [])}


@router.get("/daily")
def daily_discovery(date: str | None = Query(default=None, max_length=10)):
    data = content.daily(date)
    preset = data["preset"]
    return {
        **data,
        "name": preset.get("name", "Daily discovery"),
        "description": preset.get("description", ""),
        "expected": preset.get("expected", ""),
        "config": preset.get("config", {}),
    }


@router.get("/system")
def system(request: Request):
    archive = _archive(request)
    counts = archive.counts()
    size = 0
    for path in [archive.db_path, *archive.snapshots.glob("*.npz")]:
        try:
            size += path.stat().st_size
        except OSError:
            pass
    return {
        "version": VERSION,
        "experiments": [{"id": eid, "name": EXPERIMENTS[eid].NAME} for eid in ORDER],
        "storage": {
            "data_dir": str(archive.root),
            "database": str(archive.db_path),
            "snapshots": str(archive.snapshots),
            "size_bytes": size,
        },
        "archive": counts,
        "privacy": "Everything is stored on this computer. No telemetry, no accounts, no network requests.",
        "budgets": {k: {"runs": v["runs"], "label": v["label"]} for k, v in BUDGETS.items()},
    }


# -- discovery --------------------------------------------------------------

@router.get("/discovery/options")
def discovery_options():
    return {
        "budgets": {k: {"runs": v["runs"], "label": v["label"], "scale": v["scale"],
                        "steps": {eid: int(BASE_STEPS[eid] * v["scale"]) for eid in BASE_STEPS}}
                    for k, v in BUDGETS.items()},
        "experiments": [{"id": eid, "name": EXPERIMENTS[eid].NAME} for eid in ORDER],
        "disclaimer": (
            "The exploratory interest score combines normalised measurements of the run. "
            "It is a guide for exploration, not a claim of scientific importance."
        ),
    }


@router.post("/discovery/jobs")
def start_discovery(request: Request, body: DiscoveryRequest):
    manager = _discovery(request)
    try:
        return manager.start(body.experiment, body.budget, body.runs, body.seed)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from None


@router.get("/discovery/jobs/{job_id}")
def get_discovery(request: Request, job_id: str):
    job = _discovery(request).get(job_id)
    if not job:
        raise HTTPException(404, "That search has expired. Start a new one.")
    return job


@router.post("/discovery/jobs/{job_id}/cancel")
def cancel_discovery(request: Request, job_id: str):
    ok = _discovery(request).cancel(job_id)
    job = _discovery(request).get(job_id)
    if not job:
        raise HTTPException(404, "That search has expired.")
    return {"cancelled": ok, "job": job}


# -- archive ----------------------------------------------------------------

@router.get("/archive")
def list_archive(request: Request, q: str = "", kind: str = "", experiment: str = "",
                 sort: str = "newest", limit: int = 300):
    if kind and kind not in KINDS:
        raise HTTPException(400, f"Unknown kind '{kind}'.")
    if sort not in ("newest", "oldest", "score", "title"):
        raise HTTPException(400, "sort must be newest, oldest, score or title")
    archive = _archive(request)
    items = archive.list(q=q.strip(), kind=kind, experiment=experiment, sort=sort,
                         limit=max(1, min(limit, 1000)))
    return {"items": items, "counts": archive.counts(), "total": len(items)}


@router.post("/archive")
async def create_archive(request: Request, body: ArchiveCreate):
    archive = _archive(request)
    if body.experiment not in EXPERIMENTS:
        raise HTTPException(400, f"No experiment called '{body.experiment}'.")
    config = body.config or {}
    preview = _sanitize_preview(body.preview)
    generation = body.generation
    seed = body.seed
    arrays = None
    session = ws.get_session(body.session_id) if body.session_id else None
    if body.session_id and not session:
        raise HTTPException(404, "That simulation is no longer running. Reopen it and try again.")
    if session:
        if session.exp.ID != body.experiment:
            raise HTTPException(400, "The session's experiment does not match this archive item.")
        config = dict(session.exp.config)
        generation = session.exp.generation
        seed = config.get("seed", seed)
        arrays = session.exp.serialize_state()
        if not preview:
            preview = _sanitize_preview(session.exp.preview(80))
    if not preview:
        try:
            exp = get_class(body.experiment)(config)
            preview = _sanitize_preview(exp.preview(80))
        except Exception:
            preview = {}
    title = body.title.strip() or f"{EXPERIMENTS[body.experiment].NAME}"
    item = await run_in_threadpool(
        archive.add,
        {
            "kind": body.kind,
            "experiment": body.experiment,
            "title": title,
            "description": body.description,
            "config": config,
            "seed": seed,
            "generation": generation,
            "metrics": body.metrics,
            "preview": preview,
            "epsilon": body.epsilon,
            "score": body.score,
        },
    )
    if arrays is not None:
        await run_in_threadpool(archive.write_snapshot, item["id"], arrays)
        item = archive.get(item["id"])
    return item


@router.get("/archive/export")
def export_archive(request: Request):
    data = _archive(request).export()
    payload = json.dumps(data, indent=2).encode("utf-8")
    stamp = time.strftime("%Y%m%d-%H%M")
    return Response(
        content=payload,
        media_type="application/json",
        headers={"Content-Disposition": f'attachment; filename="butterfly-archive-{stamp}.json"'},
    )


@router.post("/archive/import")
async def import_archive(request: Request, body: ArchiveImport):
    try:
        result = await run_in_threadpool(_archive(request).import_payload, body.model_dump())
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from None
    return result


@router.post("/archive/clear")
def clear_archive(request: Request, confirm: bool = False):
    if not confirm:
        raise HTTPException(400, "Pass confirm=true to delete the entire local archive.")
    return {"deleted": _archive(request).clear()}


@router.get("/archive/{item_id}")
def get_archive_item(request: Request, item_id: str):
    item = _archive(request).get(item_id)
    if not item:
        raise HTTPException(404, "That archive item does not exist.")
    return item


@router.delete("/archive/{item_id}")
def delete_archive_item(request: Request, item_id: str):
    ok = _archive(request).delete(item_id)
    if not ok:
        raise HTTPException(404, "That archive item does not exist.")
    return {"deleted": item_id, "counts": _archive(request).counts()}


@router.post("/archive/{item_id}/reproduce")
def reproduce_archive_item(request: Request, item_id: str):
    archive = _archive(request)
    item = archive.get(item_id)
    if not item:
        raise HTTPException(404, "That archive item does not exist.")
    if item["experiment"] not in EXPERIMENTS:
        raise HTTPException(400, "This item refers to an experiment that is not installed.")
    return {
        "item": item,
        "mode": "snapshot" if item.get("snapshot_file") else "config",
        "experiment": item["experiment"],
        "config": item["config"],
        "seed": item.get("seed"),
        "generation": item.get("generation", 0),
        "epsilon": item.get("epsilon"),
        "preview": item.get("preview"),
    }


# -- live session snapshots -------------------------------------------------

@router.post("/sessions/{session_id}/snapshot")
async def snapshot_session(request: Request, session_id: str, body: SnapshotRequest):
    session = ws.get_session(session_id)
    if not session:
        raise HTTPException(404, "That simulation is no longer running. Reopen it and try again.")
    exp = session.exp
    arrays = exp.serialize_state()
    preview = _sanitize_preview(body.preview)
    if not preview:
        preview = _sanitize_preview(exp.preview(80))
    title = body.title.strip() or f"{exp.NAME} · generation {exp.generation}"
    archive = _archive(request)
    item = await run_in_threadpool(
        archive.add,
        {
            "kind": body.kind,
            "experiment": exp.ID,
            "title": title,
            "description": body.description,
            "config": dict(exp.config),
            "seed": exp.config.get("seed"),
            "generation": exp.generation,
            "metrics": exp.metrics(),
            "preview": preview,
        },
    )
    await run_in_threadpool(archive.write_snapshot, item["id"], arrays)
    return archive.get(item["id"])
