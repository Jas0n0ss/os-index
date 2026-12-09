#!/usr/bin/env python3
"""vm-deploy wizard — a local, dependency-free bridge between the browser UI
and the native deployment scripts.

The browser only draws the wizard. Every plan is written to a temporary file
and validated by the same entry script a terminal user runs:

    bash   scripts/deploy.sh --plan <plan> --dry-run
    powershell scripts/deploy.ps1 -Plan <plan> -DryRun

That keeps the GUI, the Linux scripts and the Windows scripts on one contract.
The server binds to 127.0.0.1, requires a per-process token on /api calls and
passes secrets only through the child process environment (never to disk).
"""

from __future__ import annotations

import argparse
import atexit
import json
import os
import platform
import re
import secrets
import shutil
import signal
import subprocess
import sys
import threading
import time
import uuid
import webbrowser
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

APP_ROOT = Path(__file__).resolve().parent.parent
UI_DIR = Path(__file__).resolve().parent / "ui"
RUNS_DIR = APP_ROOT / ".runs"
SCHEMA_DIR = APP_ROOT / "schema"
ENTRY_SH = APP_ROOT / "scripts" / "deploy.sh"
ENTRY_PS1 = APP_ROOT / "scripts" / "deploy.ps1"

TOKEN = secrets.token_urlsafe(24)
PROCS = {}
LOCK = threading.Lock()
MAX_BODY = 256 * 1024
LOG_TAIL = 256 * 1024
RUN_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$")
ENV_NAME_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
PLATFORMS = ("esxi", "pve", "workstation")


# --------------------------------------------------------------- helpers


def json_bytes(value) -> bytes:
    return json.dumps(value, ensure_ascii=False).encode("utf-8")


def first_existing(candidates):
    for candidate in candidates:
        if candidate and Path(candidate).is_file():
            return str(Path(candidate))
    return None


def find_vmrun():
    here = Path("/Applications/VMware Fusion.app/Contents")
    return first_existing(
        [
            os.environ.get("ProgramFiles", "") + r"\VMware\VMware Workstation\vmrun.exe"
            if os.environ.get("ProgramFiles")
            else None,
            os.environ.get("ProgramFiles(x86)", "") + r"\VMware\VMware Workstation\vmrun.exe"
            if os.environ.get("ProgramFiles(x86)")
            else None,
            "/usr/bin/vmrun",
            "/usr/local/bin/vmrun",
            str(here / "Public" / "vmrun"),
        ]
    ) or shutil.which("vmrun") or shutil.which("vmrun.exe")


def find_vdisk():
    here = Path("/Applications/VMware Fusion.app/Contents")
    return first_existing(
        [
            os.environ.get("ProgramFiles", "") + r"\VMware\VMware Workstation\vmware-vdiskmanager.exe"
            if os.environ.get("ProgramFiles")
            else None,
            os.environ.get("ProgramFiles(x86)", "") + r"\VMware\VMware Workstation\vmware-vdiskmanager.exe"
            if os.environ.get("ProgramFiles(x86)")
            else None,
            "/usr/bin/vmware-vdiskmanager",
            "/usr/local/bin/vmware-vdiskmanager",
            str(here / "Library" / "vmware-vdiskmanager"),
        ]
    ) or shutil.which("vmware-vdiskmanager")


def detect_tools():
    return {
        "govc": shutil.which("govc"),
        "ssh": shutil.which("ssh"),
        "jq": shutil.which("jq"),
        "bash": shutil.which("bash"),
        "powershell": shutil.which("pwsh") or shutil.which("powershell"),
        "vmrun": find_vmrun(),
        "vmware-vdiskmanager": find_vdisk(),
    }


def load_catalog():
    with (SCHEMA_DIR / "templates.json").open("r", encoding="utf-8") as handle:
        data = json.load(handle)
    return {
        "schemaVersion": data.get("schemaVersion", 1),
        "platforms": data["platforms"],
        "templates": data["templates"],
        "limits": {
            "cpu": [1, 64],
            "memoryMb": [1024, 1048576],
            "diskGb": [8, 16384],
            "vmid": [100, 999999999],
            "name": "^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$",
        },
        "host": {
            "os": platform.system(),
            "release": platform.release(),
            "python": platform.python_version(),
            "mode": "powershell" if os.name == "nt" else "bash",
            "entry": "scripts/deploy.ps1" if os.name == "nt" else "scripts/deploy.sh",
            "root": str(APP_ROOT),
        },
        "tools": detect_tools(),
    }


def entry_command(plan_path: Path, dry_run: bool):
    if os.name == "nt":
        shell = shutil.which("pwsh") or shutil.which("powershell")
        if not shell:
            raise RuntimeError("PowerShell was not found; install PowerShell or run the bash entry on Linux/macOS")
        command = [
            shell,
            "-NoProfile",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            str(ENTRY_PS1),
            "-Plan",
            str(plan_path),
        ]
        if dry_run:
            command.append("-DryRun")
        return command

    bash = shutil.which("bash") or "/bin/bash"
    command = [bash, str(ENTRY_SH), "--plan", str(plan_path)]
    if dry_run:
        command.append("--dry-run")
    return command


def check_plan_shape(plan):
    if not isinstance(plan, dict):
        raise ValueError("the plan must be a JSON object")
    if plan.get("schemaVersion") != 1:
        raise ValueError("schemaVersion must be 1")
    if plan.get("platform") not in PLATFORMS:
        raise ValueError("platform must be esxi, pve or workstation")
    for key in ("vm", "storage", "network", "media"):
        if not isinstance(plan.get(key), dict):
            raise ValueError(f"'{key}' must be an object")
    if "connection" in plan and not isinstance(plan["connection"], dict):
        raise ValueError("'connection' must be an object")
    if "options" in plan and not isinstance(plan["options"], dict):
        raise ValueError("'options' must be an object")
    check_plan_strings(plan)


def check_plan_strings(value, depth=0):
    if depth > 12:
        raise ValueError("the plan is nested too deeply")
    if isinstance(value, str):
        if any(character in value for character in ("\r", "\n", "\x00")):
            raise ValueError("plan strings must not contain line breaks or NUL")
        if len(value) > 4096:
            raise ValueError("a plan string is too long")
    elif isinstance(value, dict):
        for key, item in value.items():
            check_plan_strings(key, depth + 1)
            check_plan_strings(item, depth + 1)
    elif isinstance(value, list):
        for item in value:
            check_plan_strings(item, depth + 1)
    elif isinstance(value, float):
        if value != value or value in (float("inf"), float("-inf")):
            raise ValueError("plan numbers must be finite")


def check_secrets(plan, secrets_value):
    if secrets_value is None:
        return {}
    if not isinstance(secrets_value, dict):
        raise ValueError("'secrets' must be an object")
    if len(secrets_value) > 4:
        raise ValueError("too many secrets")

    allowed = None
    if plan.get("platform") == "esxi":
        connection = plan.get("connection") or {}
        allowed = connection.get("passwordEnv") or "ESXI_PASSWORD"

    clean = {}
    for name, value in secrets_value.items():
        if not isinstance(name, str) or not ENV_NAME_RE.fullmatch(name):
            raise ValueError("secret names must be environment variable names")
        if name != allowed:
            raise ValueError(f"secret '{name}' is not referenced by this plan")
        if not isinstance(value, str) or len(value) > 4096:
            raise ValueError(f"secret '{name}' has an invalid value")
        clean[name] = value
    return clean


def read_log(path: Path) -> str:
    try:
        size = path.stat().st_size
    except OSError:
        return ""
    with path.open("rb") as handle:
        if size > LOG_TAIL:
            handle.seek(size - LOG_TAIL)
        return handle.read().decode("utf-8", "replace")


def new_run_dir(prefix="run"):
    RUNS_DIR.mkdir(parents=True, exist_ok=True)
    run_id = f"{prefix}-{time.strftime('%Y%m%d-%H%M%S')}-{uuid.uuid4().hex[:6]}"
    path = RUNS_DIR / run_id
    path.mkdir(mode=0o700)
    return run_id, path


def write_plan(path: Path, plan):
    (path / "plan.json").write_text(json.dumps(plan, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def validate_plan(plan, secrets_value):
    check_plan_shape(plan)
    secrets_env = check_secrets(plan, secrets_value)
    run_id, run_dir = new_run_dir("validate")
    plan_path = run_dir / "plan.json"
    write_plan(run_dir, plan)
    env = os.environ.copy()
    env.update(secrets_env)
    env["VMD_GUI"] = "1"
    command = entry_command(plan_path, dry_run=True)
    try:
        completed = subprocess.run(
            command,
            cwd=str(APP_ROOT),
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=60,
        )
        log = completed.stdout or ""
        return {
            "ok": completed.returncode == 0,
            "exitCode": completed.returncode,
            "log": log,
            "warnings": [line for line in log.splitlines() if line.startswith("[warn]")],
            "planPath": str(plan_path),
            "command": " ".join(command),
        }
    except FileNotFoundError as error:
        return {"ok": False, "exitCode": 127, "log": f"[error] {error}", "warnings": [], "planPath": str(plan_path), "command": ""}
    except subprocess.TimeoutExpired:
        return {
            "ok": False,
            "exitCode": 124,
            "log": "[error] validation timed out after 60 seconds",
            "warnings": [],
            "planPath": str(plan_path),
            "command": " ".join(command),
        }
    finally:
        shutil.rmtree(run_dir, ignore_errors=True)


def start_deploy(plan, secrets_value):
    check_plan_shape(plan)
    secrets_env = check_secrets(plan, secrets_value)

    with LOCK:
        for active in PROCS.values():
            if active["proc"].poll() is None:
                raise RuntimeError("another deployment is still running; wait for it to finish")

    run_id, run_dir = new_run_dir("run")
    plan_path = run_dir / "plan.json"
    write_plan(run_dir, plan)
    log_path = run_dir / "deploy.log"
    command = entry_command(plan_path, dry_run=False)
    env = os.environ.copy()
    env.update(secrets_env)
    env["VMD_GUI"] = "1"

    kwargs = {}
    if os.name == "nt":
        kwargs["creationflags"] = 0x08000000  # CREATE_NO_WINDOW

    with log_path.open("wb") as log_handle:
        proc = subprocess.Popen(
            command,
            cwd=str(APP_ROOT),
            env=env,
            stdout=log_handle,
            stderr=subprocess.STDOUT,
            **kwargs,
        )

    with LOCK:
        PROCS[run_id] = {
            "proc": proc,
            "dir": run_dir,
            "log": log_path,
            "plan": plan,
            "command": command,
            "started": time.time(),
            "ended": None,
            "exitCode": None,
        }
    return run_id


def get_run(run_id):
    if not RUN_ID_RE.fullmatch(run_id):
        return None
    with LOCK:
        entry = PROCS.get(run_id)
    if entry is None:
        return None

    proc = entry["proc"]
    code = proc.poll()
    if code is not None and entry["ended"] is None:
        entry["ended"] = time.time()
        entry["exitCode"] = code

    if proc.poll() is None:
        status = "running"
    elif code == 0:
        status = "succeeded"
    else:
        status = "failed"

    return {
        "id": run_id,
        "status": status,
        "exitCode": entry["exitCode"],
        "log": read_log(entry["log"]),
        "startedAt": entry["started"],
        "endedAt": entry["ended"],
        "plan": entry["plan"],
        "command": " ".join(entry["command"]),
    }


# --------------------------------------------------------------- server


class Handler(BaseHTTPRequestHandler):
    server_version = "vm-deploy-wizard/1.0"
    protocol_version = "HTTP/1.1"

    # ------------------------------------------------------------ output

    def _headers(self, status, content_type, length, extra=None):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(length))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; "
            "connect-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
        )
        if extra:
            for key, value in extra.items():
                self.send_header(key, value)
        self.end_headers()

    def send_json(self, status, value):
        payload = json_bytes(value)
        self._headers(status, "application/json; charset=utf-8", len(payload))
        self.wfile.write(payload)

    def send_text(self, status, text, content_type="text/plain; charset=utf-8"):
        payload = text.encode("utf-8")
        self._headers(status, content_type, len(payload))
        self.wfile.write(payload)

    def fail(self, status, message):
        self.send_json(status, {"ok": False, "error": message})

    def log_message(self, fmt, *args):
        if self.path.startswith("/api/runs/"):
            return
        sys.stderr.write("[wizard] %s %s\n" % (self.address_string(), fmt % args))

    # ------------------------------------------------------------- auth

    def token_ok(self):
        return secrets.compare_digest(self.headers.get("X-VMD-Token", ""), TOKEN)

    def origin_ok(self):
        origin = self.headers.get("Origin")
        if not origin:
            return True
        port = self.server.server_port
        return origin in (f"http://127.0.0.1:{port}", f"http://localhost:{port}")

    def require_api(self):
        if not self.token_ok():
            self.fail(HTTPStatus.FORBIDDEN, "missing or invalid wizard token; reload the page")
            return False
        if not self.origin_ok():
            self.fail(HTTPStatus.FORBIDDEN, "cross-origin requests are not allowed")
            return False
        return True

    # ------------------------------------------------------------- body

    def read_body(self):
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            raise ValueError("invalid Content-Length")
        if length <= 0:
            raise ValueError("request body is required")
        if length > MAX_BODY:
            raise ValueError("request body is too large")
        raw = self.rfile.read(length)
        try:
            return json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            raise ValueError("request body must be valid JSON")

    # -------------------------------------------------------------- GET

    def do_GET(self):
        path = urlparse(self.path).path

        if path in ("/", "/index.html"):
            return self.serve_index()
        if path == "/wizard.js":
            return self.serve_file("wizard.js", "text/javascript; charset=utf-8")
        if path == "/wizard.css":
            return self.serve_file("wizard.css", "text/css; charset=utf-8")
        if path == "/favicon.svg":
            return self.serve_file("favicon.svg", "image/svg+xml")
        if path == "/api/health":
            return self.send_json(HTTPStatus.OK, {"ok": True, "time": time.time()})
        if path == "/api/catalog":
            if not self.require_api():
                return
            return self.send_json(HTTPStatus.OK, load_catalog())
        if path.startswith("/api/runs/"):
            if not self.require_api():
                return
            run = get_run(path.rsplit("/", 1)[-1])
            if run is None:
                return self.fail(HTTPStatus.NOT_FOUND, "run not found")
            return self.send_json(HTTPStatus.OK, run)
        return self.fail(HTTPStatus.NOT_FOUND, "not found")

    def serve_index(self):
        try:
            html = (UI_DIR / "index.html").read_text(encoding="utf-8")
        except OSError:
            return self.fail(HTTPStatus.INTERNAL_SERVER_ERROR, "ui/index.html is missing")
        html = html.replace("__VMD_TOKEN__", TOKEN)
        html = html.replace("__VMD_PORT__", str(self.server.server_port))
        return self.send_text(HTTPStatus.OK, html, "text/html; charset=utf-8")

    def serve_file(self, name, content_type):
        try:
            payload = (UI_DIR / name).read_bytes()
        except OSError:
            return self.fail(HTTPStatus.NOT_FOUND, f"{name} is missing")
        self._headers(HTTPStatus.OK, content_type, len(payload))
        self.wfile.write(payload)

    # ------------------------------------------------------------- POST

    def do_POST(self):
        path = urlparse(self.path).path
        if not self.require_api():
            return
        try:
            body = self.read_body()
        except ValueError as error:
            return self.fail(HTTPStatus.BAD_REQUEST, str(error))

        if path == "/api/validate":
            try:
                result = validate_plan(body.get("plan"), body.get("secrets"))
            except ValueError as error:
                return self.fail(HTTPStatus.BAD_REQUEST, str(error))
            except Exception as error:  # pragma: no cover - defensive
                return self.fail(HTTPStatus.INTERNAL_SERVER_ERROR, str(error))
            return self.send_json(HTTPStatus.OK, result)

        if path == "/api/deploy":
            try:
                run_id = start_deploy(body.get("plan"), body.get("secrets"))
            except ValueError as error:
                return self.fail(HTTPStatus.BAD_REQUEST, str(error))
            except RuntimeError as error:
                return self.fail(HTTPStatus.CONFLICT, str(error))
            except Exception as error:  # pragma: no cover - defensive
                return self.fail(HTTPStatus.INTERNAL_SERVER_ERROR, str(error))
            return self.send_json(HTTPStatus.OK, {"ok": True, "id": run_id})

        if path == "/api/check-path":
            candidate = body.get("path")
            if not isinstance(candidate, str) or not candidate or len(candidate) > 4096:
                return self.fail(HTTPStatus.BAD_REQUEST, "path is required")
            expanded = Path(os.path.expanduser(candidate))
            if not expanded.is_absolute():
                return self.send_json(HTTPStatus.OK, {"ok": True, "path": candidate, "absolute": False, "exists": False})
            return self.send_json(
                HTTPStatus.OK,
                {
                    "ok": True,
                    "path": str(expanded),
                    "absolute": True,
                    "exists": expanded.exists(),
                    "isFile": expanded.is_file(),
                    "isDir": expanded.is_dir(),
                },
            )

        return self.fail(HTTPStatus.NOT_FOUND, "not found")

    # ------------------------------------------------------------ misc

    def do_OPTIONS(self):
        # No CORS: the wizard is same-origin. Answer politely and say no.
        self._headers(HTTPStatus.NO_CONTENT, "text/plain; charset=utf-8", 0, {"Allow": "GET, POST"})


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def bind(host, port):
    for candidate in range(port, port + 20):
        try:
            return Server((host, candidate), Handler), candidate
        except OSError:
            continue
    return Server((host, 0), Handler), 0


def ensure_prerequisites():
    if not ENTRY_SH.is_file() and not ENTRY_PS1.is_file():
        raise SystemExit("entry scripts are missing; run this from a complete vm-deploy checkout")
    if not (SCHEMA_DIR / "templates.json").is_file():
        raise SystemExit("schema/templates.json is missing")
    if not (UI_DIR / "index.html").is_file():
        raise SystemExit("gui/ui/index.html is missing")
    if os.name != "nt":
        if not entry_command(Path("plan.json"), dry_run=True):
            raise SystemExit("bash entry is not available")


def main(argv=None):
    parser = argparse.ArgumentParser(description="Local wizard for vm-deploy")
    parser.add_argument("--port", type=int, default=8765, help="first port to try (default: 8765)")
    parser.add_argument("--host", default="127.0.0.1", help="bind address (loopback only)")
    parser.add_argument("--no-open", action="store_true", help="do not open a browser")
    args = parser.parse_args(argv)

    if args.host not in ("127.0.0.1", "localhost", "::1"):
        raise SystemExit("the wizard binds to loopback only; use 127.0.0.1")

    ensure_prerequisites()
    RUNS_DIR.mkdir(parents=True, exist_ok=True)

    server, port = bind(args.host, args.port)
    url = f"http://{args.host}:{port}/"
    mode = "PowerShell" if os.name == "nt" else "bash"

    print("vm-deploy wizard")
    print(f"  url:   {url}")
    print(f"  entry: {mode} ({'scripts/deploy.ps1' if os.name == 'nt' else 'scripts/deploy.sh'})")
    print(f"  plans: {RUNS_DIR}")
    if os.name != "nt" and not shutil.which("jq"):
        print("  note:  jq is not on PATH; plan validation and the Linux entry need it")
    print("  stop:  Ctrl+C")
    sys.stdout.flush()

    if not args.no_open:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nstopped")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
