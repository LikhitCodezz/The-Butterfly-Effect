#!/usr/bin/env python3
"""Launch The Butterfly Engine on this computer and open it in a browser.

    python run.py                 # opens http://127.0.0.1:8765
    python run.py --port 9000     # pick the port
    python run.py --no-browser    # do not open a browser
"""

from __future__ import annotations

import argparse
import os
import socket
import sys
import threading
import time
import urllib.request
import webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "backend"))

MIN_PYTHON = (3, 10)
REQUIRED = ("fastapi", "uvicorn", "websockets", "numpy", "scipy", "pydantic")


def fail(message: str) -> None:
    print("\n" + message.strip() + "\n", file=sys.stderr)
    raise SystemExit(1)


def check_environment() -> None:
    if sys.version_info < MIN_PYTHON:
        fail(
            "The Butterfly Engine needs Python "
            f"{MIN_PYTHON[0]}.{MIN_PYTHON[1]} or newer; this is {sys.version.split()[0]}.\n"
            "Install a current Python from https://www.python.org/downloads/ and try again."
        )
    missing = []
    for module in REQUIRED:
        try:
            __import__(module)
        except Exception:
            missing.append(module)
    if missing:
        fail(
            "Some Python packages are missing: " + ", ".join(missing) + "\n\n"
            "Install them with:\n"
            f"    {sys.executable} -m pip install -r requirements.txt\n\n"
            "Or run the launcher for your platform (start.bat on Windows), which creates\n"
            "a virtual environment and installs everything automatically."
        )


def pick_port(preferred: int) -> int:
    for port in range(preferred, preferred + 25):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                sock.bind(("127.0.0.1", port))
            except OSError:
                continue
        return port
    fail("Could not find a free local port between "
         f"{preferred} and {preferred + 24}. Re-run with --port.")


def open_when_ready(port: int, timeout: float = 20.0) -> None:
    deadline = time.time() + timeout
    url = f"http://127.0.0.1:{port}/"
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/health", timeout=1) as response:
                if response.status == 200:
                    webbrowser.open(url)
                    return
        except Exception:
            time.sleep(0.2)
    print(f"The server did not answer in time. Open {url} manually.")


def main() -> None:
    parser = argparse.ArgumentParser(description="Run The Butterfly Engine locally.")
    parser.add_argument("--port", type=int, default=int(os.environ.get("BUTTERFLY_PORT", "8765")))
    parser.add_argument("--host", default="127.0.0.1", help="Bind address (default: localhost only)")
    parser.add_argument("--no-browser", action="store_true", default=bool(os.environ.get("BUTTERFLY_NO_BROWSER")))
    parser.add_argument("--reload", action="store_true", help="Auto-reload the server while developing")
    args = parser.parse_args()

    check_environment()
    port = pick_port(args.port)
    url = f"http://{'127.0.0.1' if args.host in ('0.0.0.0', '::') else args.host}:{port}"

    from app.main import create_app

    application = create_app()

    print("")
    print("  THE BUTTERFLY ENGINE")
    print("  Small rules. Infinite consequences.")
    print("")
    print(f"  Local server : {url}")
    print(f"  Archive      : {(ROOT / 'data' / 'archive.db')}")
    print("  Privacy      : local only, no accounts, no telemetry")
    print("  Stop         : Ctrl+C")
    print("")

    if not args.no_browser:
        threading.Thread(target=open_when_ready, args=(port,), daemon=True).start()

    import uvicorn

    config = uvicorn.Config(
        application,
        host=args.host,
        port=port,
        log_level="warning" if not args.reload else "info",
        access_log=False,
        reload=args.reload,
        reload_dirs=[str(ROOT / "backend")] if args.reload else None,
    )
    server = uvicorn.Server(config)
    try:
        server.run()
    except KeyboardInterrupt:
        pass
    finally:
        print("\n  Butterfly Engine stopped. Your archive is saved.\n")


if __name__ == "__main__":
    main()
