# Changelog

## 0.2.2 / Cloud Campus 19.0.0

- Synced upstream main through `1e844531c3be720b87efb7a544f6784b3b4f87c9`
  (v0.2.1 / PR #5); retained the custom `chatgpt-cloud` preview entry point.
- Added a separate Sites Worker deployment under `cloud/`. The Python CLI and its
  existing write tools keep their upstream behavior. The cloud campus interface
  exposes the existing 20 tools; campus data access stays read-only.
- Ported Moodle form authentication, sesskey AJAX and permitted HTML fallbacks.
  Mobile REST remains available when authorized. The Worker adds encrypted D1
  session reuse, distributed login leases, single-flight reauthentication,
  cooldowns and one replay of the original failed read.
- Preserved MIS, OA, ActiveSync draft/confirmation/send safeguards, personal
  attendance distinctions and static Apple Calendar-compatible exam ICS export.
  No Google Calendar integration is added.
- Added synthetic session lifecycle, failure, permission, partial-data and
  persistence tests. Tests never need real campus credentials or send real mail.

The live private deployment's acceptance report is deliberately excluded from
this public repository. Native ChatGPT/mobile verification requires testing in
that host; deployment and Work connector checks do not establish it.

## 0.2.1 (upstream)

Moodle web session authentication and MIS evaluation answer support; see upstream
PR #5. Original authorship, commits and MIT license are retained.
