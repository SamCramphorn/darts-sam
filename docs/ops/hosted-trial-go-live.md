# Hosted site: the server, where things are, how Sam runs server steps

**Live since 2026-11-16:** `https://dartssam.co.uk` serves the hosted site (`python -m server.host`) from Google Cloud VM `dartssam` (`e2-micro`, `us-east1-c`, Ubuntu 26.04 LTS, 30 GB standard disk) in project `dartssamgame` (Sam's personal Google account). Static IP `34.73.148.36` (`dartssam-ip`). DNS is at Cloudflare, A records for `@` and `www`, DNS only. Code at `/opt/dartssam` (cloned with a read-only GitHub deploy key in `/etc/dartssam/ssh`), settings `/etc/dartssam/host.json`, data `/var/lib/dartssam`, service `dartssam-host`, Caddy in front. `docs/hosting.md` steps 1–4 are corrected to what was actually run.

**How to apply:** Sam runs every server, DNS and cloud-console step himself from my instructions (his organisation's Claude Code policy forbids me deploying or changing infrastructure/DNS); I can check the public site with `curl`/`dig`. He works from the Google Cloud browser SSH window: tell him to run `sudo -i` first, because that window's key expires after a few minutes and `sudo` then refuses (seen 2026-11-16; cause is my inference). He is not a Linux admin: give exact commands and the expected output, one short block at a time.

**Still open on 2026-11-16:**
1. Sign-in on the live site not yet confirmed (needs `https://dartssam.co.uk` in the Google client's authorised JavaScript origins, and the OAuth audience published or test users listed); `/admin` not yet checked.
2. Nightly backup cron (hosting.md step 5) not set up; no off-server copy. (2026-12-02: `tools/backup.sh` has no `SAM:` line any more; the off-server copy is the `/etc/dartssam/after-backup` hook. Check both with "Server safety check" blocks 1-2 below.)
3. ~£5 billing budget alert: unknown whether set.
4. `docs/hosting.md` edits uncommitted unless he has asked for a commit since.
5. Privacy page contact line (`web/privacy.html` says `[Sam to fill in]`); checks on a real Pi, Android tablet and iPhone; Pi installer (not designed); phone-camera scoring (not started).

6. Sign-in became compulsory on the hosted site on 2026-11-16 (welcome page, Google and Apple buttons; code written, not yet committed or put on the server when this was noted). The Apple button only appears once `"apple_client_id"` (an Apple Services ID) is in `/etc/dartssam/host.json`; Sam has to create it in his Apple Developer account (steps in `docs/hosting.md`, "Sign in with Apple"). Apple sign-in has never been tried against real Apple. The welcome page has no photos yet. Sam decided on 2026-11-16 not to pay for Apple for the website (Apple stays hidden) and ruled out Facebook; "Continue with email" (code plus link, sent through Resend) was written the same day and only appears once `"email": {"resend_key", "from"}` and `"site"` are in `host.json` — Sam has to make the Resend account, add its DNS records in Cloudflare and paste the key on the server himself (steps in `docs/hosting.md`, "Signing in by email"). Never sent through real Resend when this was noted.

For local testing use `python -m server.host` plus `python -m server.app --port 8765 --host http://localhost:8000`. His local `config.json` may hold a stale `"link"` token from an old local test site; Disconnect on the helper's page clears it.

Related: [[app-store-release-plan]].

**2026-11-16, later:** the built Mac app (downloaded from the site onto another Mac) paired with the live site and scored, after a fix so built apps carry their own certificate list (`certifi`). Mac and Windows apps are built by GitHub Actions and fetched onto the server by `tools/fetch_apps.py` (correction 2026-11-18: the every-ten-minutes cron `/etc/cron.d/dartssam-apps` had never been made; Sam was given the command to add it during the 1.2 release, not yet confirmed working; fetch_apps prints nothing when nothing is new, so check cron with `journalctl -t dartssam-apps` (the cron line pipes to `logger -t dartssam-apps`) or `journalctl -u cron | grep fetch_apps`; the download page reads `/api/downloads` live from the folder, so no site deploy is needed for new download links); to hurry it Sam runs `runuser -u dartssam -- python3 /opt/dartssam/tools/fetch_apps.py` on the server. The Windows app has not been confirmed on a real Windows PC as far as I know.

**2026-11-17: home page and app split.** `https://dartssam.co.uk` is now only the home (welcome) page; the app, sign-in and `/admin` are at `https://app.dartssam.co.uk` (commit `3d445ce`). Same VM and service answer both names; `/etc/dartssam/host.json` has `"site"` = the app address and `"home"` = the home address (old file kept as `host.json.bak`). Cloudflare has an `app` A record (DNS only); the Google client has the app address in its authorised origins. New desktop builds point at the app address (`server/link.py`). When noted, Sam had not yet confirmed a real sign-in at the app address; item 1 above ("needs `https://dartssam.co.uk` in the origins") now means the app address.

**2026-11-17: visitor counting.** Cloudflare Web Analytics is live on both addresses (`"analytics_token"` in `/etc/dartssam/host.json`, commit `a7de3d6`; the counter is added to pages by the host only). Visits before 17 Nov can only come from `journalctl -u dartssam-host` (uvicorn's request log; Caddy keeps no access log). In Cloudflare's Manage site page, plain "Enable" (automatic setup) does not work because DNS is "DNS only": it has to be "Enable with JS Snippet installation".

**2026-11-19: going open source (AGPL-3.0, NOTICE with credit/name terms).** Built-in SAM voice removed, admin stored-XSS fixed (commit `9ceaefd`, live on the server same day, confirmed via version.json). Sam chose to keep admin code public (page stays admin-only). Still to do before the repo goes public: fresh single-commit history (old history has sam.js and Co-Authored-By lines), then repoint the server's clone; medium security findings fixed 2026-11-19 (server/limits.py, server/guard.py, signed updates via tools/sign_release.py) — Sam to commit, generate the signing key himself (new-key → GitHub secret RELEASE_SIGNING_KEY, commit release-key.pub), deploy host + re-copy Caddyfile. Until the key exists, new desktop builds offer no updates.

**2026-11-19: names.** Local folder renamed `dartsomni` → `darts-sam` (memory copied to this project path; `.venv` paths fixed in place). Public repo will be `SonicSamShop/darts-sam` (links in NOTICE, README, web/app.js SOURCE, tools/fetch_apps.py REPO, docs/hosting.md). Old private `SonicSamShop/dartsomni` becomes the archive. Server folder/service names (`/opt/dartssam`, `dartssam-host`) unchanged on purpose. Local branch `public` = one orphan commit for the new repo, not yet pushed when noted.

**2026-11-19: public repo live.** `SonicSamShop/darts-sam` is public; `main` = `ab213db` ("Darts S.A.M, first public release"). Local remotes: `origin` = darts-sam, `archive` = old dartsomni (full history). Server `/opt/dartssam` now pulls from `https://github.com/SonicSamShop/darts-sam.git` (public, no deploy key needed) and was reset to `ab213db`; Sam confirmed the live site shows it. Sam made a new fine-grained token (darts-sam only, Actions read-only) in `/etc/dartssam/github-token`; its expiry date is unknown (I warned that the 30-day default would end 19 Dec). The old dartsomni token can be deleted. Not confirmed: whether `RELEASE_SIGNING_KEY` was added to the new repo's secrets (needed for desktop updates), or whether a first Actions build on darts-sam has been fetched.

**2026-11-19: account databases not upgraded.** Account files made before darts tracking lacked `dart_sets`, so saving darts/games and loading stats gave 500s and the phone showed "syncing" forever. Fixed in `6b889d5` (hoststore.account_db runs db.prepare once per file per process); Sam pushed and deployed it himself. On the server, `git pull` as root fails with "dubious ownership": pull as the folder's owner with `runuser -u "$(stat -c %U /opt/dartssam)" -- git -C /opt/dartssam pull`, then `systemctl restart dartssam-host`. Find server errors with `journalctl -u dartssam-host | grep -v "INFO:"`.

**2026-11-23: disaster recovery, part 1 (uncommitted when noted).** `tools/backup.sh` now includes `accounts/<id>/darts.photos/`, re-opens each new archive and runs `PRAGMA integrity_check` on every db (`--check FILE` mode too), and pings a healthchecks.io URL from `/etc/dartssam/backup-ping` only after everything (including after-backup) succeeded. Host has `GET/HEAD /api/health` (503 on disk < `disk_low_mb`, default 2048, or host.db unreadable) for UptimeRobot. Steps in hosting.md "Being told". Sam chose items 3 (backup fix) and 5 (alerts) only; NOT chosen yet: GCP disk snapshots, off-server bucket, restore runbook/drill, and the security fixes (disk-fill limits, Google email_verified for admins, per-address email rate limit, admin revocation, systemd sandboxing/HSTS). Server steps not yet done: deploy, new cron line with logger, UptimeRobot monitor, healthchecks check + backup-ping file. (2026-12-02: `/api/health` answers on the live site, so the deploy happened; the rest is checked by "Server safety check" below.)

## Server safety check

Seven checks, one block each, written 2026-12-02 (T3, R25). Nothing after 2026-11-23 confirmed any of them. Every server block starts in the Google Cloud browser SSH window with `sudo -i`, and runs unchanged on the new server in 1.2. Sam never pastes a token, key or ping address into the chat. When he answers, the result and the date go on the block's `Answer:` line. Background: `docs/hosting.md` "Backups", "Being told", "Desktop apps"; `docs/releasing.md` "Signed updates".

### 1. Nightly backup

```bash
sudo -i
cat /etc/cron.d/dartssam-backup
ls -lt /var/backups/dartssam | head -4
journalctl -t dartssam-backup --since -3d --no-pager | tail -4
```

Expected: the line `15 3 * * * dartssam /opt/dartssam/tools/backup.sh 2>&1 | logger -t dartssam-backup`, a `dartssam-<date>_0315xx.tar.gz` from last night at the top, and journal lines like `...: 12 databases checked, 4 pictures`. "No such file" or an empty journal means no nightly backup. Fix (writes the line, then runs one backup now):

```bash
echo '15 3 * * * dartssam /opt/dartssam/tools/backup.sh 2>&1 | logger -t dartssam-backup' | tee /etc/cron.d/dartssam-backup
runuser -u dartssam -- /opt/dartssam/tools/backup.sh
```

The run prints one line naming the new file and `N databases checked`. No `databases checked` means the server has older code: pull first (`runuser -u "$(stat -c %U /opt/dartssam)" -- git -C /opt/dartssam pull`, then `systemctl restart dartssam-host`).

Answer:

### 2. Off-server copy of the backup

Without it a lost VM loses every backup. Recommended (Developer decides, phase plan): a Cloud Storage bucket in project `dartssamgame`, sent by `/etc/dartssam/after-backup` with curl and the VM's own Google login. Nothing to install, no password on the server. If Sam picks somewhere else, Claude rewrites this block. Check:

```bash
sudo -i
cat /etc/dartssam/after-backup
curl -s -H 'Metadata-Flavor: Google' http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/scopes
```

Expected: a script with a `BUCKET=` line, and the scopes include `devstorage.read_write` or `cloud-platform`. In the console, **Cloud Storage → Buckets → dartssamgame-backups** lists one file for each night. Fix, three steps:

1. Console: **Cloud Storage → Buckets → Create**. Name `dartssamgame-backups` (if it is taken, pick another and use it below), location **Region us-east1**, class **Standard**, leave the rest as it is, **Create**. Then **Lifecycle → Add a rule → Delete object, Age 30 days**, so old copies go by themselves.
2. Only if the scopes above showed `devstorage.read_only` or no storage scope: **Compute Engine → VM instances → dartssam → Stop** (the site is down about a minute), **Edit → Access scopes → Set access for each API → Storage: Read Write → Save → Start**. The static IP stays.
3. Server:

```bash
sudo -i
cat > /etc/dartssam/after-backup <<'END'
#!/bin/sh
# Sends each night's backup ($1) to Cloud Storage with the VM's own Google login.
set -e
BUCKET=dartssamgame-backups
TOKEN=$(curl -fsS -H 'Metadata-Flavor: Google' http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token | python3 -c 'import json,sys; print(json.load(sys.stdin)["access_token"])')
curl -fsS -X POST -T "$1" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/gzip' "https://storage.googleapis.com/upload/storage/v1/b/$BUCKET/o?uploadType=media&name=$(basename "$1")" >/dev/null
END
chmod 755 /etc/dartssam/after-backup
runuser -u dartssam -- /opt/dartssam/tools/backup.sh
```

Expected: the usual backup line and no error. The bucket now shows that file. A `403` means step 2 is still needed. A `404` means the `BUCKET=` name doesn't match the bucket.

Answer:

### 3. UptimeRobot (site down, disk nearly full)

Check: log in at uptimerobot.com. A monitor for `https://app.dartssam.co.uk/api/health` shows **Up**, checks every 5 minutes and sends alerts to Sam's email. The endpoint answered `{"ok":true}` (200) on 2026-12-02 (checked with curl). Fix: `docs/hosting.md` "Being told", the three UptimeRobot steps (**New monitor**, type **HTTP(s)**, that URL, every 5 minutes, alerts to your email).

Answer:

### 4. healthchecks.io (a night's backup failed or never ran)

```bash
sudo -i
ls -l /etc/dartssam/backup-ping
grep -c backup-ping /opt/dartssam/tools/backup.sh
```

Expected: `-rw------- 1 dartssam dartssam ...` and a number of 1 or more. On healthchecks.io the check `Darts S.A.M backup` (period 1 day, grace 2 hours) is green, last pinged around 03:15. Fix: `docs/hosting.md` "Being told", the healthchecks steps 1-3 (make the check, then `install ... /etc/dartssam/backup-ping`, `nano` to paste the address, run a backup; the check turns green). A `0` from the grep means the server has older code: pull as in block 1.

Answer:

### 5. Desktop apps fetched every ten minutes (fetch_apps cron)

```bash
sudo -i
cat /etc/cron.d/dartssam-apps
journalctl -u cron --since -1h --no-pager | grep -c fetch_apps
ls -lh /opt/dartssam/downloads
```

Expected: the line `*/10 * * * * dartssam python3 /opt/dartssam/tools/fetch_apps.py 2>&1 | logger -t dartssam-apps`, a count of about 6, and the Mac, Windows and Linux files with `releases.json`. Fix:

```bash
echo '*/10 * * * * dartssam python3 /opt/dartssam/tools/fetch_apps.py 2>&1 | logger -t dartssam-apps' | tee /etc/cron.d/dartssam-apps
runuser -u dartssam -- python3 /opt/dartssam/tools/fetch_apps.py; echo exit=$?
```

Expected: `exit=0`, after nothing, or one `fetched version ...` line per app. Errors from later runs: `journalctl -t dartssam-apps -e`.

Answer:

### 6. RELEASE_SIGNING_KEY (desktop updates)

Check on GitHub: **SonicSamShop/darts-sam → Settings → Secrets and variables → Actions**. **Repository secrets** lists `RELEASE_SIGNING_KEY` (the value is hidden). On the server:

```bash
sudo -i
grep -c '"signature"' /opt/dartssam/downloads/releases.json
```

Expected: 1 or more (one for each signed app). A `0` while the secret exists only means no build has run since it was added. If the secret is missing: the apps only accept updates signed by the key whose public half is the committed `release-key.pub`. That private key was shown once, when it was made. Making a new key (`docs/releasing.md` "Signed updates" steps 1-3) means committing a new `release-key.pub`, and apps already installed then never take an update by themselves: their players download again by hand. Tell Claude before making one.

Answer:

### 7. GitHub token for fetch_apps (expiry)

Check on GitHub: your picture → **Settings → Developer settings → Personal access tokens → Fine-grained tokens**. The darts-sam token shows **Expires on <date>**. The 30-day default would end about 2026-12-19. On the server, block 5's `runuser ... fetch_apps.py; echo exit=$?` gives `exit=0`. Fix (renew before it runs out; when it does, the existing downloads stay but nothing new is fetched): **Generate new token**, **Repository access** Only select repositories → `darts-sam`, **Permissions → Repository permissions → Actions**: Read-only, **Expiration** the longest you are happy with. Copy it (`github_pat_...`, shown once). Then:

```bash
sudo -i
install -o dartssam -g dartssam -m 600 /dev/null /etc/dartssam/github-token
nano /etc/dartssam/github-token      # paste the token, Ctrl+O, Enter, Ctrl+X
runuser -u dartssam -- python3 /opt/dartssam/tools/fetch_apps.py; echo exit=$?
```

Expected: `exit=0`. Then delete the old token on GitHub and put the new expiry date on the Answer line.

Answer:
