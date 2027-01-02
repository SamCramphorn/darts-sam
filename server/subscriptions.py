# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Optional emails. Separate from sign-in credentials and anonymous desktop sharing."""
import hashlib
import hmac
import json
import secrets
from html import escape

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import HTMLResponse, JSONResponse
from pydantic import BaseModel, ConfigDict, Field, StrictBool

from . import db, hoststore, mail

NOTICE = "email-v1"
NO_STORE = {"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"}
SCHEMA = """
CREATE TABLE IF NOT EXISTS subscriptions (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  address TEXT NOT NULL, updates INTEGER NOT NULL, practice INTEGER NOT NULL,
  revision TEXT NOT NULL, unsubscribe TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS subscription_checks (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  recipient TEXT UNIQUE NOT NULL, proof TEXT NOT NULL, sent INTEGER NOT NULL, tries INTEGER NOT NULL
);
"""


class Choices(BaseModel):
    model_config = ConfigDict(extra="forbid")
    updates: StrictBool
    practice: StrictBool
    revision: str = Field(max_length=40)
    address: str = Field(default="", max_length=254)
    code: str = Field(default="", max_length=12)


class Stop(BaseModel):
    token: str = Field(min_length=40, max_length=64)


def masked(address):
    name, domain = address.split("@")
    return name[0] + "•••@" + domain


def current(c, aid):
    return c.execute("SELECT * FROM subscriptions WHERE account_id=?", (aid,)).fetchone()


def preferences(row):
    return JSONResponse({"address": masked(row["address"]) if row else "",
                         "updates": bool(row and row["updates"]), "practice": bool(row and row["practice"]),
                         "revision": row["revision"] if row else ""}, headers=NO_STORE)


def record(c, aid, updates, practice, source):
    # Record the wording version and the selections, without retaining the address after withdrawal.
    detail = json.dumps(dict(notice=NOTICE, updates=updates, practice=practice, source=source))
    c.execute("INSERT INTO events(account_id,ts,kind,detail) VALUES (?,?,'email-choice',?)",
              (aid, db.now_ms(), detail))
    c.execute("DELETE FROM subscription_checks WHERE account_id=?", (aid,))
    if not (updates or practice):
        c.execute("DELETE FROM subscriptions WHERE account_id=?", (aid,))


def optional_message(store, aid, topic, site, subject, text, *, read_more=None):
    """Build immediately before delivery, using the current email choices."""
    with store.connect() as c:
        row = current(c, aid)
    return format_optional_message(row, topic, site, subject, text, read_more=read_more)


def format_optional_message(row, topic, site, subject, text, *, read_more=None):
    if topic not in ("practice", "updates"):
        raise ValueError("Unknown email topic")
    if not row or not row[topic]:
        return None
    link = site.rstrip("/") + "/api/email-preferences/stop#" + row["unsubscribe"]
    page = "".join(f"<p>{escape(part)}</p>" for part in text.split("\n\n"))
    if read_more:
        text += f"\n\nRead the full release notes: {read_more}"
        page += f'<p><a href="{escape(read_more)}">Read the full release notes</a></p>'
    return row["address"], {"subject": subject, "text": text + "\n\nUnsubscribe from all optional emails: " + link,
                            "html": f'{page}<a href="{escape(link)}">Unsubscribe from all optional emails</a>'}


def router(store, signed_in, send_email, limits):
    routes = APIRouter(prefix="/api/email-preferences")
    with store.connect() as c:
        c.executescript(SCHEMA)
        c.execute("DELETE FROM subscription_checks WHERE sent<=?", (db.now_ms() - hoststore.EMAIL_MS,))

    @routes.get("")
    def read(request: Request):
        aid = signed_in(request)["id"]
        with store.connect() as c:
            return preferences(current(c, aid))

    @routes.post("")
    def change(request: Request, body: Choices):
        aid = signed_in(request)["id"]
        updates, practice = body.updates, body.practice
        with store.connect() as c:
            c.execute("BEGIN IMMEDIATE")
            row = current(c, aid)
            if body.revision != (row["revision"] if row else ""):
                raise HTTPException(409, "Preferences changed. Reopen email preferences.")
            if not (updates or practice):
                record(c, aid, False, False, "settings")
                return preferences(None)
            if row:
                c.execute("UPDATE subscriptions SET updates=?, practice=?, revision=? WHERE account_id=?",
                          (updates, practice, secrets.token_hex(16), aid))
                record(c, aid, updates, practice, "settings")
                return preferences(current(c, aid))
            try:
                address = hoststore.clean_email(body.address)
            except ValueError as err:
                raise HTTPException(400, str(err))
            recipient = hoststore.email_sub(address)
            now = db.now_ms()
            c.execute("DELETE FROM subscription_checks WHERE sent<=?", (now - hoststore.EMAIL_MS,))
            def proof(code):
                data = json.dumps([aid, recipient, updates, practice, NOTICE, code])
                return hashlib.sha256(data.encode()).hexdigest()
            if body.code:
                pending = c.execute("SELECT * FROM subscription_checks WHERE account_id=?", (aid,)).fetchone()
                if pending and pending["tries"] < hoststore.EMAIL_TRIES:
                    if hmac.compare_digest(pending["proof"], proof(body.code.strip())):
                        c.execute("INSERT INTO subscriptions VALUES (?,?,?,?,?,?)",
                                  (aid, address, updates, practice, secrets.token_hex(16), secrets.token_urlsafe(32)))
                        record(c, aid, updates, practice, "verified")
                        return preferences(current(c, aid))
                    c.execute("UPDATE subscription_checks SET tries=tries+1 WHERE account_id=?", (aid,))
                # Returning commits the attempt counter even for an incorrect code.
                return JSONResponse({"detail": "Incorrect or expired code. Check your choices or request a new code."},
                                    status_code=400, headers=NO_STORE)
            if not send_email:
                raise HTTPException(503, "Email delivery is unavailable.")
            recent = c.execute("SELECT 1 FROM subscription_checks WHERE (account_id=? OR recipient=?) AND sent>?",
                               (aid, recipient, now - hoststore.EMAIL_AGAIN_MS)).fetchone()
            if recent or not limits.another():
                raise HTTPException(429, "Please wait a minute before requesting another code.")
            code = f"{secrets.randbelow(10**8):08d}"
            c.execute("INSERT OR REPLACE INTO subscription_checks VALUES (?,?,?,?,0)",
                      (aid, recipient, proof(code), now))
        topics = ", ".join(name for name, on in (("feature updates", updates), ("practice reminders and progress", practice)) if on)
        text = (f"Enter {code} in Darts S.A.M to confirm your choice of {topics}. "
                "This code expires in 15 minutes. If you did not request it, ignore this message.")
        try:
            send_email(address, {"subject": "Confirm your Darts S.A.M email choices", "text": text,
                                 "html": f"<p>{escape(text)}</p>"})
        except mail.NotSent:
            with store.connect() as c:
                c.execute("DELETE FROM subscription_checks WHERE account_id=? AND proof=?", (aid, proof(code)))
            raise HTTPException(502, "Could not send a confirmation code.")
        return JSONResponse({"pending": True}, headers=NO_STORE)

    @routes.get("/stop")
    def stop_page():
        # A mail scanner fetching the page cannot unsubscribe anyone. The fragment stays out of access logs.
        nonce = secrets.token_hex(16)
        return HTMLResponse("""<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Email preferences · Darts S.A.M</title><main style="max-width:32rem;margin:10vh auto;padding:1em;font:18px system-ui">
<h1>Darts S.A.M</h1><p>Stop feature updates, practice reminders and progress emails. Sign-in codes still work.</p>
<button style="font:inherit;padding:.6em">Unsubscribe from all optional emails</button><p role="status"></p></main>
<script nonce="%s">
const button=document.querySelector('button'), note=document.querySelector('[role=status]');
button.onclick=async()=>{
  button.disabled=true;
  try {
    const res=await fetch(location.pathname,{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({token:location.hash.slice(1)})});
    if(!res.ok) throw Error();
    note.textContent='This subscription is no longer active.';
    button.remove();
  } catch { note.textContent='Check the link and try again.'; button.disabled=false; }
};
</script></html>""" % nonce, headers={**NO_STORE, "Content-Security-Policy":
                f"default-src 'none'; script-src 'nonce-{nonce}'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'"})

    @routes.post("/stop")
    def stop(body: Stop):
        with store.connect() as c:
            c.execute("BEGIN IMMEDIATE")
            row = c.execute("SELECT account_id FROM subscriptions WHERE unsubscribe=?", (body.token,)).fetchone()
            if row:
                record(c, row["account_id"], False, False, "unsubscribe")
        return JSONResponse({"ok": True}, headers=NO_STORE)

    return routes
