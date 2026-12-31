# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""The LG launcher, phone and TV each have different privileges."""
from concurrent.futures import ThreadPoolExecutor

from fastapi.testclient import TestClient

from server.host import COOKIE
from tests.test_features import site


def main():
    with site(features=[]) as (app, *_):
        tv = TestClient(app)
        assert not tv.get("/api/tv-login").json()["available"]
        assert tv.post("/auth/tv/start").status_code in (404, 405)

    with site(features=["tvLogin"]) as (app, ann, bob, cat):
        tv = TestClient(app)
        probe = tv.get("/api/tv-login")
        assert probe.json()["available"] and probe.headers["access-control-allow-origin"] == "*"
        base = "/auth/tv/"
        assert ann.post(base + "start").status_code == 409
        assert tv.post(base + "start", headers={"origin": "https://other.example"}).status_code == 403

        def start():
            r = tv.post(base + "start")
            assert r.headers["cache-control"] == "no-store" and "access-control-allow-origin" not in r.headers
            info = r.json()
            assert info["seconds"] == 600 and len(info["number"]) == 6
            scan = {"scan": info["scan"]}
            phone = bob.post(base + "check", json=scan).json()
            assert phone["number"] == info["number"] and phone["nickname"] == "Bob"
            return {"secret": info["secret"]}, dict(scan, account=phone["account"], number=phone["number"])

        device, approval = start()
        assert tv.post(base + "approve", json=approval).status_code == 401
        assert cat.post(base + "approve", json=approval).status_code == 410
        wrong = str((int(approval["number"]) + 1) % 1000000).zfill(6)
        assert bob.post(base + "approve", json=dict(approval, number=wrong)).status_code == 410
        assert tv.post(base + "status", json=device).json() == {"nickname": None}
        assert tv.post(base + "collect", json=device).status_code == 410
        assert bob.post(base + "approve", json=approval).is_success
        assert bob.post(base + "approve", json=approval).status_code == 410
        assert tv.post(base + "status", json=device).json() == {"nickname": "Bob"}
        assert tv.post(base + "collect", json={"secret": approval["scan"]}).status_code == 422
        assert tv.post(base + "collect", json={"secret": "x" * 43}).status_code == 410
        with ThreadPoolExecutor(2) as pool:
            results = list(pool.map(lambda _: TestClient(app).post(base + "collect", json=device), range(2)))
        assert sorted(r.status_code for r in results) == [200, 410]
        success = next(r for r in results if r.is_success)
        assert success.json()["account"]["id"] == approval["account"]
        assert success.cookies[COOKIE] != bob.cookies[COOKIE] and "httponly" in success.headers["set-cookie"].lower()
        assert tv.post(base + "status", json=device).status_code == 410
        device, approval = start()
        tv.post(base + "cancel", json=device).raise_for_status()
        assert bob.post(base + "approve", json=approval).status_code == 410
        device, approval = start()
        with app.state.store.connect() as c:
            c.execute("UPDATE tv_logins SET expires=1")
        assert bob.post(base + "approve", json=approval).status_code == 410
        assert tv.post(base + "status", json=device).status_code == 410
        device, approval = start()
        assert bob.post(base + "approve", json=approval).is_success
        bob.post("/auth/signout").raise_for_status()
        assert tv.post(base + "collect", json=device).status_code == 410
        for _ in range(6):
            tv.post(base + "start").raise_for_status()
        assert tv.post(base + "start").status_code == 429
    print("OK")


if __name__ == "__main__":
    main()
