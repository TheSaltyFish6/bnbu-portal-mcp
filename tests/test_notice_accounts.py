"""Use the public reminder entry points with real, pre-synced ActiveSync caches and a local iSpace site."""
import json
import os
import subprocess
import sys
import time
from datetime import datetime, timezone
from types import SimpleNamespace

from portal_mcp import notices, tools
from portal_mcp.mail import tools as mail
from portal_mcp.mail.eas import WINDOW_90D, Eas


DAY = 86400


def cached_mailbox(user, host, messages, directory=None):
    mailbox = Eas(user, "fixture-password", host=host, directory=directory)
    with mailbox.db as db:
        db.execute("INSERT OR REPLACE INTO folders (id, parent, name, type, synckey, complete, synced_at, window) "
                   "VALUES ('2', '0', 'Inbox', 2, 'k1', 1, ?, ?)", (time.time(), WINDOW_90D))
        for sid, subject, timestamp in messages:
            date = datetime.fromtimestamp(timestamp, timezone.utc).isoformat()
            db.execute("INSERT OR REPLACE INTO messages (folder, sid, subject, sender, date_utc) "
                       "VALUES ('2', ?, ?, 'teacher@example.test', ?)", (sid, subject, date))
    return mailbox


def mail_titles(result):
    assert result["sources"]["mail"]["status"] == "ok", result.get("mail_error")
    return [item["title"] for item in result["notices"] if item["source"] == "mail"]


def test_cli_switches_mail_accounts_in_three_fresh_processes(site):
    host = site + "/mail"
    now = int(time.time())
    for user, title, first in [("a@example.test", "A's copy", True), ("b@example.test", "B's copy", True),
                               ("a@example.test", "A's copy", False)]:
        mailbox = cached_mailbox(user, host, [("same-server-id", title, now)])
        mailbox.db.close()
        mailbox.http.close()
        env = {**os.environ, "EXMAIL_USER": user, "EXMAIL_PASSWORD": "fixture-password", "EXMAIL_HOST": host,
               "NO_PROXY": "127.0.0.1,localhost", "no_proxy": "127.0.0.1,localhost"}
        run = subprocess.run([sys.executable, "-m", "portal_mcp", "new-notices"], env=env,
                             text=True, capture_output=True, check=True, timeout=30)
        result = json.loads(run.stdout)
        assert result["sources"]["mail"]["first_run"] is first
        assert mail_titles(result) == ([title] if first else [])


def test_mail_identity_uses_client_address_and_host_across_custom_cache_directories(site, tmp_path, monkeypatch):
    monkeypatch.setenv("EXMAIL_USER", "unrelated@example.test")
    monkeypatch.setenv("EXMAIL_PASSWORD", "fixture-password")
    now = int(time.time())
    first_host, second_host = site + "/first", site + "/second"
    mail.set_client(cached_mailbox("user@example.test", first_host, [("1", "First host", now)], tmp_path / "custom"))
    assert mail_titles(tools.new_notices()) == ["First host"]
    mail.set_client(cached_mailbox(" USER@EXAMPLE.TEST ", first_host + "/", [("1", "Same host", now)], tmp_path / "moved"))
    assert mail_titles(tools.new_notices()) == []
    mail.set_client(cached_mailbox("user@example.test", second_host, [("1", "Second host", now)], tmp_path / "custom"))
    assert mail_titles(tools.new_notices()) == ["Second host"]


def test_stale_client_reports_rebound_cache_without_consuming_either_account(site, tmp_path):
    now, host, shared = int(time.time()), site + "/mail", tmp_path / "shared"
    first = cached_mailbox("first@example.test", host, [("1", "First", now)], shared)
    second = cached_mailbox("second@example.test", host, [("1", "Second", now)], shared)
    mail.set_client(first)
    stale = tools.new_notices()
    assert stale["sources"]["mail"]["status"] == "error" and "another account" in stale["mail_error"]
    assert not [item for item in stale["notices"] if item["source"] == "mail"]
    mail.set_client(second)
    assert mail_titles(tools.new_notices()) == ["Second"]
    mail.set_client(cached_mailbox("first@example.test", host, [("1", "First", now)]))
    assert mail_titles(tools.new_notices()) == ["First"]


def test_first_successful_empty_mailbox_and_seven_day_boundary(site, monkeypatch):
    now = 2_000_000_000
    clock = SimpleNamespace(time=lambda: now - 30 * DAY)
    monkeypatch.setattr(notices, "time", clock)
    host = site + "/mail"
    mail.set_client(cached_mailbox("early@example.test", host, []))
    empty = tools.new_notices()
    assert mail_titles(empty) == [] and empty["sources"]["mail"]["first_run"]

    clock.time = lambda: now
    messages = [("recent", "Recent", now - DAY), ("edge", "Exact boundary", now - 7 * DAY),
                ("old", "One second outside", now - 7 * DAY - 1), ("older", "Twenty days", now - 20 * DAY)]
    mail.set_client(cached_mailbox("later@example.test", host, messages))
    later = tools.new_notices()
    assert later["sources"]["mail"]["first_run"]
    assert mail_titles(later) == ["Recent", "Exact boundary"]
    mail.set_client(cached_mailbox("early@example.test", host, messages))
    early = tools.new_notices()
    assert not early["sources"]["mail"]["first_run"]
    assert mail_titles(early) == ["Recent", "Exact boundary", "One second outside", "Twenty days"]
