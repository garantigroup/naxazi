"""Private GARANTI project store. Standard-library WSGI app."""
import base64
import binascii
import hmac
import json
import os
import re
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

MAX_BODY = 64 * 1024 * 1024
ID = re.compile(r"[A-Za-z0-9_-]{1,120}\Z")
CSP = ("default-src 'self'; script-src 'self' 'unsafe-inline'; "
       "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; "
       "media-src 'self' blob:; connect-src 'self'; object-src 'none'; "
       "frame-ancestors 'none'; base-uri 'none'; form-action 'self'")

class APIError(Exception):
    def __init__(self, status, message):
        self.status, self.message = status, message

def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")

def project(value):
    if not isinstance(value, dict):
        raise APIError(400, "Invalid project")
    pid, name = value.get("id"), value.get("name")
    if not isinstance(pid, str) or not ID.fullmatch(pid):
        raise APIError(400, "Invalid project ID")
    if not isinstance(name, str) or not name.strip() or len(name) > 160:
        raise APIError(400, "Invalid project name")
    fields = value.get("fields", [])
    if not isinstance(fields, list) or len(fields) > 6 or any(not isinstance(v, str) or len(v) > 500 for v in fields):
        raise APIError(400, "Invalid customer fields")
    pages = value.get("pages")
    if pages is None:
        pages = [value.get("shapes", [])]
    if (not isinstance(pages, list) or not 1 <= len(pages) <= 300
            or any(not isinstance(p, list) or any(not isinstance(s, dict) for s in p) for p in pages)
            or sum(map(len, pages)) > 30000):
        raise APIError(400, "Invalid drawing pages")
    page_index = value.get("pageIndex", 0)
    if type(page_index) is not int or not 0 <= page_index < len(pages):
        raise APIError(400, "Invalid page index")
    return {"id": pid, "name": name, "fields": fields, "pages": pages, "pageIndex": page_index}

def create_app(data_dir=None, password=None, username=None, public_origin=None, root=None):
    username = username if username is not None else os.getenv("GARANTI_USERNAME", "garanti")
    password = password if password is not None else os.getenv("GARANTI_PASSWORD", "")
    if len(password) < 12:
        raise RuntimeError("Set GARANTI_PASSWORD to a strong password (at least 12 characters).")
    origin = (public_origin if public_origin is not None else os.getenv("PUBLIC_ORIGIN", "")).rstrip("/")
    directory = Path(data_dir or os.getenv("GARANTI_DATA_DIR", "/data"))
    directory.mkdir(parents=True, exist_ok=True)
    database = directory / "projects.sqlite3"
    root = Path(root or Path(__file__).resolve().parent.parent)
    expected_auth = (username + ":" + password).encode("utf-8")

    @contextmanager
    def db():
        con = sqlite3.connect(database, timeout=20)
        con.row_factory = sqlite3.Row
        try:
            with con:
                yield con
        finally:
            con.close()

    with db() as con:
        con.execute("PRAGMA journal_mode=WAL")
        con.execute("""CREATE TABLE IF NOT EXISTS projects (
            id TEXT PRIMARY KEY, name TEXT NOT NULL, body TEXT NOT NULL,
            revision INTEGER NOT NULL, updated_at TEXT NOT NULL)""")

    def authenticated(env):
        try:
            scheme, payload = env.get("HTTP_AUTHORIZATION", "").split(" ", 1)
            return scheme.lower() == "basic" and hmac.compare_digest(
                base64.b64decode(payload, validate=True), expected_auth)
        except (ValueError, binascii.Error):
            return False

    def read_json(env):
        if env.get("CONTENT_TYPE", "").split(";", 1)[0].strip().lower() != "application/json":
            raise APIError(415, "Expected application/json")
        try:
            length = int(env.get("CONTENT_LENGTH", ""))
        except ValueError:
            raise APIError(411, "Content-Length required")
        if not 0 < length <= MAX_BODY:
            raise APIError(413, "Project exceeds 64 MiB")
        try:
            return json.loads(env["wsgi.input"].read(length).decode("utf-8"),
                              parse_constant=lambda _: (_ for _ in ()).throw(ValueError()))
        except (ValueError, UnicodeError, RecursionError):
            raise APIError(400, "Invalid JSON")

    def revision(env):
        try:
            value = int(env.get("HTTP_IF_MATCH", "").strip('"'))
        except ValueError:
            raise APIError(428, "Project revision required")
        if not 1 <= value <= 2**53 - 1:
            raise APIError(400, "Invalid revision")
        return value

    def dispatch(env):
        path, method = env.get("PATH_INFO", "/"), env.get("REQUEST_METHOD", "GET")
        if path == "/healthz" and method == "GET":
            with db() as con:
                con.execute("SELECT 1").fetchone()
            return 200, {"ok": True}, []
        if not authenticated(env):
            return 401, {"error": "Authentication required"}, [
                ("WWW-Authenticate", 'Basic realm="GARANTI Studio", charset="UTF-8"')]
        if method not in ("GET", "HEAD"):
            host = env.get("HTTP_HOST", "")
            supplied = env.get("HTTP_ORIGIN", "")
            allowed = {origin} if origin else {"https://" + host, "http://" + host}
            if (env.get("HTTP_X_NAXAZI_REQUEST") != "1"
                    or (supplied and supplied not in allowed)
                    or env.get("HTTP_SEC_FETCH_SITE", "same-origin") not in ("same-origin", "none")):
                raise APIError(403, "Cross-origin request denied")
        if path in ("/", "/index.html") and method in ("GET", "HEAD"):
            html = (root / "index.html").read_text(encoding="utf-8")
            anchor = "<script>\n'use strict';"
            if html.count(anchor) != 1:
                raise RuntimeError("Missing client script anchor")
            html = html.replace(anchor, '<script src="/server-client.js"></script>\n' + anchor, 1)
            return 200, html.encode("utf-8"), [("Content-Type", "text/html; charset=utf-8")]
        if path == "/server-client.js" and method in ("GET", "HEAD"):
            return 200, (root / "server" / "client.js").read_bytes(), [("Content-Type", "text/javascript; charset=utf-8")]
        if path == "/api/projects":
            if method == "GET":
                with db() as con:
                    rows = con.execute("SELECT id,name,revision,updated_at FROM projects ORDER BY name,id").fetchall()
                return 200, [dict(row) for row in rows], []
            if method == "POST":
                value = project(read_json(env))
                body = encode(value).decode("utf-8")
                now = datetime.now(timezone.utc).isoformat()
                try:
                    with db() as con:
                        con.execute("INSERT INTO projects VALUES (?,?,?,?,?)",
                                    (value["id"], value["name"], body, 1, now))
                except sqlite3.IntegrityError:
                    raise APIError(409, "Project ID already exists")
                return 201, {"id": value["id"], "revision": 1}, []
            raise APIError(405, "Method not allowed")
        match = re.fullmatch(r"/api/projects/([A-Za-z0-9_-]{1,120})", path)
        if not match:
            raise APIError(404, "Not found")
        pid = match.group(1)
        if method == "GET":
            with db() as con:
                row = con.execute("SELECT body,revision FROM projects WHERE id=?", (pid,)).fetchone()
            if row is None:
                raise APIError(404, "Project not found")
            return 200, {**json.loads(row["body"]), "revision": row["revision"]}, []
        if method == "PUT":
            old_rev = revision(env)
            value = project(read_json(env))
            if value["id"] != pid:
                raise APIError(400, "Project ID mismatch")
            now = datetime.now(timezone.utc).isoformat()
            body = encode(value).decode("utf-8")
            with db() as con:
                result = con.execute(
                    "UPDATE projects SET name=?,body=?,revision=revision+1,updated_at=? WHERE id=? AND revision=?",
                    (value["name"], body, now, pid, old_rev))
                if result.rowcount != 1:
                    raise APIError(409, "Project changed or deleted on another device")
            return 200, {"id": pid, "revision": old_rev + 1}, []
        if method == "DELETE":
            old_rev = revision(env)
            with db() as con:
                result = con.execute("DELETE FROM projects WHERE id=? AND revision=?", (pid, old_rev))
                if result.rowcount != 1:
                    raise APIError(409, "Project changed or deleted on another device")
            return 200, {"deleted": True}, []
        raise APIError(405, "Method not allowed")

    def application(env, start_response):
        from http import HTTPStatus
        try:
            status, body, headers = dispatch(env)
            if not isinstance(body, bytes):
                body = encode(body)
                headers.append(("Content-Type", "application/json; charset=utf-8"))
        except APIError as err:
            status, body = err.status, encode({"error": err.message})
            headers = [("Content-Type", "application/json; charset=utf-8")]
        except (ValueError, OverflowError, RecursionError):
            status, body = 400, encode({"error": "Invalid project data"})
            headers = [("Content-Type", "application/json; charset=utf-8")]
        except sqlite3.OperationalError:
            status, body = 503, encode({"error": "Storage temporarily unavailable"})
            headers = [("Content-Type", "application/json; charset=utf-8")]
        except Exception:
            status, body = 500, encode({"error": "Server error"})
            headers = [("Content-Type", "application/json; charset=utf-8")]
        headers.extend([
            ("Content-Length", str(len(body))), ("Cache-Control", "no-store"),
            ("X-Content-Type-Options", "nosniff"), ("X-Frame-Options", "DENY"),
            ("Referrer-Policy", "no-referrer"), ("Content-Security-Policy", CSP),
        ])
        start_response(f"{status} {HTTPStatus(status).phrase}", headers)
        return [b"" if env.get("REQUEST_METHOD") == "HEAD" else body]

    return application

if __name__ == "__main__":
    from wsgiref.simple_server import make_server
    with make_server("127.0.0.1", int(os.getenv("PORT", "8000")), create_app()) as server:
        print("GARANTI Studio: http://127.0.0.1:" + str(server.server_port))
        server.serve_forever()
