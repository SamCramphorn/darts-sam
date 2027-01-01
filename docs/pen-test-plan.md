# Darts S.A.M penetration test plan

**Thursday 31 December 2026 · Proposed window 09:00–16:30 UTC · Status planned**

The first question is whether a player can trust Darts S.A.M with their scores, account and camera data when other people use the same site or device. Give priority to account separation, admin access, the home computer link and private reports. Check that the desktop updater requires a valid project signature.

This is a one-day, source-assisted assessment using the project's existing regression tests and normal user journeys in a disposable local lab. The plan assumes one tester and an owner reachable throughout. It does not authorize testing the public site. No cases have been run as part of preparing this plan.

[Results worksheet](pen-test-results.csv) · [Security policy](../SECURITY.md) · [Hosting](hosting.md) · [Desktop updates](releasing.md#signed-updates)

## Before the first test

Record the following in private run notes alongside the completed worksheet. Keep contact details and results out of the tracked templates.

| Confirm before starting | Run record |
|---|---|
| Owner approval reference, tester, incident contact and private channel | _____ |
| Agreed UTC window and person who may authorize resumption | _____ |
| Disposable machine, permitted local addresses, build revision and local changes | _____ |
| OS, browser, Python, Node, feature settings and any differences from the intended release | _____ |
| Evidence location, permitted readers and deletion date | _____ |

- Use a clean disposable checkout with Python 3.11+, Node 22 and dependencies installed per [Contributing](../CONTRIBUTING.md). Allow loopback connections only. Keep real configuration, player databases, reports, keys and camera devices out of the lab. Have a clean snapshot to discard or restore.
- The only manual targets are the local hosted app and home helper below. The test suites may create short-lived loopback servers. Exclude public addresses, real LAN devices, cloud services, identity and mail providers, live media services, app stores, CI and signing infrastructure.
- Use ordinary interactive traffic, one scenario at a time. No scanning, credential attacks, stress testing, destructive actions on shared data, external deliveries or real media. Use existing local fixtures for refusals, limits, media and update failures. Delete only a designated disposable test account.
- **Do not start** if approval, isolation, a clean reset or the incident contact is missing. **Stop immediately** for unexpected real data, outbound delivery, access across a private boundary, repeated server errors, low disk space or loss of scope. Stop the clients and lab processes, record the time and case ID, notify the owner privately and preserve only minimal redacted evidence. Resume only after the owner clears the cause and the lab is clean.

## Schedule

| UTC | Work | Output |
|---|---|---|
| 09:00–09:30 | Confirm scope, prepare the lab, check health and start the baseline | Build and roles recorded |
| 09:30–11:00 | PT-01 to PT-04 | Sign-in, account separation, admin and browser boundaries |
| 11:00–12:15 | PT-05 to PT-07 | Home access, pairing, live scoring and disconnect |
| 12:15–12:45 | Break | Pause manual work |
| 12:45–14:00 | PT-08 to PT-10 | Reports, exports and desktop updates |
| 14:00–15:15 | PT-11 to PT-14 | Online play, moderation, consent and web configuration |
| 15:15–15:45 | PT-15, then PT-16 last | Recovery and account removal |
| 15:45–16:30 | Review evidence, retest completed fixes if available, clean up and brief owner | Decision, gaps, owners and dates |

P0 cases are required for a release recommendation. P1 cases come next. If time runs short, defer P1 and keep the closing review. PT-16 removes a fixture, so run it after the other player checks.

## Prepare the lab

Use Bash from the disposable checkout root. The commands below are for the test day. The starting revision reviewed for this plan was `cb98231`. Record the actual revision under test. Use a new directory for every run.

```bash
git rev-parse HEAD
git status --short
.venv/bin/python --version
node --version
mkdir -p .run
umask 077
lab=$(mktemp -d "$PWD/.run/pt-20261231-XXXXXX") || exit 1
printf 'Run directory: %s\n' "$lab"
cp docs/pen-test-results.csv "$lab/results.csv"
mkdir "$lab/tmp" "$lab/downloads"
export TMPDIR="$lab/tmp" DARTSSAM_HOME="$lab/test-home"
```

### Baseline

Run these groups in the first terminal. Record each module's outcome against the cases below. A named Python selection omits Node, so run the browser code tests separately.

**PT-15 prerequisite.** The planning machine lacked the `sqlite3` command on 30 December. Include the SQLite CLI in the disposable lab before isolating it. If any tool below is missing, mark PT-15 Blocked and continue the other cases. The [backup test](../tests/test_backup.py) can skip with a successful exit code and the [runner](../tests/__main__.py) hides that message.

```bash
for tool in sh tar curl sqlite3; do
  command -v "$tool" || printf 'PT-15 blocked. Missing %s\n' "$tool"
done
.venv/bin/python -m tests health auth host hoststore features data_api guard
.venv/bin/python -m tests link relay relay_replay boardowner accountsync_link live_sync linked_video
.venv/bin/python -m tests reportsync limits photos dataexport release
.venv/bin/python -m tests online onlinesafety playerreports online_tournaments online_leagues
.venv/bin/python -m tests share subscriptions backup
node --test tests/account.test.mjs tests/consent.test.mjs tests/onlinesafety.test.mjs tests/sw.test.mjs
```

These groups supply regression evidence. Check the manual outcomes separately. If a group fails, distinguish a setup error from a failed assertion before classifying the result. Keep raw console output private.

### Hosted site and helper

Run the hosted app in the first terminal, keeping the same `lab` variable. Use the explicit feature setting so that online play and export are available. The `features` suite covers the disabled state. The [practice launcher](../tools/try_local.py) exposes a LAN listener and makes both seeded users admins, so use this isolated setup instead.

```bash
cat > "$lab/site.json" <<EOF_SETTINGS
{
  "dev": true,
  "google_client_id": "practice.apps.googleusercontent.com",
  "site": "http://127.0.0.1:8620",
  "downloads": "$lab/downloads",
  "admins": ["admin@example.com"],
  "features": "all"
}
EOF_SETTINGS
.venv/bin/python -m server.host --port 8620 --data "$lab/site" --settings "$lab/site.json"
```

In a second terminal at the checkout root, enter the run directory printed above. This helper uses a separate database and no physical cameras.

```bash
read -r -p 'Absolute run directory: ' lab
test -f "$lab/site.json" && test -d "$lab/tmp" || exit 1
TMPDIR="$lab/tmp" DARTSSAM_HOME="$lab/home" .venv/bin/python -m server.app \
  --no-cameras --bind 127.0.0.1 --port 8612 --host http://127.0.0.1:8620
```

Confirm the hosted [health check](http://127.0.0.1:8620/api/health) returns HTTP 200 and only `{"ok":true}`. Open the [hosted app](http://127.0.0.1:8620/) and [home helper](http://127.0.0.1:8612/) in separate disposable browser profiles. Keep the helper profile separate throughout. Use email sign-in with codes displayed only in the host terminal. Never save the codes or links.

| Profile | Fixture | Expected access |
|---|---|---|
| G | Signed out | Public content and any guest experience, no private hosted records |
| A | `alpha@example.com` | Regular player with private player label `A-ONLY` and a saved 301 game |
| B | `bravo@example.com` | Regular player with private player label `B-ONLY` and a saved 501 game |
| M | `admin@example.com` | Admin views and moderation of synthetic records |
| H | Home helper with local player `HOME-ONLY` | Local play, then sync only with A once linked |

Use distinct browser profiles for G, A, B and M. Keep the private labels on extra local players, away from public display names and shared matches. Confirm both regular users can see their own saved games after refresh before drawing conclusions from absent data. Use A as the disposable account for PT-16.

## Case checklist

The last column names existing Python modules without the `test_` prefix, or Node files. For each case record the allowed outcome and the protection observed. A hidden button alone cannot establish server enforcement.

| ID | Priority | Check | Expected result | Evidence source |
|---|---|---|---|---|
| PT-01 | P0 | Sign in as A, open a second tab, then sign out and refresh both. Review email code and session tests. | A gets a working session. Both tabs lose private access after sign-out. The test suite confirms one-use codes and closed session handling. | `auth`, `host`, `hoststore` |
| PT-02 | P0 | Compare A and B histories and stats. Use the profile signed out in PT-01 to sign in as B. Reopen Stats, including the offline view if available. Sign B out of that profile and restore A. | Each player sees their own game. B sees no A-only history or cached stats. Record offline coverage separately. | `host`, `data_api`, `account.test.mjs` |
| PT-03 | P0 | Compare G, A and M account menus and review the existing admin and feature access assertions. | M can view synthetic admin reports. G and A receive no admin data. Disabled features are refused for ordinary players. Admin-created invitations have a documented exception. | `host`, `features` |
| PT-04 | P0 | Review hosted browser-origin checks and sign-out with an active live connection. | Normal app activity succeeds. Disallowed cross-site changes and live connections are refused. A signed-out connection stops receiving private data. | `host` |
| PT-05 | P0 | Save a local game in H before pairing. Review the home server’s browser guard tests. | Local play works without sign-in by design. Unapproved hostnames, cross-origin changes and foreign browser WebSockets are refused. | `guard`, [home policy](../server/guard.py) |
| PT-06 | P0 | Enter H’s pairing code in A’s Cameras screen. Save the player mapping in H and compare A and B histories. Disconnect H, save a new local game and refresh A. | The approved sync reaches A alone. Earlier copies remain on both sides by design. The new game stays local. The former pairing loses access. | `host`, `link`, `accountsync_link`, `live_sync` |
| PT-07 | P0 | Review simulated board claims, handover and linked replay tests. | While a board is claimed, only the owning tab gets throws. Handover changes the recipient. Replay stays with the paired account. | `boardowner`, `relay`, `relay_replay`, `linked_video` |
| PT-08 | P0 | Review synthetic achievement photos, phone and helper reports, size limits and admin downloads. | Valid fixtures are accepted for the intended account. Invalid or oversized submissions are refused. Private pictures and report downloads remain restricted to the intended roles. | `photos`, `reportsync`, `limits`, `host` |
| PT-09 | P0 | Download A's data through Settings and examine the contents locally. | A's private 301 game is present. No B-only game, sign-in secrets, pairing codes or report camera frames appear. Shared match names and A's achievement photos may appear. | `dataexport`, [export format](../server/dataexport.py) |
| PT-10 | P0 | Review the updater's local signed test fixtures and failure states. | A valid project-signed update is recognized. Unsigned or mismatched downloads never become ready to install. No release key or real installation is needed. | `release` |
| PT-11 | P1 | A and B accept the online rules, then A invites B to a room. Play a turn, reconnect and compare scores. Review tournament and league permissions. | Both players see the same score once. Only permitted participants control a turn or competition. G receives no private room activity. | `online`, `online_tournaments`, `online_leagues` |
| PT-12 | P1 | Review rules acceptance, player reporting, blocking and suspension with simulated participants. | Rules apply when enabled. Reports reach moderation. Blocking stops chat and media between the pair. Suspension removes online play access. | `onlinesafety`, `playerreports`, `onlinesafety.test.mjs` |
| PT-13 | P1 | Review desktop sharing before consent, after opt-in and after withdrawal, plus email choices using the test outbox. | No optional sharing before consent. Shared game records omit player names. Withdrawal stops new sharing. Email preferences require the intended confirmation. | `share`, `subscriptions`, `consent.test.mjs` |
| PT-14 | P1 | Review response policy tests, browser cache handling and the intended deployment settings with the owner. Distinguish enforced and report-only browser policies. | Session cookie is HttpOnly and SameSite=Lax, with Secure required outside development. Record Content Security Policy (CSP) mode, framing restrictions, cache behavior and the Cast exception. | `host`, `sw.test.mjs`, [headers](../server/headers.py), [Caddyfile](../Caddyfile) |
| PT-15 | P1 | Review the synthetic backup and health tests, including the restore check. | Restored test databases and achievement photos match the fixtures. Report images are excluded. Unhealthy storage produces an unhealthy status. | `backup`, `health` |
| PT-16 | P0 | Last, delete disposable A through Settings. Refresh A's tabs and B's history. Review account removal tests. | A's former session has no access. Hosted account files are removed and links invalidated. B retains the 501 game. Do not use a fresh sign-in as proof of deletion since it can create a new account. | `host`, `hoststore`, `online` |

**Coverage limits.** Local HTTP development mode cannot establish production HTTPS, proxy, Secure cookie or live provider behavior. The all-features lab does not establish which features are deployed. The Android app uses the [hosted site](android.md). Package and store verification, physical camera capture, real voice/video delivery and installed desktop platform behavior remain untested. Record any differences from the release configuration and assign follow-up separately.

## Results and closeout

1. Fill in `results.csv` as you go. Use **Pass**, **Fail**, **Blocked** or **Not run**. A pass needs evidence for the expected outcome. Record the passing health check with PT-15. Mark a partially covered case Blocked and name the gap. Record how it was checked, such as fixture, browser or configuration review.
2. For each failure record a private finding ID, UTC time, build, affected roles, expected and observed behavior, minimal synthetic reproduction, impact, severity, proposed fix, owner, due date and retest outcome. Keep redacted counts or labels only. Exclude credentials, raw traffic, account IDs, exports and images. Follow [SECURITY.md](../SECURITY.md) for private reporting.
3. Prioritize by actual impact. **Critical** includes account takeover or an untrusted update accepted for installation. **High** includes private data crossing accounts or unauthorized moderation. **Medium** covers bounded integrity or privacy impact. **Low** covers hardening with no observed exposure. Case priority determines order, not severity.
4. End sessions, disconnect H, stop both processes with Ctrl+C and verify both local services have stopped. Clear disposable profiles and downloaded files. Move the sanitized worksheet and findings to the agreed private location, then discard the lab snapshot. Record cleanup and the evidence deletion date.
5. Brief the owner with totals by status, open findings by severity, untested areas and the decision. **Recommend holding release** for any unresolved Critical or High issue or any P0 case without a pass. Record owners and dates for all remaining items. Retest the affected case and adjacent permissions on a clean fixed build, then run the full project gate `.venv/bin/python -m tests` in the isolated checkout. Record the new revision and evidence before closing.

The engagement structure follows [NIST SP 800-115](https://csrc.nist.gov/pubs/sp/800/115/final) for planning, assessment and mitigation. The pass criteria above come from this application's documented behavior and tests.
