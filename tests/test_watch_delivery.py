import subprocess
import sys
import time
from types import SimpleNamespace

import conftest
from portal_mcp import notices, tools


def test_desktop_retries_in_a_new_process_for_the_right_account(site, monkeypatch):
    original = conftest.moodle
    user = 7

    def account_data(fn, params):
        data = original(fn, params)
        if fn == "core_webservice_get_site_info":
            data["userid"] = user
        if fn == "mod_forum_get_forum_discussions":
            data["discussions"][0]["name"] = f"Notice for user {user}"
        return data

    monkeypatch.setattr(conftest, "moodle", account_data)
    monkeypatch.setenv("PYTHON_KEYRING_BACKEND", "keyring.backends.null.Keyring")
    runner = """
import sys
from portal_mcp.client import ISpace
from portal_mcp.notices import watch

def push(title, body):
    print("DESKTOP " + body)
    return sys.argv[1] == "accept"

watch(ISpace(), once=True, push=push)
"""

    def poll(action):
        return subprocess.run([sys.executable, "-c", runner, action], capture_output=True,
                              text=True, timeout=30, check=True)

    first = poll("fail")
    assert "announcement [Course One]: Notice for user 7" in first.stdout
    assert "DESKTOP 3 new:" in first.stdout
    assert "desktop: notification failed" in first.stderr
    assert "notification failed" not in first.stdout

    user = 8
    other = poll("accept")
    assert "DESKTOP 3 new:" in other.stdout and "Notice for user 8" in other.stdout
    assert "Notice for user 7" not in other.stdout

    user = 7
    retry = poll("accept")
    assert retry.stdout.startswith("DESKTOP 3 new:") and len(retry.stdout.splitlines()) == 1
    assert "Notice for user 7" in retry.stdout and "Notice for user 8" not in retry.stdout
    assert poll("accept").stdout == ""


def test_failed_deadline_delivery_is_retried_without_reprinting(site, monkeypatch):
    c = tools.client()
    notices.mark_notices_seen(c)
    row = {"assignid": 99, "due_ts": int(time.time()) + 3600, "due": "today", "in": "1h",
           "course": "Course", "name": "Essay"}
    monkeypatch.setattr(c, "upcoming_deadlines", lambda days: [row])
    log, sent = [], []

    def reject(title, body):
        raise RuntimeError("desktop offline")

    assert notices.watch(c, deadlines=2, once=True, out=log.append, push=reject) == ["DUE today (1h): Course / Essay"]
    assert any("notification failed (RuntimeError)" in line for line in log)
    assert notices.watch(c, deadlines=2, once=True, out=log.append, push=lambda t, b: sent.append(b)) == []
    assert notices.watch(c, deadlines=2, once=True, out=log.append, push=lambda t, b: sent.append(b)) == []
    assert sent == ["1 new: Due soon: Essay"]
    assert sum(line.startswith("DUE ") for line in log) == 1


def test_new_identity_during_deadline_check_defers_previous_users_desktop(site, monkeypatch):
    c = tools.client()
    original_scope = notices._ispace_scope(c)
    log, sent = [], []
    with monkeypatch.context() as patch:
        patch.setattr(notices, "_due_soon", lambda *a, **kw: ([], ["ispace:new-user"]))
        assert notices.watch(c, deadlines=1, once=True, out=log.append, push=lambda t, b: sent.append(b)) == []
    assert sent == [] and notices.notice_state.pending([original_scope])
    assert notices.watch(c, once=True, out=log.append, push=lambda t, b: sent.append(b)) == []
    assert len(sent) == 1


def test_deadline_check_can_recover_after_notice_identity_failed(site, monkeypatch):
    c = tools.client()
    userid = c.userid

    def temporarily_unavailable():
        monkeypatch.setattr(c, "userid", userid)
        raise notices.ISpaceError("temporarily unavailable")

    monkeypatch.setattr(c, "userid", temporarily_unavailable)
    monkeypatch.setattr(c, "upcoming_deadlines", lambda days: [
        {"assignid": 1, "due_ts": int(time.time()) + 3600, "due": "today", "in": "1h",
         "course": "Course", "name": "Essay"}])
    log, sent = [], []
    assert notices.watch(c, deadlines=2, once=True, out=log.append, push=lambda t, b: sent.append(b)) == [
        "DUE today (1h): Course / Essay"]
    assert "ispace: temporarily unavailable" in log
    assert sent == ["1 new: Due soon: Essay"]


def test_mailbox_failure_defers_its_pending_titles_until_a_successful_read(site, monkeypatch):
    c = tools.client()
    notices.mark_notices_seen(c)
    mailbox = SimpleNamespace(user="student@example.test", host="mail.example.test")
    item = {"key": "mail:inbox:1", "source": "mail", "title": "Inbox reminder", "from": "Teacher",
            "date": "today", "ts": time.time()}
    monkeypatch.setattr(notices.mail, "client", lambda: mailbox)
    monkeypatch.setattr(notices.mail, "inbox_for_notices", lambda box: [item])
    log, sent = [], []
    assert notices.watch(c, once=True, out=log.append, push=lambda *args: False)

    def offline(box):
        raise notices.MailError("mailbox unavailable")

    monkeypatch.setattr(notices.mail, "inbox_for_notices", offline)
    assert notices.watch(c, once=True, out=log.append, push=lambda t, b: sent.append(b)) == []
    assert sent == [] and "mail: mailbox unavailable" in log
    monkeypatch.setattr(notices.mail, "inbox_for_notices", lambda box: [])
    assert notices.watch(c, once=True, out=log.append, push=lambda t, b: sent.append(b)) == []
    assert sent == ["1 new: Inbox reminder"]
