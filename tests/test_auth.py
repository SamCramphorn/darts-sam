# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Checking a "Sign in with Apple" token. Run: python -m tests.test_auth"""
import sys
import time
import types

import jwt
from cryptography.hazmat.primitives.asymmetric import rsa

from server import auth


def main():
    apples, someone = rsa.generate_private_key(65537, 2048), rsa.generate_private_key(65537, 2048)
    auth._apple_key = lambda credential: apples.public_key()  # in place of fetching Apple's keys
    now = int(time.time())
    good = {"iss": "https://appleid.apple.com", "aud": "uk.co.dartssam.web", "sub": "000123.abc.456",
            "iat": now, "exp": now + 600, "email": "ann@example.com", "email_verified": "true"}

    def token(changes=None, key=apples, alg="RS256"):
        return jwt.encode({**good, **(changes or {})}, key, algorithm=alg)

    def rejected(credential):
        try:
            auth.check_apple(credential, "uk.co.dartssam.web")
        except auth.Rejected:
            return True
        return False

    assert auth.check_apple(token(), "uk.co.dartssam.web") == {"sub": "000123.abc.456", "email": "ann@example.com", "name": ""}
    # an address Apple has not checked is not believed (it decides who is an admin)
    assert auth.check_apple(token({"email_verified": "false"}), "uk.co.dartssam.web")["email"] == ""
    assert auth.check_apple(token({"email_verified": True}), "uk.co.dartssam.web")["email"] == "ann@example.com"

    assert rejected("garbage")
    assert rejected(token(key=someone))                          # not signed by Apple
    assert rejected(token({"aud": "some.other.app"}))            # meant for another app
    assert rejected(token({"iss": "https://evil.example"}))
    assert rejected(token({"exp": now - 600}))                   # run out
    assert rejected(jwt.encode(good, "secret", algorithm="HS256"))  # signed some other way
    no_sub = {k: v for k, v in good.items() if k != "sub"}
    assert rejected(jwt.encode(no_sub, apples, algorithm="RS256"))

    # Google: its own library checks the token (stood in for here); an address it has not checked is not believed
    id_token = types.SimpleNamespace()
    sys.modules.update({"google": types.ModuleType("google"), "google.auth": types.ModuleType("google.auth"),
                        "google.auth.transport": types.SimpleNamespace(requests=types.SimpleNamespace(Request=lambda: None)),
                        "google.oauth2": types.SimpleNamespace(id_token=id_token)})
    for said, email in (({"email_verified": True}, "ann@example.com"), ({"email_verified": False}, ""), ({}, "")):
        id_token.verify_oauth2_token = lambda *_, said=said: {"sub": "1", "email": "ann@example.com", "given_name": "Ann", **said}
        assert auth.check_google("tok", "client") == {"sub": "1", "email": email, "name": "Ann"}

    # Facebook: asked, not signed; the HTTP is stood in for
    asked = []

    def facebook(app_id="fb-1", token_ok=True, me=None):
        def get(url):
            asked.append(url)
            if not token_ok:
                raise OSError("400 Bad Request")
            return {"id": app_id} if "/app?" in url else (me or {"id": "1234", "first_name": "Ann"})
        auth._get_json = get

    def fb_rejected():
        try:
            auth.check_facebook("tok", "fb-1")
        except auth.Rejected:
            return True
        return False

    facebook()
    assert auth.check_facebook("tok", "fb-1") == {"sub": "1234", "email": "", "name": "Ann"}
    assert asked[0] == "https://graph.facebook.com/app?access_token=tok" and "fields=id,first_name" in asked[1]
    facebook(app_id="other-app")
    assert fb_rejected()                                         # a token for another app
    facebook(token_ok=False)
    assert fb_rejected()                                         # Facebook says no
    facebook(me={"first_name": "Ann"})
    assert fb_rejected()                                         # no id
    print("OK")


if __name__ == "__main__":
    main()
