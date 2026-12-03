"""Local web app for NELA. Runs on the same computer as Ollama and its data."""

from __future__ import annotations

import json
import mimetypes
import sqlite3
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import main as nela

APP_DIR = Path(__file__).resolve().parent
WEB_DIR = APP_DIR / "web"
HOST = "127.0.0.1"
PORT = 8766
MAX_BODY_BYTES = 256_000


def ensure_database() -> None:
    nela.DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    if not nela.DB_PATH.exists() and nela.LEGACY_DB_PATH.exists():
        nela.LEGACY_DB_PATH.replace(nela.DB_PATH)
    store = nela.LocalStore(nela.DB_PATH)
    store.close()


def row_dict(row: sqlite3.Row) -> dict[str, object]:
    return {key: row[key] for key in row.keys()}


class NelaHandler(BaseHTTPRequestHandler):
    server_version = "NELA/0.1"

    def log_message(self, format: str, *args: object) -> None:
        print(f"NELA web: {args[0]}")

    def send_json(self, payload: object, status: int = 200) -> None:
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def read_json(self) -> dict[str, object]:
        try:
            size = int(self.headers.get("Content-Length", "0"))
        except ValueError as error:
            raise ValueError("Invalid request length.") from error
        if size < 0 or size > MAX_BODY_BYTES:
            raise ValueError("Request is too large.")
        try:
            value = json.loads(self.rfile.read(size) or b"{}")
        except json.JSONDecodeError as error:
            raise ValueError("Request must contain valid JSON.") from error
        if not isinstance(value, dict):
            raise ValueError("Request must be a JSON object.")
        return value

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        route = parsed.path
        try:
            if route == "/api/status":
                self.send_json({"name": "NELA", "model": nela.MODEL,
                                "ollama": ollama_available(), "storage": "This computer"})
            elif route == "/api/chat" or route == "/api/history":
                with_store = nela.LocalStore(nela.DB_PATH)
                try:
                    rows = list(reversed(with_store.history(limit=80)))
                    self.send_json([row_dict(row) for row in rows])
                finally:
                    with_store.close()
            elif route == "/api/notes":
                query = parse_qs(parsed.query).get("q", [""])[0]
                with_store = nela.LocalStore(nela.DB_PATH)
                try:
                    self.send_json([row_dict(row) for row in with_store.notes(query)])
                finally:
                    with_store.close()
            elif route == "/api/reminders":
                with_store = nela.LocalStore(nela.DB_PATH)
                try:
                    self.send_json([row_dict(row) for row in with_store.reminders()])
                finally:
                    with_store.close()
            elif route == "/api/reminders/due":
                with_store = nela.LocalStore(nela.DB_PATH)
                try:
                    rows = with_store.connection.execute(
                        "SELECT id, text, due_at FROM reminders "
                        "WHERE completed = 0 AND notified = 0 AND due_at <= ?",
                        (nela.utc_now().isoformat(),),
                    ).fetchall()
                    with_store.connection.executemany(
                        "UPDATE reminders SET notified = 1 WHERE id = ?",
                        [(int(row["id"]),) for row in rows],
                    )
                    with_store.connection.commit()
                    self.send_json([row_dict(row) for row in rows])
                finally:
                    with_store.close()
            else:
                self.serve_static(route)
        except Exception as error:
            self.send_json({"error": str(error)}, 500)

    def do_POST(self) -> None:
        route = urlparse(self.path).path
        try:
            body = self.read_json()
            if route == "/api/chat":
                self.chat(body)
            elif route == "/api/notes":
                note = str(body.get("text", "")).strip()
                if not note:
                    raise ValueError("Write a note first.")
                store = nela.LocalStore(nela.DB_PATH)
                try:
                    store.add_note(note)
                finally:
                    store.close()
                self.send_json({"ok": True})
            elif route == "/api/reminders":
                text = str(body.get("text", "")).strip()
                due = str(body.get("dueAt", "")).strip()
                if not text or not due:
                    raise ValueError("Add a reminder and choose a date and time.")
                due_at = datetime.fromisoformat(due)
                if due_at.tzinfo is None:
                    due_at = due_at.astimezone()
                store = nela.LocalStore(nela.DB_PATH)
                try:
                    store.add_reminder(due_at, text)
                finally:
                    store.close()
                self.send_json({"ok": True})
            else:
                self.send_json({"error": "Not found."}, 404)
        except ValueError as error:
            self.send_json({"error": str(error)}, 400)
        except Exception as error:
            self.send_json({"error": str(error)}, 500)

    def do_PATCH(self) -> None:
        route = urlparse(self.path).path
        try:
            if not route.startswith("/api/reminders/"):
                self.send_json({"error": "Not found."}, 404)
                return
            reminder_id = int(route.rsplit("/", 1)[-1])
            store = nela.LocalStore(nela.DB_PATH)
            try:
                updated = store.complete_reminder(reminder_id)
            finally:
                store.close()
            self.send_json({"ok": updated}, 200 if updated else 404)
        except ValueError:
            self.send_json({"error": "Invalid reminder ID."}, 400)

    def do_DELETE(self) -> None:
        route = urlparse(self.path).path
        try:
            if route.startswith("/api/notes/"):
                item_id = int(route.rsplit("/", 1)[-1])
                operation = "note"
            elif route.startswith("/api/reminders/"):
                item_id = int(route.rsplit("/", 1)[-1])
                operation = "reminder"
            else:
                self.send_json({"error": "Not found."}, 404)
                return
            store = nela.LocalStore(nela.DB_PATH)
            try:
                deleted = (store.delete_note(item_id) if operation == "note"
                           else store.delete_reminder(item_id))
            finally:
                store.close()
            self.send_json({"ok": deleted}, 200 if deleted else 404)
        except ValueError:
            self.send_json({"error": "Invalid item ID."}, 400)

    def chat(self, body: dict[str, object]) -> None:
        text = str(body.get("message", "")).strip()
        online = bool(body.get("online", False))
        device_storage = bool(body.get("deviceStorage", False))
        if not text:
            raise ValueError("Type or dictate a message first.")
        if device_storage:
            if online:
                answer = nela.answer_online(text)
            else:
                system = nela.SYSTEM_PROMPT
                notes = body.get("notes", [])
                if isinstance(notes, list):
                    safe_notes = [str(note)[:2000] for note in notes[:12] if str(note).strip()]
                    if safe_notes:
                        system += "\n\nRelevant saved notes from this device:\n" + "\n".join(
                            f"- {note}" for note in safe_notes
                        )
                history = body.get("history", [])
                safe_history = []
                if isinstance(history, list):
                    for item in history[-20:]:
                        if not isinstance(item, dict):
                            continue
                        role = str(item.get("role", ""))
                        content = str(item.get("content", ""))
                        if role in {"user", "assistant"} and content.strip():
                            safe_history.append({"role": role, "content": content[:8000]})
                answer = nela.ask_ollama(
                    [{"role": "system", "content": system}, *safe_history,
                     {"role": "user", "content": text}]
                )
            self.send_json({"answer": answer, "online": online, "stored": "device"})
            return

        store = nela.LocalStore(nela.DB_PATH)
        try:
            prior = store.recent_messages()
            store.add_message("user", text)
            if online:
                answer = nela.answer_online(text)
            else:
                system = nela.SYSTEM_PROMPT
                memories = store.memories()[:12]
                if memories:
                    system += "\n\nSaved profile memories:\n" + "\n".join(
                        f"- {row['text']}" for row in reversed(memories)
                    )
                notes = store.relevant_notes(text)
                if notes:
                    system += "\n\nRelevant saved notes:\n" + "\n".join(
                        f"- {note}" for note in notes
                    )
                answer = nela.ask_ollama(
                    [{"role": "system", "content": system}, *prior,
                     {"role": "user", "content": text}]
                )
            store.add_message("assistant", answer)
        finally:
            store.close()
        self.send_json({"answer": answer, "online": online})

    def serve_static(self, route: str) -> None:
        relative = "index.html" if route in {"", "/"} else route.lstrip("/")
        target = (WEB_DIR / relative).resolve()
        if not target.is_relative_to(WEB_DIR.resolve()) or not target.is_file():
            self.send_error(404)
            return
        data = target.read_bytes()
        content_type = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
        if content_type.startswith("text/") or content_type in {
            "application/javascript", "application/json"
        }:
            content_type += "; charset=utf-8"
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


def ollama_available() -> bool:
    url = nela.OLLAMA_URL.rsplit("/api/", 1)[0] + "/api/tags"
    try:
        import urllib.request
        with urllib.request.urlopen(url, timeout=1.5):
            return True
    except Exception:
        return False


def main() -> None:
    ensure_database()
    server = ThreadingHTTPServer((HOST, PORT), NelaHandler)
    print(f"NELA app is ready: http://{HOST}:{PORT}")
    print("This first app version runs on this computer. Press Ctrl+C to stop it.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nNELA app stopped.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()

