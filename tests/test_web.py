"""The app's files as both servers send them (server/version.py): a mistyped
address gets the "Page not found" page, the API's own "not found" stays JSON,
and text is sent gzip-compressed.

    python -m tests.test_web
"""
import sys
import tempfile
from pathlib import Path

from fastapi.testclient import TestClient

from server import app as home, host
from server.version import WebFiles

WEB = Path(__file__).resolve().parent.parent / "web"
GZIP = {"Accept-Encoding": "gzip"}


def check(client, server):
    for address in ("/no-such-page", "/screens/nothing.js"):
        r = client.get(address)
        assert r.status_code == 404 and r.headers["content-type"].startswith("text/html"), (server, address, r)
        assert "Page not found" in r.text and '<a href="/">Home</a>' in r.text, (server, r.text)
    r = client.get("/api/no-such-thing")
    assert r.status_code == 404 and r.json() == {"detail": "Not Found"}, (server, r.text)
    for path in ("app.js", "style.css"):
        r = client.get(f"/{path}", headers=GZIP)
        assert r.status_code == 200 and r.headers.get("content-encoding") == "gzip", (server, path, r.headers)
        assert r.content == (WEB / path).read_bytes(), (server, path)  # (the client unpacks it)
        assert r.num_bytes_downloaded < len(r.content) / 2, (server, path, r.num_bytes_downloaded)
        assert "content-encoding" not in client.get(f"/{path}", headers={"Accept-Encoding": "identity"}).headers
    assert "content-encoding" not in client.get("/icon.png", headers=GZIP).headers, server


def main():
    # The home server mounts its files as it starts: the same mount here.
    home.app.mount("/", WebFiles(directory=WEB, html=True), name="web")
    check(TestClient(home.app, base_url="http://localhost:8000"), "home")
    with tempfile.TemporaryDirectory() as tmp:
        downloads = Path(tmp) / "apps"
        downloads.mkdir()
        name = next(iter(host.DOWNLOADS.values()))
        (downloads / name).write_bytes(b"0" * 100_000)
        site = TestClient(host.create(Path(tmp) / "data", {"google_client_id": "client-123", "dev": True,
                                                          "downloads": str(downloads)}))
        check(site, "hosted")
        r = site.get(f"/downloads/{name}", headers=GZIP)  # packed already: sent as it is, with its length
        assert r.status_code == 200 and "content-encoding" not in r.headers and r.headers["content-length"] == "100000", r.headers
    print("web files: ok")


if __name__ == "__main__":
    sys.exit(main())
