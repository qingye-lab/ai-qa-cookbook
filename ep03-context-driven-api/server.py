#!/usr/bin/env python3
"""Minimal Order API server using only the Python standard library + SQLite.

Supports an optional `--buggy` flag (or buggy=True) that intentionally reproduces
two real-world requirement-only blind spots:
  1. Accepts amount > 0 (so 0.005 slips through instead of enforcing >= 0.01)
  2. Allows PAID -> DELIVERED skip-state transition
"""
import argparse
import json
import pathlib
import re
import sqlite3
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

SCHEMA_PATH = pathlib.Path(__file__).with_name("schema.sql")
ORDER_NO_RE = re.compile(r"^ORD-[0-9]{6}$")
ALLOWED_CURRENCIES = {"CNY", "USD"}
ALLOWED_STATUS_FILTER = {"PENDING", "PAID", "SHIPPED", "DELIVERED", "CANCELLED"}
ALLOWED_PATCH_STATUS = {"PAID", "SHIPPED", "DELIVERED", "CANCELLED"}
VALID_TRANSITIONS = {
    "PENDING": {"PAID", "CANCELLED"},
    "PAID": {"SHIPPED", "CANCELLED"},
    "SHIPPED": {"DELIVERED"},
    "DELIVERED": set(),
    "CANCELLED": set(),
}
MAX_SQLITE_INT = 9223372036854775807


def init_db():
    conn = sqlite3.connect(":memory:", check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.executescript(SCHEMA_PATH.read_text(encoding="utf-8"))
    return conn


def make_handler(conn, lock, buggy=False):
    class OrderHandler(BaseHTTPRequestHandler):
        def log_message(self, fmt, *args):
            return

        def _send_json(self, status, payload):
            raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def _read_json(self):
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length) if length > 0 else b"{}"
            try:
                text = raw.decode("utf-8")
                data = json.loads(text)
            except (UnicodeDecodeError, json.JSONDecodeError):
                return None, "invalid JSON body"
            if not isinstance(data, dict):
                return None, "JSON body must be an object"
            return data, None

        def do_GET(self):
            parsed = urlparse(self.path)
            if parsed.path == "/orders":
                raw_qs = parse_qs(parsed.query, keep_blank_values=True)
                where = []
                params = []
                if "status" in raw_qs:
                    status = raw_qs["status"][0]
                    if status not in ALLOWED_STATUS_FILTER:
                        return self._send_json(400, {"error": f"invalid status: {status!r}"})
                    where.append("status = ?")
                    params.append(status)
                if "customer_id" in raw_qs:
                    cid_raw = raw_qs["customer_id"][0]
                    try:
                        cid = int(cid_raw)
                    except ValueError:
                        return self._send_json(400, {"error": "customer_id must be integer"})
                    if cid < 1 or cid > MAX_SQLITE_INT:
                        return self._send_json(400, {"error": "customer_id out of range"})
                    where.append("customer_id = ?")
                    params.append(cid)
                sql = "SELECT id, customer_id, order_no, amount, currency, status FROM orders"
                if where:
                    sql += " WHERE " + " AND ".join(where)
                sql += " ORDER BY id ASC"
                with lock:
                    rows = [dict(r) for r in conn.execute(sql, params).fetchall()]
                return self._send_json(200, {"items": rows})

            m = re.match(r"^/orders/([0-9]+)$", parsed.path)
            if m:
                oid = int(m.group(1))
                if oid < 1 or oid > MAX_SQLITE_INT:
                    return self._send_json(400, {"error": "id out of range"})
                with lock:
                    row = conn.execute(
                        "SELECT id, customer_id, order_no, amount, currency, status FROM orders WHERE id = ?",
                        (oid,),
                    ).fetchone()
                if row is None:
                    return self._send_json(404, {"error": "order not found"})
                return self._send_json(200, dict(row))

            return self._send_json(404, {"error": "not found"})

        def do_POST(self):
            parsed = urlparse(self.path)
            if parsed.path != "/orders":
                return self._send_json(404, {"error": "not found"})
            data, err = self._read_json()
            if err:
                return self._send_json(400, {"error": err})

            allowed_keys = {"customer_id", "order_no", "amount", "currency"}
            extra = set(data.keys()) - allowed_keys
            if extra:
                return self._send_json(400, {"error": f"unknown fields: {sorted(extra)}"})
            missing = allowed_keys - set(data.keys())
            if missing:
                return self._send_json(400, {"error": f"missing fields: {sorted(missing)}"})

            cid = data["customer_id"]
            if isinstance(cid, bool) or not isinstance(cid, int) or cid < 1 or cid > MAX_SQLITE_INT:
                return self._send_json(400, {"error": "invalid customer_id"})

            order_no = data["order_no"]
            if not isinstance(order_no, str) or not ORDER_NO_RE.match(order_no):
                return self._send_json(400, {"error": "invalid order_no"})

            amount = data["amount"]
            if isinstance(amount, bool) or not isinstance(amount, (int, float)):
                return self._send_json(400, {"error": "amount must be number"})
            min_amount = 0 if buggy else 0.01
            if (amount <= 0 if buggy else amount < min_amount) or amount > 100000:
                return self._send_json(400, {"error": "amount out of range"})

            currency = data["currency"]
            if currency not in ALLOWED_CURRENCIES:
                return self._send_json(400, {"error": "invalid currency"})

            with lock:
                exists = conn.execute("SELECT 1 FROM customers WHERE id = ?", (cid,)).fetchone()
                if exists is None:
                    return self._send_json(422, {"error": "customer does not exist"})
                try:
                    cur = conn.execute(
                        "INSERT INTO orders (customer_id, order_no, amount, currency, status) VALUES (?, ?, ?, ?, 'PENDING')",
                        (cid, order_no, float(amount), currency),
                    )
                    conn.commit()
                    row = conn.execute(
                        "SELECT id, customer_id, order_no, amount, currency, status FROM orders WHERE id = ?",
                        (cur.lastrowid,),
                    ).fetchone()
                except sqlite3.IntegrityError:
                    return self._send_json(409, {"error": "duplicate order_no"})
            return self._send_json(201, dict(row))

        def do_PATCH(self):
            parsed = urlparse(self.path)
            m = re.match(r"^/orders/([0-9]+)/status$", parsed.path)
            if not m:
                return self._send_json(404, {"error": "not found"})
            oid = int(m.group(1))
            if oid < 1 or oid > MAX_SQLITE_INT:
                return self._send_json(400, {"error": "id out of range"})

            data, err = self._read_json()
            if err:
                return self._send_json(400, {"error": err})
            if set(data.keys()) != {"status"}:
                return self._send_json(400, {"error": "body must contain only status"})
            target = data["status"]
            if target not in ALLOWED_PATCH_STATUS:
                return self._send_json(400, {"error": f"invalid target status: {target!r}"})

            with lock:
                row = conn.execute("SELECT id, status FROM orders WHERE id = ?", (oid,)).fetchone()
                if row is None:
                    return self._send_json(404, {"error": "order not found"})
                current = row["status"]
                allowed = set(VALID_TRANSITIONS[current])
                if buggy and current == "PAID":
                    allowed.add("DELIVERED")
                if target not in allowed:
                    return self._send_json(409, {"error": f"illegal transition {current} -> {target}"})
                conn.execute("UPDATE orders SET status = ? WHERE id = ?", (target, oid))
                conn.commit()
                updated = conn.execute(
                    "SELECT id, customer_id, order_no, amount, currency, status FROM orders WHERE id = ?",
                    (oid,),
                ).fetchone()
            return self._send_json(200, dict(updated))

        def do_TRACE(self):
            return self._send_json(405, {"error": "method not allowed"})

    return OrderHandler


def start_server(port=0, buggy=False):
    conn = init_db()
    lock = threading.Lock()
    httpd = ThreadingHTTPServer(("127.0.0.1", port), make_handler(conn, lock, buggy=buggy))
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    host, actual_port = httpd.server_address
    return httpd, f"http://{host}:{actual_port}", conn


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--buggy", action="store_true")
    args = parser.parse_args()
    httpd, url, _ = start_server(port=args.port, buggy=args.buggy)
    print(f"Order API listening on {url} (buggy={args.buggy})")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        httpd.shutdown()
