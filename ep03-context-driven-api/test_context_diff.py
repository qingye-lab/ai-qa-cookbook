#!/usr/bin/env python3
"""Compare PRD-only test set (11 cases) vs full-context test set (42 cases)
and run the 3-gate test-data validation check against the live local Order API.
"""
import json
import pathlib
import sqlite3
import unittest
import urllib.error
import urllib.request

from server import SCHEMA_PATH, start_server


def request_json(url, method="GET", body=None):
    data = None if body is None else json.dumps(body).encode("utf-8")
    req = urllib.request.Request(url, data=data, method=method)
    if data is not None:
        req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read().decode("utf-8"))


def create_order(base, order_no, amount=100, currency="CNY", customer_id=1):
    return request_json(
        f"{base}/orders",
        "POST",
        {"customer_id": customer_id, "order_no": order_no, "amount": amount, "currency": currency},
    )


def set_status(base, order_id, status):
    return request_json(f"{base}/orders/{order_id}/status", "PATCH", {"status": status})


def run_set_a(base):
    """11 cases derived from PRD text alone."""
    results = []
    st, created = create_order(base, "ORD-000001", 100, "CNY")
    results.append(("A01 create valid", st, 201))
    oid1 = created["id"]

    results.append(("A02 amount 0", create_order(base, "ORD-000002", 0)[0], 400))
    results.append(("A03 amount -10", create_order(base, "ORD-000003", -10)[0], 400))
    results.append(("A04 currency EUR", create_order(base, "ORD-000004", 50, "EUR")[0], 400))
    results.append(("A05 get existing", request_json(f"{base}/orders/{oid1}")[0], 200))
    results.append(("A06 get missing", request_json(f"{base}/orders/99999")[0], 404))
    results.append(("A07 PENDING->PAID", set_status(base, oid1, "PAID")[0], 200))
    results.append(("A08 PAID->SHIPPED", set_status(base, oid1, "SHIPPED")[0], 200))
    results.append(("A09 SHIPPED->CANCELLED denied", set_status(base, oid1, "CANCELLED")[0], 409))

    st2, c2 = create_order(base, "ORD-000005", 80, "USD")
    results.append(("A10 PENDING->CANCELLED", set_status(base, c2["id"], "CANCELLED")[0], 200))
    results.append(("A11 list orders", request_json(f"{base}/orders")[0], 200))
    return results


def run_set_b_extra(base):
    """31 extra cases derived from OpenAPI (14) + schema (2) + state machine (15)."""
    results = []

    # OpenAPI constraints (14)
    results.append(("B01 amount min boundary 0.01", create_order(base, "ORD-100001", 0.01)[0], 201))
    results.append(("B02 amount max boundary 100000", create_order(base, "ORD-100002", 100000)[0], 201))
    results.append(("B03 amount below min 0.005", create_order(base, "ORD-100003", 0.005)[0], 400))
    results.append(("B04 amount above max 100000.01", create_order(base, "ORD-100004", 100000.01)[0], 400))
    results.append(("B05 order_no short", create_order(base, "ORD-123", 10)[0], 400))
    results.append(("B06 order_no bad prefix", create_order(base, "ABC-123456", 10)[0], 400))
    results.append(
        (
            "B07 missing customer_id",
            request_json(f"{base}/orders", "POST", {"order_no": "ORD-100005", "amount": 10, "currency": "CNY"})[0],
            400,
        )
    )
    results.append(
        (
            "B08 missing order_no",
            request_json(f"{base}/orders", "POST", {"customer_id": 1, "amount": 10, "currency": "CNY"})[0],
            400,
        )
    )
    results.append(
        (
            "B09 missing currency",
            request_json(f"{base}/orders", "POST", {"customer_id": 1, "order_no": "ORD-100006", "amount": 10})[0],
            400,
        )
    )
    results.append(("B10 amount wrong type string", create_order(base, "ORD-100007", "100")[0], 400))
    results.append(
        (
            "B11 unknown field additionalProperties",
            request_json(
                f"{base}/orders",
                "POST",
                {"customer_id": 1, "order_no": "ORD-100008", "amount": 10, "currency": "CNY", "note": "extra"},
            )[0],
            400,
        )
    )
    results.append(("B12 list invalid enum status", request_json(f"{base}/orders?status=REFUNDED")[0], 400))
    results.append(("B13 list empty status param", request_json(f"{base}/orders?status=")[0], 400))
    results.append(("B14 list non-integer customer_id", request_json(f"{base}/orders?customer_id=abc")[0], 400))

    # Schema constraints (2)
    results.append(("B15 FK missing customer 9999", create_order(base, "ORD-100009", 50, "CNY", 9999)[0], 422))
    create_order(base, "ORD-100010", 50)
    results.append(("B16 UNIQUE duplicate order_no", create_order(base, "ORD-100010", 50)[0], 409))

    # State machine rules (15)
    seq = 200001

    def fresh(target_state):
        nonlocal seq
        _, obj = create_order(base, f"ORD-{seq}", 20)
        seq += 1
        oid = obj["id"]
        if target_state == "PAID":
            set_status(base, oid, "PAID")
        elif target_state == "SHIPPED":
            set_status(base, oid, "PAID")
            set_status(base, oid, "SHIPPED")
        elif target_state == "DELIVERED":
            set_status(base, oid, "PAID")
            set_status(base, oid, "SHIPPED")
            set_status(base, oid, "DELIVERED")
        elif target_state == "CANCELLED":
            set_status(base, oid, "CANCELLED")
        return oid

    transitions = [
        ("B17 SHIPPED->DELIVERED", "SHIPPED", "DELIVERED", 200),
        ("B18 PAID->CANCELLED", "PAID", "CANCELLED", 200),
        ("B19 PENDING->SHIPPED", "PENDING", "SHIPPED", 409),
        ("B20 PENDING->DELIVERED", "PENDING", "DELIVERED", 409),
        ("B21 PAID->PAID", "PAID", "PAID", 409),
        ("B22 PAID->DELIVERED", "PAID", "DELIVERED", 409),
        ("B23 PAID->PENDING enum 400", "PAID", "PENDING", 400),
        ("B24 SHIPPED->PAID", "SHIPPED", "PAID", 409),
        ("B25 SHIPPED->SHIPPED", "SHIPPED", "SHIPPED", 409),
        ("B26 DELIVERED->PAID", "DELIVERED", "PAID", 409),
        ("B27 DELIVERED->SHIPPED", "DELIVERED", "SHIPPED", 409),
        ("B28 DELIVERED->DELIVERED", "DELIVERED", "DELIVERED", 409),
        ("B29 DELIVERED->CANCELLED", "DELIVERED", "CANCELLED", 409),
        ("B30 CANCELLED->PAID", "CANCELLED", "PAID", 409),
        ("B31 CANCELLED->DELIVERED", "CANCELLED", "DELIVERED", 409),
    ]
    for name, src, dst, exp in transitions:
        oid = fresh(src)
        results.append((name, set_status(base, oid, dst)[0], exp))

    return results


class ContextDiffTest(unittest.TestCase):
    def test_conforming_server_passes_all_42_cases(self):
        httpd, base, _ = start_server(port=0, buggy=False)
        try:
            a = run_set_a(base)
            b_extra = run_set_b_extra(base)
            all_cases = a + b_extra
            self.assertEqual(len(a), 11)
            self.assertEqual(len(b_extra), 31)
            self.assertEqual(len(all_cases), 42)
            failures = [(name, got, exp) for name, got, exp in all_cases if got != exp]
            self.assertEqual(failures, [])
        finally:
            httpd.shutdown()
            httpd.server_close()

    def test_buggy_server_passes_set_a_but_fails_set_b(self):
        httpd, base, _ = start_server(port=0, buggy=True)
        try:
            a = run_set_a(base)
            self.assertEqual([(n, g, e) for n, g, e in a if g != e], [])
            b_extra = run_set_b_extra(base)
            caught = [n for n, g, e in b_extra if g != e]
            self.assertEqual(caught, ["B03 amount below min 0.005", "B22 PAID->DELIVERED"])
        finally:
            httpd.shutdown()
            httpd.server_close()

    def test_three_gate_data_validation_finds_db_vs_api_gap(self):
        conn = sqlite3.connect(":memory:")
        conn.executescript(SCHEMA_PATH.read_text(encoding="utf-8"))
        candidates = [
            (1, "ORD-300001", 100.0, "CNY", "PENDING"),
            (2, "ORD-300002", 50.0, "USD", "PAID"),
            (1, "ORD-300003", 0.005, "CNY", "PENDING"),   # passes DB CHECK (>0), fails API (>=0.01)
            (1, "BAD", 10.0, "CNY", "PENDING"),            # passes DB TEXT, fails API pattern
            (1, "ORD-300004", 0, "CNY", "PENDING"),        # DB CHECK fail
            (1, "ORD-300005", -10, "CNY", "PENDING"),      # DB CHECK fail
            (1, "ORD-300006", 10, "EUR", "PENDING"),       # DB CHECK fail
            (1, "ORD-300007", 10, "CNY", "REFUNDED"),      # DB CHECK fail
            (9999, "ORD-300008", 10, "CNY", "PENDING"),    # DB FK fail
            (1, "ORD-300001", 20, "CNY", "PENDING"),       # DB UNIQUE fail
            (None, "ORD-300009", 10, "CNY", "PENDING"),    # DB NOT NULL fail
            (1, None, 10, "CNY", "PENDING"),               # DB NOT NULL fail
        ]
        db_passed = []
        db_blocked = 0
        for row in candidates:
            try:
                conn.execute(
                    "INSERT INTO orders (customer_id, order_no, amount, currency, status) VALUES (?, ?, ?, ?, ?)",
                    row,
                )
                db_passed.append(row)
            except sqlite3.IntegrityError:
                db_blocked += 1

        self.assertEqual(db_blocked, 8)
        self.assertEqual(len(db_passed), 4)

        httpd, base, _ = start_server(port=0, buggy=False)
        try:
            api_rejected = []
            for cid, order_no, amount, currency, _ in db_passed:
                st, _ = create_order(base, order_no, amount, currency, cid)
                if st != 201:
                    api_rejected.append((order_no, amount, st))
            self.assertEqual(api_rejected, [("ORD-300003", 0.005, 400), ("BAD", 10.0, 400)])
        finally:
            httpd.shutdown()
            httpd.server_close()


if __name__ == "__main__":
    unittest.main(verbosity=2)
