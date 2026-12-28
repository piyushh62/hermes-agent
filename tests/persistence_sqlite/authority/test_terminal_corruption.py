"""Corrupt tombstones must not turn an exact retry into a new admission."""
import sqlite3
from contextlib import nullcontext
from types import SimpleNamespace

import pytest

from persistence.core.errors import AuthorityRefusal
from persistence.sqlite.authority import _runtime as runtime
from persistence.sqlite.conversation._store.retirement import RETIRED_PREFIX


@pytest.fixture
def db():
    conn = sqlite3.connect(":memory:")
    conn.executescript("""
        CREATE TABLE state_meta(key TEXT PRIMARY KEY, value TEXT);
        CREATE TABLE runtime_epoch(singleton INTEGER, epoch INTEGER);
        INSERT INTO runtime_epoch VALUES(1, 1);
    """)
    try:
        yield conn
    finally:
        conn.close()


@pytest.mark.parametrize("pointer", ["{", "[]", "null", '"dangling"'])
def test_retry_refuses_corrupt_pointer(db, pointer):
    db.executemany("INSERT INTO state_meta VALUES(?,?)", [
        (RETIRED_PREFIX + "s", "1"), (runtime.identity_key("api", "s", "req"), pointer)])
    holder = SimpleNamespace(_read_ctx=lambda: nullcontext(db))
    with pytest.raises(AuthorityRefusal, match="storage_unavailable"):
        runtime.retry_terminal_admission(holder, epoch=1, principal_id="api", session_id="s",
                                         request_id="req", payload={"text": "hello"})


def test_scan_skips_broken_neighbors(db):
    db.executemany("INSERT INTO state_meta VALUES(?,?)", [
        (runtime.ADMISSION_PREFIX + "bad", "{"),
        (runtime.ADMISSION_PREFIX + "ok", '{"principal_id":"api","request_id":"req"}')])
    assert runtime.terminal_api_admissions(db, "req") == [{"principal_id": "api", "request_id": "req"}]
