# Running the hosted site

The hosted site is `python -m server.host`: one address where people sign in
with Google, Apple, Facebook or a code sent by email and have their own players, games and stats. It needs no cameras
and no OpenCV (`requirements-host.txt`). Nobody plays there without signing in:
a signed-out visitor gets the welcome page (`renderLanding()` in `web/screens/landing.js`),
and their first sign-in makes the account and a first player with their first
name (someone signing in by email is asked for it). This page takes a new
server from nothing to running.

It is written as it was done for the official site, so the commands name
`dartssam.co.uk`. **For a site of your own, put your own names in their
place**, in the commands, in `host.json` and in the `Caddyfile`. The
[NOTICE](../NOTICE) file says what the licence asks of you: show the credit
"Based on Darts S.A.M by Sam Cramphorn" in the app's settings and your
documentation, and if you have changed the code, say so, call it something
other than Darts S.A.M, and give its users your source (`SOURCE` in
`web/app.js` is the link the app shows). Desktop apps you give out should
point at your site, not the official one (`DEFAULT_HOST` in `server/link.py`),
and `REPO` in `tools/fetch_apps.py` is where your site fetches their builds from.

Steps 1 to 4, and step 5's backup and nightly schedule, were followed on
2026-11-16 to put `dartssam.co.uk` on a Google Cloud `e2-micro` running Ubuntu
26.04 LTS. Restoring a backup and step 6 (updating) have only been run on a
laptop; correct this page the first time you do them on the server.

**Every command on this page is run as root.** Log in to the server and type
`sudo -i` first; the prompt then ends in `#`. On Google Cloud, do this as soon
as the browser's SSH window opens: that window logs you in with a key that
lasts a few minutes, and when it runs out `sudo` starts answering "I'm afraid
I can't do that" although the window stays open. A root shell opened before
then keeps working. If it has already happened, close the window and press
**SSH** again.

## What you need

- **A small Linux server that stays on**, with Ubuntu 26.04 LTS (not
  the "Minimal" image). Any of:
  Google Cloud's always-free `e2-micro`, Oracle Cloud's always-free machine, or
  a paid one at about £4 a month. 1 GB of memory is plenty.
- **A domain name** you can point at it.
- **The Google sign-in client** (Google Cloud console → Google Auth Platform →
  Clients). You need its Client ID.

## 1. Point the domain at the server

At your domain's provider (where you bought `dartssam.co.uk`), in its DNS
settings add three **A records**, all with the server's public IP address: one
for the name itself (often written `@`), one for `www` and one for `app`. (The
home page is at `dartssam.co.uk` and the app at `app.dartssam.co.uk`; the same
server answers both.) On the server's
firewall (the cloud provider's network settings), allow ports **80** and
**443** in.

`dartssam.co.uk`'s DNS is at Cloudflare. Set all three records to **DNS only** (the
grey cloud, not the orange "Proxied" one), so that Caddy can fetch its own
certificate and the helpers' long-lived connections go straight to the server.

Check from any machine before going on; all three must print the server's address:

```bash
dig +short dartssam.co.uk www.dartssam.co.uk app.dartssam.co.uk
```

## 2. Install

```bash
apt update
apt install -y python3-venv git sqlite3 caddy
useradd --system --home /opt/dartssam --shell /usr/sbin/nologin dartssam
mkdir -p /opt/dartssam /etc/dartssam/ssh
chown dartssam: /opt/dartssam /etc/dartssam/ssh
install -d -m 0700 -o dartssam -g dartssam /var/lib/dartssam /var/backups/dartssam
```

```bash
runuser -u dartssam -- git clone https://github.com/SamCramphorn/darts-sam.git /opt/dartssam
runuser -u dartssam -- python3 -m venv /opt/dartssam/.venv
runuser -u dartssam -- /opt/dartssam/.venv/bin/pip install --no-cache-dir -r /opt/dartssam/requirements-host.txt
runuser -u dartssam -- python3 /opt/dartssam/tools/fetch_pyodide.py
runuser -u dartssam -- python3 /opt/dartssam/tools/fetch_pose.py
```

The last two lines fetch what is not kept in git: Python for the browser (about 27 MB),
which phones use to score with their own camera ([People's cameras](#peoples-cameras)),
and the throw analyser's body finder (about 17 MB).

If you run from a private fork instead, give the server a read-only
[deploy key](https://docs.github.com/en/authentication/connecting-to-github-with-ssh/managing-deploy-keys)
and clone over ssh with it.

## 3. Settings

```bash
cp /opt/dartssam/host.example.json /etc/dartssam/host.json
nano /etc/dartssam/host.json
```

- `"google_client_id"`: the Client ID.
- `"apple_client_id"`: the Services ID for "Sign in with Apple" (see below).
  Leave it `""` and the welcome page has no Apple button.
- `"facebook_app_id"`: the App ID of the Meta app for "Continue with Facebook" (see below).
  Leave it `""` and the welcome page has no Facebook button.
- `"site"`: the app's address, `https://app.dartssam.co.uk`. People sign in and
  play here, and the link in a sign-in email leads here.
- `"home"`: the home page's address, `https://dartssam.co.uk`. It always shows
  the welcome page, whoever is looking, and its buttons lead to the app. Leave
  it out (or make it the same as `"site"`) to have one address for both.
- `"email"`: for signing in by email (see below). Leave `"resend_key"` as `""`
  and the welcome page has no email button.
- `"admins"`: the Google email addresses of the people who run the site. The
  address is only compared at sign-in; it is not stored.
- `"online_admin_only"`: `true` lets only the `"admins"` create online rooms and
  look for a random opponent (`matchmaking`, below). It limits that and nothing
  else: anyone signed in can still join a room with its code, and rooms already
  open carry on, rematches included. Leave it
  `false` (or leave it out) and everyone signed in can create one. After
  changing it, restart the site
  (`systemctl restart dartssam-host`).
- `"cast_app_id"`: the 8-character hex Application ID from the Google Cast SDK
  Developer Console for a Custom Web Receiver pointed at `https://app.dartssam.co.uk/cast.html`.
  Leave it `""` and the Cast button stays hidden. After setting it, restart the
  site (`systemctl restart dartssam-host`) and reload the app; the Cast button
  shows in Chrome when a Cast device is on the same network.
- `"ice_servers"`: optional list (up to 8 entries) of STUN/TURN server objects
  (`{"urls": ..., "username"?: ..., "credential"?: ...}`) used by peer-to-peer
  online voice chat and live camera sharing (`web/rtc.js`). Leave it `[]` (or
  omit it) to use the built-in public STUN default with zero server media load.
  Served in `GET /api/me` only to signed-in accounts so TURN credentials are
  never exposed to signed-out callers.
- `"features"`: features with a name of their own (`server/features.py`). These are released, and on
  for everybody. To turn one off, list it with a minus in front (`["-pullOut"]`),
  then restart the site: nobody needs a new version. Before you go back to a version
  older than 2.13, take the minus out again: that version wouldn't start with it.

  | Name | What it is |
  |---|---|
  | `phoneGame` | A game's own layout on a phone: the scores, the whole board and the buttons each in a fixed place, and nothing that scrolls. TV view makes the score much larger, to be read from the oche. Off, a phone has the earlier layout. Not yet for Zombie Siege, World of Sports, online matches, Career or teams, which keep that layout either way |
  | `phoneScoring` | A switch over the board: type the total, tap each dart on a grid, or tap the board |
  | `pullOut` | Camera scoring: pulling one or two darts out ends the visit and shows the rest as misses, in the warm-up too; a dart that drops out by itself, or a visit tapped in by hand, doesn't end. Off, any takeout ends a visit with darts in it, and the warm-up takes no notice |
  | `typedDarts` | Typing a dart on a keyboard in any game (20, T20, D16, 25 or 50, then Enter). The TV view moves from T to Shift+T with it; off, T is the TV view |
  | `easierStart` | The quicker box for adding players (country optional, stays open for the next name), the shorter welcome page, and a guest's own games on Home. Off, those screens are the earlier ones |
  | `newDefaults` | Somebody new starts with the TV view, Simple mode and the voice caller on, saying each dart. On a phone the TV view waits until cameras score, or until it is turned on there. New is a guest who has not played yet, an account made just now, or a server at home where no game has been played or begun; everybody else keeps their settings. While they tap their darts in, the TV view shows the whole board and zooms in only once cameras score (the sports, and drills with one bed to aim at, keep their own framing). View, in a game, gets a Voice caller switch. In Cricket, Simple mode shows everybody's marks in place of how many numbers are closed, for everyone who uses it. Off, everybody starts with the scoreboard cards, all the figures and no caller |
  | `dailyCard` | Home's daily challenge as a card like Play Now, with today's best and how many days in a row it was beaten. The quick tour, the demo and the practice reminder show there for new players only (three days, three finished games, or until closed), and stay under Settings, Help. Off, Home is the earlier one |
  | `tournamentDesk` | A tournament on one device: paste a list of names, "Not here?" for a missing player, each player named once when setting it up, and a larger bracket on an upright tablet. Off, those screens are the earlier ones |
  | `shotClock` | The shot clock in a tournament on one device: a new tournament starts with it off, and when it runs out it says "Time!" and records nothing. Off, a new tournament starts with 30 seconds, and running out scores the rest of the visit as misses |
  | `dataExport` | "Download my data": everything of an account's in one zip (the hosted site only) |

  These are not released yet, and off: the app doesn't show them and the site refuses
  them. To turn some on, list them (`["online", "inviteBell"]`), or write `"all"`; then
  restart the site. Accounts under `"admins"` always have them all, and whoever an
  admin asks into a room, tournament or league can join it.

  | Name | What it is |
  |---|---|
  | `online` | Rooms, friends and the Online screen |
  | `bullOff` | Closest to the bull throws first, in online matches |
  | `inviteBell` | The bell with the invites still to be answered |
  | `onlineTournaments` | Tournaments between accounts |
  | `onlineLeagues` | Leagues between accounts |
  | `invitePreviews` | A shared room link shows the match in messaging apps |
  | `boardSnaps` | Players may choose to send close-ups of their darts to the room |
  | `onlineNotices` | Simple mode and the TV view hide an online match's chat, reactions and call. With this, a notice over the title row says when a message or a reaction comes in, or the other player turns on their microphone or camera, and a Chat button beside View, with the number of messages not read yet, opens all of it. Off, nothing says so. Turn it on together with `newDefaults`, which starts new players in Simple mode and the TV view |
  | `playerReports` | Reporting another player of a room, or something they wrote |
  | `playerBlock` | Blocking another player from the room you are both in; chat, voice and camera between the two stop |
  | `accountSuspend` | Suspending an account from online play, from `/admin/player-reports`. One already made holds with this off, and can be lifted there |
  | `onlineRules` | Everyone, admins too, agrees to `web/terms.html` before online play. Needs `online`, `playerReports`, `playerBlock` and `accountSuspend` on, or the site doesn't start. The page is a draft: only an admin can open it while this is off |
  | `matchmaking` | Find a match: 501 (double out, first to 2 legs) against somebody you don't know, picked by average in online matches, and 1 to 5 stars for each other after it. A badly rated player waits longer. These matches have the ready-made reactions but no chat, voice, camera or close-ups. Needs `online`, `playerReports`, `playerBlock`, `accountSuspend` and `onlineRules` on, or the site doesn't start. Whoever agreed to the rules before it was on is asked again, as they then have a part about it. Before you go back to a version of the site that doesn't have it, take it out of `host.json`: that version wouldn't start |
  | `featureCounts` | Daily counts of how the new features are used, on `/admin` (no account is kept with them). With it, Google Analytics is also told whether a game was an online match (`online`), for people who allowed analytics |
  | `career` | Career Mode |
  | `zombies` | Zombie Siege |
  | `siegeModels` | Zombie Siege's new 3D models |
  | `cameraIds` | Windows and macOS cameras named by the system's own id (the server at home only) |
  | `gameSettingsFirst` | Settings: In game comes first among the tabs and in the phone's list, and is the one Settings opens on |
  | `throwAnalyser` | A video of your throw, looked at on your own device |
  | `tvLogin` | Signing in on a TV by scanning a QR code with a phone: the LG launcher, 1.1.0 or later (the hosted site only) |

  `bullOff` to `onlineNotices` need `online` as well. A server at home has the released
  ones too, but for `dataExport`, and takes these names:
  `career`, `zombies`, `siegeModels`, `cameraIds` and `throwAnalyser`. It takes them, and a
  minus, from `DARTSSAM_FEATURES=career,-pullOut` (or `all`) in its environment, or from
  `"features"` in its `config.json` (where that is: [architecture.md](architecture.md); a list
  that is there already gets the name added). Then restart the server and reload the app.
  The app at the hosted site goes by the site's `host.json`, whichever computer
  its cameras are on. A camera that already has its new name keeps it when
  `cameraIds` is turned off again, and its line-up with it.
- `"strict_csp"`: whether browsers refuse any script, connection or frame the
  site's content policy (`server/headers.py`) doesn't name. While `false` they
  only report it. Before turning it on, open the site with the browser's
  developer tools showing the console, sign in once with each button, allow
  analytics on the welcome page and cast a game. If the console has no
  "Content Security Policy" lines, set it to `true` and restart the site.
- `"dev"`: leave `false`. (`true` is for a laptop: it lets the sign-in cookie
  travel over plain http.)

In the Google Cloud console, open the client and add `https://app.dartssam.co.uk` (the app's address, where the sign-in buttons are) under
**Authorised JavaScript origins**.

### Signing in by email

Someone without a Google account types their email address, is sent a 6-digit
code and a link, and signs in with either. The server may not send mail itself
(cloud providers block it), so the email goes through [Resend](https://resend.com),
which is free for a few thousand emails a month.

1. Make an account at resend.com.
2. **Domains → Add Domain**, `dartssam.co.uk`. It lists a few DNS records (TXT
   and MX). Add each one in Cloudflare (DNS → Records → Add record) exactly as
   shown, with the proxy switched off (grey cloud, "DNS only") where Cloudflare
   offers the choice. Back in Resend press **Verify**; it can take a few minutes
   to turn green.
3. **API Keys → Create API Key**, permission "Sending access". Copy the key
   (it starts `re_`, and is shown once). Treat it like a password: it goes in
   `host.json` on the server and nowhere else.
4. In `/etc/dartssam/host.json` set:

   ```json
   "site": "https://app.dartssam.co.uk",
   "email": {"resend_key": "re_...", "from": "\"Darts S.A.M\" <signin@dartssam.co.uk>"},
   ```

   and restart the site (`systemctl restart dartssam-host`).

The welcome page now has **Continue with email**. Try it with your own address;
if nothing arrives, look in spam, then at Resend's **Emails** page, which shows
each one and what became of it. The address someone types is used to send that
one email and is not stored; the site keeps only a fingerprint of it, to know
them next time.

### Optional emails

Sign-in addresses stay separate. Players can request a subscription verification
code on the welcome screen after registering or in **Settings → Account → Email preferences**.
Choices start off. Resend delivers the separate eight-digit verification code.

The current notice is `email-v1`. Its two choices are “Email me about new Darts S.A.M
features and improvements” and “Email me practice reminders and personal progress
updates”. Keep this wording here for reference and change the notice version in
`server/subscriptions.py` if the purposes change. The account event `email-choice`
records both flags, time, source and notice version. Only current, confirmed
addresses appear in **Admin → People**, masked until an admin opens a row.

Read the current email preference immediately before any optional delivery.
Each message checks the selected topic and includes a sign-in-free unsubscribe link.
Do not queue addresses or send to a saved export. Protect host.db and its backups as
personal data. After a restore, reconcile withdrawals and mailing records before
enabling release emails again.

### Release emails

The new-account welcome screen offers feature and release updates as a separate,
unchecked choice. Existing players can change it in **Settings → Account → Email
preferences**. The job uses the current verified feature-update opt-ins. It
uses the same Resend sender as sign-in and verification emails.

Leave `release_email_from` blank to disable sending. Set it to the first version
you want emailed, such as `2.14`, and install this job on the hosted server after
deploying the code. The job checks that the version has a publication timestamp
and appears in the public feed before sending. It announces the current version
only, so older releases are skipped. It can retry through Resend for up to 23
hours after an attempt. The database records accepted sends by version and
account. The job logs totals without addresses.

```sh
sudo -i
cat > /etc/cron.d/dartssam-release-email <<'EOF'
*/10 * * * * dartssam cd /opt/dartssam && .venv/bin/python -m server.release_email --settings /etc/dartssam/host.json --data /var/lib/dartssam 2>&1 | logger -t dartssam-release-email
EOF
```

### Sign in with Apple

This needs a paid Apple Developer account. At
[developer.apple.com/account](https://developer.apple.com/account) → Certificates,
Identifiers & Profiles → Identifiers:

1. Make an **App ID** (type App), for example `uk.co.dartssam`, and tick **Sign
   in with Apple** in its capabilities.
2. Make a **Services ID**, for example `uk.co.dartssam.web`. Tick **Sign in with
   Apple**, press **Configure**, choose the App ID from step 1 as the primary
   App ID, and add:
   - Domains and subdomains: `app.dartssam.co.uk`
   - Return URLs: `https://app.dartssam.co.uk`
3. Put the Services ID in `host.json` as `"apple_client_id"` and restart the
   site (`systemctl restart dartssam-host`).

No key or secret is needed: the site only checks the token Apple signs. Apple
does not allow `localhost`, so its button cannot be tried on a laptop.

### Continue with Facebook

At [developers.facebook.com](https://developers.facebook.com) (Meta for Developers):

1. Make an app (use case: Authenticate and request data from users with Facebook
   Login), and add the **Facebook Login** product.
2. In Settings → Basic, add `app.dartssam.co.uk` to App Domains, set the Privacy
   Policy URL to `https://dartssam.co.uk/privacy.html` and the User data deletion
   instructions URL to `https://dartssam.co.uk/privacy.html#delete`.
3. In Facebook Login → Settings, add `https://app.dartssam.co.uk/` to Valid OAuth
   Redirect URIs and `app.dartssam.co.uk` to Allowed Domains for the JavaScript
   SDK, and keep Login with the JavaScript SDK on.
4. Switch the app from Development to **Live** (top of the dashboard), or only
   people with a role on the app can sign in.
5. Put the App ID in `host.json` as `"facebook_app_id"` and restart the site.
6. Check it is Live: the dashboard's top bar says **App Mode: Live**, and a
   Facebook account with no role on the app (not an admin, developer or tester)
   can sign in at `https://app.dartssam.co.uk/` and lands on the menu with its
   first name. Still in Development, that account gets "App not active".

No app secret is needed or kept: the site asks Facebook whether the token is for
this app, and takes only the person's Facebook number and first name (never
their email, so Facebook can never make anyone an admin). Facebook does not
allow `localhost` in Live mode, so its button cannot be tried on a laptop.

### Counting visitors

The pages can carry Cloudflare Web Analytics' counter: free, no cookies, and a
dashboard of visits, pages, where people came from and their countries. It only
counts from the day it is switched on.

1. In the Cloudflare dashboard, **Analytics & Logs → Web Analytics → Add a site**.
   Type `dartssam.co.uk` and carry on. Because the DNS records are "DNS only",
   it offers a JavaScript snippet to paste instead of setting itself up.
2. From that snippet copy only the token: the letters and numbers after
   `"token": "` (it looks like `0123456789abcdef0123456789abcdef`).
3. In `/etc/dartssam/host.json` add `"analytics_token": "<the token>",` and
   restart the site (`systemctl restart dartssam-host`).

The site adds the counter to every page it sends, on both addresses; the app's
own files and the desktop app never carries it. Visits show in Cloudflare
under Web Analytics after a few minutes, and can be split by address there.

### Google Analytics

Google Analytics shows more than Cloudflare's counter: which of the app's
screens people use (the app is one page, so Cloudflare sees it as one) and
whether they come back. It sets cookies, so each person is asked first: a bar
at the foot of the page, "Allow" or "No thanks" (`web/consent.js`). Google's
script is only fetched after "Allow". The answer covers both addresses and is
asked again after six months; the privacy page has a button to change it.

1. At [analytics.google.com](https://analytics.google.com), make an account and
   a property (Admin → Create → Property). Time zone United Kingdom.
2. Add a **Web** data stream for `https://dartssam.co.uk`. One stream counts
   both addresses (reports split them by "Hostname").
3. In the stream, under **Enhanced measurement**, open the settings (the cog)
   and switch off **Page changes based on browser history events**. The app
   says which screen is showing itself; left on, Google counts each screen a
   second time under an address it cannot read.
4. Admin → Data collection and modification → **Data retention**: two months
   is what the privacy page says. Leave it there, or change both.
5. Copy the stream's **Measurement ID** (`G-` and ten letters and numbers).
6. Find your own addresses, so your visits are not counted: open
   `https://ifconfig.me` at home (and on any other connection you use, like
   your phone on mobile data, though those change). For an IPv6 address
   (it has colons) take its first four groups and add `::/64`, as home IPv6
   addresses change within that range.
7. In `/etc/dartssam/host.json` add:

   ```json
   "google_analytics_id": "G-XXXXXXXXXX",
   "analytics_skip_ips": ["81.2.69.142", "2a00:23c8:1234:5678::/64"],
   ```

   and restart the site (`systemctl restart dartssam-host`).

Pages sent to an address in `analytics_skip_ips` carry neither Google's
question nor Cloudflare's counter. (Caddy passes the visitor's address on in
`X-Forwarded-For`; the site only believes that header from this machine.) To
check: `curl -s https://dartssam.co.uk/faq.html | grep -c consent.js` from home
prints `0`, and the same on mobile data prints `1`. If your home address
changes, update the list.

In Google Analytics, **Reports → Engagement → Pages and screens** lists the
site's pages (`/faq.html`, `/download.html`) and the app's screens (`/menu`,
`/stats`, `/settings/players`, `/game/501`, `/cameras`); `/` is the welcome
page. Only the kind of screen is sent, never names or scores.

Games are counted too (`gameEvent()` in `web/app.js`): `game_start` when a game
begins and `game_end` when it finishes or is left, each with `game` (501, cricket
and so on), `players`, `computer` (yes/no), `scoring` (cameras, phone or typed)
and, on `game_end`, `outcome` (finished or left). With the feature `featureCounts`
on, each also has `online` (yes/no), and an online match sends its start, and its
end when the room closes. To split reports by them: Admin
→ Custom definitions → **Create custom dimension**, scope **Event**, once each
for `game`, `players`, `computer`, `scoring` and `outcome` (the event parameter
has the same name). They only fill from then on. The events themselves appear
under **Reports → Engagement → Events**.

To check the events arrive: on a phone on mobile data (your home address is in
`analytics_skip_ips`, so nothing is sent from there), open the app, press
"Allow", start a game and leave it. Within a minute **Reports → Realtime** shows
`game_start` and `game_end` under "Event count by Event name"; tap one to see
its parameters.

### Search engines

Nothing to set. With `"home"` and `"site"` at different addresses, search
engines are asked to list the home address only: everything at the app's
address says `X-Robots-Tag: noindex`, each page names its home-address copy
(`<link rel="canonical">`), and `/robots.txt` points to `/sitemap.xml` at the
home address. Every page carries a preview card for links shared in chats and
posts, with the picture `web/shots/share.jpg` (all in `server/seo.py`).
[search.md](search.md) is what to do outside the site to be found:
Search Console, the store listings, links.

### The Android app

The Google Play app opens this site without an address bar only once the site
names the app's signing keys, at `/.well-known/assetlinks.json`. Add
`"android": {"package": "uk.co.dartssam.app", "fingerprints": [...]}` to
`/etc/dartssam/host.json`: [android.md](android.md), step 3, says where the
fingerprints come from. Left out, that address answers 404.

App store reviewers can't be emailed a sign-in code, so `"review": {"email":
"...", "code": "123456"}` lets that one address sign in with that fixed code
(and sends it nothing): [android.md](android.md), "App access", has the rest.

## 4. Start it

```bash
cp /opt/dartssam/dartssam-host.service /etc/systemd/system/
systemctl enable --now dartssam-host
sleep 5; curl -s localhost:8000/api/me; echo     # {"hosted":true, … "account":null}
```

(A small server takes a few seconds to start it. If the last line prints
nothing, run it again; if it still prints nothing, `journalctl -u
dartssam-host -e --no-pager | tail -30` says why.)

Then the front door. Copy the Caddyfile (it names `dartssam.co.uk` and `app.dartssam.co.uk`: for a site of
your own, change them to your names first) and reload:

```bash
cp /opt/dartssam/Caddyfile /etc/caddy/Caddyfile
systemctl reload caddy
```

Caddy fetches the https certificate by itself within a minute. Open
`https://dartssam.co.uk` (the home page), press **Open the app** and sign in at
`https://app.dartssam.co.uk`.

## 5. Backups

Everything the site keeps is in `/var/lib/dartssam`: `host.db` (accounts and
sign-ins), `accounts/<id>/darts.db` (each account's games) and
`reports/<id>/` (the problem reports people sent). The backup is of the
databases and the board pictures kept beside them (`accounts/<id>/darts.photos/`,
taken when a dart earns an achievement). It leaves the reports out: they are
big, and deleted after 60 days.

```bash
runuser -u dartssam -- /opt/dartssam/tools/backup.sh
# /var/backups/dartssam/dartssam-2026-11-23_031500.tar.gz: 12 databases checked, 4 pictures
```

It writes a dated, owner-readable and writable `.tar.gz` to
`/var/backups/dartssam` and keeps the newest 14.
Each new file is unpacked again and every database in it checked, so a backup
that couldn't be restored is found the night it is made; anything wrong and it
stops with a message. Run it every night, its messages going to the system log:

```bash
echo '15 3 * * * dartssam /opt/dartssam/tools/backup.sh 2>&1 | logger -t dartssam-backup' | tee /etc/cron.d/dartssam-backup
```

`journalctl -t dartssam-backup` shows what each night's run said.

### Protecting databases and backups on an existing host

The service uses `UMask=0077` for new database files. To apply the same mask
to an installed service unit and tighten permissions on files already there,
run on the hosted server:

```bash
sudo -i
install -d -m 0755 /etc/systemd/system/dartssam-host.service.d
printf '[Service]\nUMask=0077\n' > /etc/systemd/system/dartssam-host.service.d/20-private-data.conf
chmod 0700 /var/lib/dartssam /var/backups/dartssam
find /var/lib/dartssam -maxdepth 1 -type f -name 'host.db*' -exec chmod 0600 {} +
find /var/backups/dartssam -maxdepth 1 -type f -name 'dartssam-*.tar.gz*' -exec chmod 0600 {} +
systemctl daemon-reload
systemctl restart dartssam-host
systemctl show dartssam-host -p ActiveState -p UMask
stat -c '%a %U %n' /var/lib/dartssam /var/backups/dartssam /var/lib/dartssam/host.db
```

Expect `ActiveState=active`, `UMask=0077`, and modes `700` for the two
directories and `600` for the database, owned by `dartssam`. Deploy the updated
`tools/backup.sh` so future archives also get mode `600`.

### Off-server copies

After making the archive, the script runs `/etc/dartssam/after-backup` if
it exists and is executable. Check whether that hook sends copies off the VM.
For each destination, verify encryption in transit and at rest, the identities
allowed to read the backups, and the retention policy. For a Google Cloud
Storage bucket, check **Protection** for encryption and **Permissions** for
public access prevention and the bucket's IAM grants. Check who can read any
separate copies made from the bucket as well. The archive itself is compressed.
Use encryption before upload if the archive needs to stay encrypted outside
that destination, and keep the recovery key separately.

### Restoring

Check the file first (any backup, including one fetched back from elsewhere):

```bash
/opt/dartssam/tools/backup.sh --check /var/backups/dartssam/dartssam-DATE.tar.gz
```

```bash
systemctl stop dartssam-host
mv /var/lib/dartssam /var/lib/dartssam.old
tar -xzf /var/backups/dartssam/dartssam-DATE.tar.gz -C /var/lib
chown -R dartssam: /var/lib/dartssam
chmod 0700 /var/lib/dartssam
chmod 0600 /var/lib/dartssam/host.db
systemctl start dartssam-host
```

(The archive holds one folder called `dartssam`, so unpacking it in `/var/lib`
puts it back where it was.)

### Being told

Two free services email you when something is wrong, so you don't have to look.

**The site is down, or its disk nearly full.** `https://app.dartssam.co.uk/api/health`
answers `{"ok":true}` while all is well, and fails (503) when the disk has less
than 2 GB free or the accounts' database won't open. A full disk stops games
being saved and backups being made. (`"disk_low_mb"` in `host.json` moves the
line; it is 2048 if left out.) Have a checker look at it every few minutes:

1. Make a free account at [uptimerobot.com](https://uptimerobot.com).
2. **New monitor**: type **HTTP(s)**, URL `https://app.dartssam.co.uk/api/health`,
   every 5 minutes, alerts to your email.
3. It shows **Up** within a few minutes. It emails when the site stops
   answering, or answers 503, and again when it is back.

If it emails about the disk, `df -h /var/lib/dartssam` and
`du -sh /var/lib/dartssam/* /var/backups/dartssam` show what has filled it.

**A night's backup failed, or never ran.** The backup script tells
[healthchecks.io](https://healthchecks.io) each time it finishes with nothing wrong
(after `after-backup`, if there is one, has sent the file away too). Healthchecks
emails when a day goes by without hearing from it.

1. Make a free account at healthchecks.io. Add a check called `Darts S.A.M backup`:
   **Period** 1 day, **Grace time** 2 hours.
2. Copy its ping address (`https://hc-ping.com/` and a long code). It is like a
   password: whoever has it could say a backup went well.
3. On the server, put it in a file only the site's user can read, and run a backup:

   ```bash
   install -o dartssam -g dartssam -m 600 /dev/null /etc/dartssam/backup-ping
   nano /etc/dartssam/backup-ping      # paste the address, Ctrl+O, Enter, Ctrl+X
   runuser -u dartssam -- /opt/dartssam/tools/backup.sh
   ```

   The check on healthchecks.io turns green. If it emails later, `journalctl -t
   dartssam-backup` says what the last run said.

## 6. Updating

```bash
cd /opt/dartssam && runuser -u dartssam -- git pull
runuser -u dartssam -- .venv/bin/pip install --no-cache-dir -r requirements-host.txt
runuser -u dartssam -- python3 tools/fetch_pyodide.py
runuser -u dartssam -- python3 tools/fetch_pose.py
systemctl restart dartssam-host
```

Both only download anything when their pinned version has changed. `fetch_pose.py`
(about 17 MB) is for the throw analyser, which is off unless `throwAnalyser` is on.

GitHub's history was rewritten on 2026-12-15 (`docs/releasing.md`). If
`git pull` ever reports unrelated or diverging histories after such a rewrite,
do not merge: move the clone with
`runuser -u dartssam -- git fetch origin` then
`runuser -u dartssam -- git reset --hard origin/main`, then restart as above.
Config and data are untracked and are left alone.

If the update changed the `Caddyfile`, copy it over again and reload Caddy:

```bash
cp /opt/dartssam/Caddyfile /etc/caddy/Caddyfile && caddy validate --config /etc/caddy/Caddyfile && systemctl reload caddy
```

Open apps notice the new files and reload themselves when no game is being played.

To check which code is running: `curl -s https://app.dartssam.co.uk/version.json`
gives `"release"` (release.json's version), `"build"` (the number of commits)
and `"commit"`; the admin pages show the same at the top right, and
`journalctl -u dartssam-host | grep "Darts S.A.M site"` shows it for each
restart. It is worked out when the site starts, so it only changes after the
restart above.

## The trial's admin pages

`https://app.dartssam.co.uk/admin`, for the Google addresses under `"admins"` in
`/etc/dartssam/host.json` (restart the service after changing it, then sign
out and in again: the address is checked at sign-in). To anyone else the pages
do not exist. Admins also get a link at the bottom of **Settings → Account**.

- **People:** each account's set-up, how far along the trial's path it is,
  games, and how accurate the cameras were: camera darts kept, corrected by
  hand, and missed. Above them, **Games played**: games finished and darts
  thrown today (UTC), in the last 7 days and ever, by the signed in and by guests.
- **Reports:** problem reports sent up by people's helpers, with the cameras'
  pictures and what the person said should have happened. "Download
  everything" gives a zip to unpack into `data/reports/` on your own machine
  and run `python -m server.replay` on. Reports are deleted after 60 days.
- **Feedback:** what people wrote in Settings → Account.

Problem reports are big (20 to 50 MB each, mostly pictures). Each account may
keep 1 GB; watch the server's disk with `df -h /var/lib/dartssam`.

## People's cameras

**A phone's own camera (Beta).** A phone can score with its own camera, all
inside its browser: the site sends it Python for the browser from
`web/vision/pyodide/` (put there by `tools/fetch_pyodide.py`) and the vision code
from `server/` at `/vision/py/`. The site does no vision work and gets no pictures,
except a problem report the player chooses to send (`POST /api/phone/reports/<id>`,
signed in, packed and limited like a paired computer's). Without the fetched
files the app simply doesn't offer it.

**Cameras at home.** The site itself has no cameras. Someone with cameras runs the ordinary server
at home (it knows the site's address), pairs it once with a code
([setup.md](setup.md#using-your-cameras-with-the-hosted-site)), and it then stays
connected to the site. Nothing needs opening on their router: the connection
goes out from their home. The site keeps these connections in memory, so after
a restart every helper reconnects by itself within half a minute.

A paired computer whose owner has saved the linking sheet also syncs every
player's games, darts, flags, career progress and the boards, at `POST /api/helper/sync` (`DELETE` on the same
address is the computer disconnecting itself). Only the pairing's token opens it,
not a sign-in cookie, and a request may be at most 4 MB. An account with no room
left is answered 507, and the computer keeps what it has and tries again.

## The apps to download

`https://dartssam.co.uk/download.html` offers the Mac, Windows and Linux apps (the
welcome page and **Cameras** link to it). It only offers the files
that are in `/opt/dartssam/downloads` on the server, under exactly these names;
one that is missing shows "Coming soon":

| File | For |
|---|---|
| `DartsSAM-arm64.dmg` | Mac, Apple silicon |
| `DartsSAM-x86_64.dmg` | Mac, Intel |
| `DartsSAM.exe` | Windows |
| `DartsSAM-linux-x86_64.tar.gz` | Linux, 64-bit Intel and AMD |

The server fetches them from GitHub by itself: `tools/fetch_apps.py` asks for
the newest Mac, Windows and Linux builds from `main` and fetches any whose
**version** is newer than the file in the folder. GitHub only builds when the
version in `release.json` goes up (or when a build is started by hand, which
is not given out) (see [releasing.md](releasing.md)). It also writes `releases.json` in the folder: each file's version and
what changed, which the desktop apps ask about when they start. Set it up once:

1. Make a token that can only read this repository's builds. On GitHub: your
   picture → **Settings → Developer settings → Personal access tokens →
   Fine-grained tokens → Generate new token**. **Repository access**: Only
   select repositories → `darts-sam`. **Permissions → Repository permissions →
   Actions**: Read-only. Copy the token (it starts `github_pat_`, and is shown
   once). Treat it like a password: it goes in the file below and nowhere else.
2. On the server, put it in a file only the site's user can read, and try it:

   ```bash
   install -o dartssam -g dartssam -m 600 /dev/null /etc/dartssam/github-token
   nano /etc/dartssam/github-token      # paste the token, Ctrl+O, Enter, Ctrl+X
   runuser -u dartssam -- python3 /opt/dartssam/tools/fetch_apps.py
   ls -lh /opt/dartssam/downloads
   ```

   The first run prints one "fetched version ..." line for each app (about
   a minute). A run with nothing new prints nothing.
3. Run it every ten minutes:

   ```bash
   echo '*/10 * * * * dartssam python3 /opt/dartssam/tools/fetch_apps.py 2>&1 | logger -t dartssam-apps' | tee /etc/cron.d/dartssam-apps
   ```

From then on a release pushed to `main` is on the download page about a
quarter of an hour later (GitHub takes about five minutes to build), and the
desktop apps already out there offer it the next time they start. `journalctl -t
dartssam-apps -e` shows what it fetched and anything that went wrong. If a
fetch fails, the file that is there stays. The token runs out on the date you
chose when making it (a year at most): make a new one and paste it into the
same file. GitHub keeps a build for 14 days; the file on the server stays
after that.

By hand instead: **Actions → the latest Mac / Windows / Linux run → Artifacts** (each
comes as a `.zip`: unzip it on your own computer first), **Upload file** in the
browser SSH window, then `mv /home/*/DartsSAM* /opt/dartssam/downloads/` and
`chown -R dartssam: /opt/dartssam/downloads`.

No restart is needed: the page shows a file, with its size and build date, as
soon as it is there. The folder is not part of the code or the backups. To
keep the files somewhere else, set `"downloads": "/some/folder"` in
`host.json`, restart the service, and add `--to /some/folder` to the two
`fetch_apps.py` commands above.

## Looking after it

- `systemctl status dartssam-host` and `journalctl -u dartssam-host -e` show
  whether it is running and what it last said.
- To remove someone's data yourself: they can do it in **Settings → Account →
  Delete my account**; that deletes their row in `host.db` and their folder
  under `accounts/`.

## Trying it on a laptop

```bash
pip install -r requirements-host.txt
cp host.example.json host.json       # set the client id, "dev": true, and "features": "all" to see the unreleased ones
python -m server.host                # http://localhost:8000
```

Google's button only works on addresses listed in the client's **Authorised
JavaScript origins**; add `http://localhost` and `http://localhost:8000`.

To try the unreleased features, one command starts a throwaway site with all of
them on and two accounts, says where it is, and deletes it all on Ctrl+C:

```bash
python tools/try_local.py                          # --port 8620, --features all
```

For a try that leaves your real accounts and settings alone, give the site a
throwaway folder and settings file:

```bash
cp host.example.json /path/to/scratch/host.json    # then edit it as above
python -m server.host --data /path/to/scratch/data --settings /path/to/scratch/host.json
```

To try pairing a computer with it, never use your real `config.json`: pairing
and sync are written there, and into the games database. `DARTSSAM_HOME=<folder>`
makes the home server keep both in that folder instead:

```bash
DARTSSAM_HOME=/path/to/scratch/home python -m server.app --no-cameras --port 8612 --host http://localhost:8000
```

`tools/sync_try.py` seeds such a pair of servers with players and games and says
what each holds; `sync_try.py headless` starts both itself and checks pairing and
sync from end to end.

With `"dev": true` and no `"resend_key"`, a sign-in email is not sent but
printed in the terminal the host is running in, so signing in by email can be
tried with any address.
