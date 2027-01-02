# Darts S.A.M. Copyright (C) 2027 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SamCramphorn/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Public release notes for RSS readers and the release email list."""
from datetime import datetime, timezone
from email.utils import format_datetime
from xml.etree.ElementTree import Element, SubElement, tostring

from . import release


def publication_date(metadata: dict, version: str) -> datetime | None:
    try:
        date = datetime.fromisoformat(metadata.get("published", {}).get(version))
    except (TypeError, ValueError):
        return None
    return date if date.tzinfo is not None and date <= datetime.now(timezone.utc) else None


def rss(site: str) -> bytes:
    published = release.load()
    notes = published["notes"]
    root = Element("rss", version="2.0")
    channel = SubElement(root, "channel")
    page = f"{site}/releases.html"
    SubElement(channel, "title").text = "Darts S.A.M releases"
    SubElement(channel, "link").text = page
    SubElement(channel, "description").text = "What's new in each version of Darts S.A.M."
    dates = published.get("published", {})
    for version in sorted(dates, key=release.key, reverse=True):
        if not release.key(version) or release.key(version) > release.key(published["version"]) or not notes.get(version):
            continue
        date = publication_date(published, version)
        if date is None:
            continue
        item = SubElement(channel, "item")
        SubElement(item, "title").text = f"Darts S.A.M {version} is out"
        SubElement(item, "link").text = f"{page}#v{version}"
        SubElement(item, "guid", isPermaLink="false").text = f"urn:dartssam:release:{version}"
        SubElement(item, "pubDate").text = format_datetime(date.astimezone(timezone.utc), usegmt=True)
        SubElement(item, "description").text = " ".join(notes[version][:3])
    return tostring(root, encoding="utf-8", xml_declaration=True)
