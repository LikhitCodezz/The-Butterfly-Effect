"""Application factory for The Butterfly Engine."""

from __future__ import annotations

import threading
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles

from .api.routes import VERSION
from .api.routes import router as api_router
from .api.butterfly import router as butterfly_router
from .api.ws import router as ws_router
from .archive.store import ArchiveStore
from .discovery.engine import DiscoveryManager
from .simulation.base import ConfigError

ROOT = Path(__file__).resolve().parents[2]
DATA_DIR = ROOT / "data"
FRONTEND_DIR = ROOT / "frontend"


def _warm_catalogue() -> None:
    try:
        from .simulation import catalogue

        catalogue(True)
    except Exception:
        pass


def create_app(data_root: Path | None = None, frontend_dir: Path | None = None) -> FastAPI:
    archive_root = Path(data_root) if data_root else DATA_DIR
    frontend = Path(frontend_dir) if frontend_dir else FRONTEND_DIR

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        threading.Thread(target=_warm_catalogue, daemon=True, name="preview-warmup").start()
        yield

    app = FastAPI(
        title="The Butterfly Engine",
        description="A local laboratory for emergent complexity.",
        version=VERSION,
        lifespan=lifespan,
        docs_url="/api/docs",
        redoc_url=None,
    )
    app.state.archive = ArchiveStore(archive_root)
    app.state.discovery = DiscoveryManager(app.state.archive)

    @app.exception_handler(ConfigError)
    async def config_error_handler(request: Request, exc: ConfigError):
        return JSONResponse(status_code=400, content={"detail": str(exc), "type": "config"})

    app.include_router(api_router)
    app.include_router(butterfly_router)
    app.include_router(ws_router)

    if frontend.exists():
        app.mount("/", StaticFiles(directory=str(frontend), html=True), name="frontend")
    else:  # pragma: no cover - only during a broken checkout

        @app.get("/")
        def missing_frontend():
            return PlainTextResponse(
                "The frontend directory is missing. Reinstall the project or restore frontend/.",
                status_code=500,
            )

    return app


app = create_app()
