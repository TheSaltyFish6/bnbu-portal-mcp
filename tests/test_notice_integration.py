import json
from urllib.parse import parse_qsl

import httpx

import conftest
from portal_mcp import cli, notices, tools
from portal_mcp.client import ISpace

DAY = 86400


def test_ispace_identity_scopes_both_notices_and_deadlines(site, monkeypatch):
    original = conftest.moodle
    uid = 7

    def moodle(fn, params):
        data = original(fn, params)
        if fn == "core_webservice_get_site_info":
            data["userid"] = uid
        if fn == "mod_assign_get_assignments":
            data["courses"][0]["assignments"][0]["duedate"] = conftest.NOW + 3600
        return data

    monkeypatch.setattr(conftest, "moodle", moodle)

    def poll():
        c = ISpace()
        try:
            return len(notices.new_notices(c)["notices"]), len(notices.due_soon(c, 2))
        finally:
            c.http.close()

    assert poll() == (3, 1)
    uid = 8
    assert poll() == (3, 1)
    uid = 7
    assert poll() == (0, 0)
    monkeypatch.setenv("ISPACE_URL", site.replace("127.0.0.1", "localhost"))
    assert poll() == (3, 1)


def test_relogin_discards_mixed_results_before_claiming(site, monkeypatch):
    c = tools.client()
    renewed = False

    def response(request):
        nonlocal renewed
        p = dict(parse_qsl(request.content.decode()))
        fn, token = p["wsfunction"], p["wstoken"]
        if fn == "mod_label_get_labels_by_courses" and token == "old" and not renewed:
            renewed = True
            return httpx.Response(200, json={"exception": "x", "errorcode": "invalidtoken", "message": "expired"})
        result = conftest.moodle(fn, p)
        if fn == "core_webservice_get_site_info":
            result["userid"] = 8 if token == "new" else 7
        if fn == "mod_forum_get_forum_discussions":
            result["discussions"][0]["name"] = "Second account notice" if token == "new" else "First account notice"
        return httpx.Response(200, json=result)

    c.http.close()
    with httpx.Client(transport=httpx.MockTransport(response)) as http:
        c.http = http
        c._token = "old"
        monkeypatch.setattr(c, "_login", lambda: "new")
        assert c.userid() == 7
        result = notices.new_notices(c)
        assert c.userid() == 8 and c.session_generation == 1
        assert [n["title"] for n in result["notices"] if n["source"] == "announcement"] == ["Second account notice"]
        assert notices.new_notices(c)["notices"] == []
        other = ISpace()
        other.http.close()
        other.http, other._token = http, "old"
        result = notices.new_notices(other)
        assert len(result["notices"]) == 3
        assert "First account notice" in [n["title"] for n in result["notices"]]


def test_failed_course_source_recovers_after_partial_mark(site, monkeypatch, capsys):
    original = conftest.moodle
    broken = True

    def moodle(fn, p):
        if broken and fn == "mod_label_get_labels_by_courses":
            return {"exception": "x", "message": "labels offline"}
        return original(fn, p)

    monkeypatch.setattr(conftest, "moodle", moodle)
    cli.main(["mark-notices-seen"])
    io = capsys.readouterr()
    result = json.loads(io.out)
    assert not result["ok"] and result["sources"]["label"]["status"] == "error"
    assert result["sources"]["mail"]["status"] == "unconfigured" and "label:" in io.err
    broken = False
    assert [n["source"] for n in tools.new_notices()["notices"]] == ["label"]
    assert tools.mark_notices_seen()["ok"]


def test_failed_identity_keeps_mail_available(site, monkeypatch):
    from portal_mcp.client import ISpaceError
    from portal_mcp.mail import tools as mail
    from types import SimpleNamespace

    def fail():
        raise ISpaceError("iSpace offline")

    monkeypatch.setattr(tools.client(), "userid", fail)
    mailbox = SimpleNamespace(user="a@example.test", host="https://mail.example.test")
    mail.set_client(mailbox)
    monkeypatch.setattr(mail, "inbox_for_notices", lambda c: [
        {"key": "mail:2:42", "source": "mail", "title": "Mailbox online", "ts": conftest.NOW}])
    result = tools.new_notices()
    assert result["sources"]["ispace"]["status"] == "error"
    assert [n["title"] for n in result["notices"]] == ["Mailbox online"]
    assert not tools.mark_notices_seen()["ok"]


def test_partial_email_configuration_and_locked_keychain(site, monkeypatch, capsys):
    import keyring

    monkeypatch.setenv("EXMAIL_USER", "student@example.test")
    cli.main(["new-notices", "--no-mark-seen"])
    io = capsys.readouterr()
    result = json.loads(io.out)
    assert result["sources"]["mail"]["status"] == "error" and len(result["notices"]) == 3
    assert result["mail_error"] in io.err
    assert not tools.mark_notices_seen()["ok"]
    monkeypatch.delenv("EXMAIL_USER")

    def locked(*args):
        raise keyring.errors.KeyringLocked("private details")

    monkeypatch.setattr(keyring, "get_password", locked)
    result = tools.new_notices()
    assert "KeyringLocked" in result["mail_error"] and "private details" not in result["mail_error"]


def test_partial_page_retry_uses_last_complete_server_timestamp(site, monkeypatch):
    now = conftest.NOW
    original = conftest.moodle
    rows, fail = [], False

    def moodle(fn, p):
        if fn != "core_message_get_messages" or p["type"] != "notifications":
            return original(fn, p)
        start, limit = int(p.get("limitfrom", 0)), int(p.get("limitnum", 0))
        if fail and start == 50:
            return {"exception": "x", "message": "page offline"}
        return {"messages": rows[start:start + limit] if limit else rows[start:]}

    def poll(when, mark=True):
        result = notices.new_notices(tools.client(), mark_seen=mark, now=when)
        return {n["key"] for n in result["notices"] if n["source"] == "notification"}, result["sources"]["notification"]

    monkeypatch.setattr(conftest, "moodle", moodle)
    # The workstation is ahead of Moodle. Both clocks move forward between scans.
    rows.append({"id": 1, "timecreated": now - 100})
    assert poll(now)[0] == {"notification:1"}
    rows[:0] = [{"id": i, "timecreated": now - 60} for i in range(2, 123)]
    fail = True
    first, status = poll(now + 80)
    assert len(first) == 50 and status["status"] == "partial"
    fail = False
    missing, status = poll(now + 100, mark=False)
    assert status["status"] == "ok" and len(missing) == 71 and not first.intersection(missing)
    assert poll(now + 110)[0] == missing
    rows.insert(0, {"id": 123, "timecreated": now - 60})
    assert poll(now + 150)[0] == {"notification:123"}
    assert poll(now + 200)[0] == set()


def test_first_partial_scan_keeps_its_initial_window_across_restart(site, monkeypatch):
    original = conftest.moodle
    now = conftest.NOW
    entries = [{"id": i, "timecreated": now - 6 * DAY} for i in range(51)]
    fail = True

    def moodle(fn, p):
        if fn != "core_message_get_messages" or p["type"] != "notifications":
            return original(fn, p)
        start = int(p["limitfrom"])
        if fail and start == 50:
            return {"exception": "x", "message": "page offline"}
        return {"messages": entries[start:start + int(p["limitnum"])]}

    monkeypatch.setattr(conftest, "moodle", moodle)
    first = notices.new_notices(tools.client(), now=now)
    assert first["sources"]["notification"]["status"] == "partial"
    assert len([n for n in first["notices"] if n["source"] == "notification"]) == 50
    fail = False
    c = ISpace()
    try:
        retry = notices.new_notices(c, now=now + 3 * DAY)
        assert retry["sources"]["notification"] == {"status": "ok", "first_run": True}
        assert [n["key"] for n in retry["notices"] if n["source"] == "notification"] == ["notification:50"]
    finally:
        c.http.close()


def test_unreadable_mail_sync_response_preserves_ispace_notices(site, tmp_path):
    from portal_mcp.mail import tools as mail
    from portal_mcp.mail.eas import Eas

    mailbox = Eas("student@example.test", "fixture", site, directory=tmp_path / "mail",
                  transport=httpx.MockTransport(lambda request: httpx.Response(200, content=b"\x03")))
    mail.set_client(mailbox)
    result = tools.new_notices()
    assert len(result["notices"]) == 3
    assert result["sources"]["mail"]["status"] == "error"
    assert "ActiveSync" in result["mail_error"]
