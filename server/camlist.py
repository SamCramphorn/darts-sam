# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Which cameras run, and what each is called.

Every camera has a name that stays the same from one start to the next: a
network stream's name is its address, a USB camera's is "usb:" and what
identifies it (see identify()). Calibration and "switched off" are saved in
config.json under that name, so adding or removing one camera never moves
another's calibration. (While running, cameras are still numbered 0, 1, 2… in the
order they are listed here; app.py translates.)

A USB camera's name used to be its OpenCV number ("usb:2"), which moves when
cameras are plugged in another order. Now, refreshed at every start:
  1. "usb:<vid:pid>:<serial>" if that pair is unique among the cameras attached;
  2. else "usb:port-<USB port path>" (Linux; identical cameras with the same
     serial, as a pack of three of one model often are);
  3. else "usb:<number>", as before (Windows and macOS, for now: no way found to
     read a camera's own id from OpenCV's number without a new dependency).
A port name follows the PORT, not the camera: move cables or a hub and a
calibration can sit on the wrong camera. The calibration health check (a saved
reference picture) is the safety net for that; it is not part of this module.
"""
import os
import sys
from urllib.parse import urlsplit

SCHEMES = ("http", "https", "rtsp")


SYSFS = "/sys/class/video4linux"
_names: dict[int, str] = {}  # camera number -> its name, set by identify()


def _usb_info(index: int, sysfs: str) -> dict | None:
    """Linux: what /sys says about the USB camera behind /dev/video<index>."""
    link = os.path.realpath(f"{sysfs}/video{index}/device")  # .../usbN/1-8/1-8:1.0
    usb = os.path.dirname(link)
    def read(file):
        try:
            with open(os.path.join(usb, file)) as f:
                return f.read().strip()
        except OSError:
            return ""
    vid, pid = read("idVendor"), read("idProduct")
    if not (vid and pid):
        return None  # not a USB camera
    return {"id": f"{vid}:{pid}", "serial": read("serial"), "port": os.path.basename(link).split(":")[0]}


def identify(found: list[int], platform: str | None = None, sysfs: str | None = None) -> dict[int, str]:
    """Name every camera in `found` (see the top of this file) and remember it,
    replacing the last start's. Returns number -> name."""
    infos = {i: _usb_info(i, sysfs or SYSFS) for i in found} if (platform or sys.platform) == "linux" else {}
    ids = [(v["id"], v["serial"]) for v in infos.values() if v and v["serial"]]
    names = {}
    for i in found:
        v = infos.get(i)
        if v and v["serial"] and ids.count((v["id"], v["serial"])) == 1:
            names[i] = f"usb:{v['id']}:{v['serial']}"
        elif v and v["port"]:
            names[i] = f"usb:port-{v['port']}"
        else:
            names[i] = f"usb:{i}"
    _names.clear()
    _names.update(names)
    return names


def name(device) -> str:
    return _names.get(device, f"usb:{device}") if isinstance(device, int) else device


def device(name: str):
    """What OpenCV opens: a camera number, or a stream address."""
    if kind(name) != "usb":
        return name
    for i, n in _names.items():
        if n == name:
            return i
    return int(name[4:])  # a number-name; ValueError for a name nothing now has


def kind(name: str) -> str:
    return "usb" if name.startswith("usb:") else "added"


def label(name: str) -> str:
    if kind(name) == "usb":
        if name in _names.values():
            return f"USB camera {sorted(_names).index(device(name)) + 1}"  # its place among those attached
        return f"USB camera {int(name[4:]) + 1}" if name[4:].isdigit() else "USB camera"
    return f"Phone {urlsplit(name).hostname or name}"


def clean_address(text: str) -> str:
    """A stream address as someone typed it, tidied; ValueError says what is wrong with it."""
    example = "Type the address the phone app shows, such as http://192.168.1.50:8080/video."
    text = text.strip()
    if not text or text.startswith("usb:") or text.isdigit():
        raise ValueError(example)
    if "://" not in text:
        text = "http://" + text  # phone apps show it both ways
    scheme, rest = text.split("://", 1)
    text = f"{scheme.lower()}://{rest}"
    if scheme.lower() not in SCHEMES:
        raise ValueError("The address must start with http://, https:// or rtsp://.")
    try:
        host = urlsplit(text).hostname
    except ValueError:
        host = None
    if not host:
        raise ValueError(example)
    return text


def running(found: list[int], added: list[str], off: list[str]) -> list:
    """The devices to open: the USB cameras found, then the saved addresses,
    leaving out any that are switched off."""
    return [device(n) for n in [*map(name, found), *added] if n not in off]


def ordered(devices: list, order: list[str]) -> list:
    """The devices in the order the app shows them: as chosen there, then any
    not placed yet in the order found."""
    rank = {n: i for i, n in enumerate(order)}
    return sorted(devices, key=lambda d: rank.get(name(d), len(rank)))


def adopt(calibration: dict, names: list[str]) -> bool:
    """config.json used to save calibration by position ("0", "1", "2"). Move
    each to the camera now in that position; one with no camera there waits.
    True if anything moved."""
    moved = False
    for key in [k for k in calibration if k.isdigit()]:
        i = int(key)
        if i < len(names) and names[i] not in calibration:
            calibration[names[i]] = calibration.pop(key)
            moved = True
    return moved


MAPS = ("calibration", "camera_controls", "camera_levels")  # saved by name, in a dict
LISTS = ("off", "order")  # saved by name, in a list


def migrate(config: dict, names: dict[int, str]) -> bool:
    """Once, when cameras first get identity names: config.json saved
    everything under "usb:<number>", so rename each key to the name the camera at
    that number has now. Never replaces a key that already has a new name; a
    number with no camera now, or a key that would collide, is kept aside in
    config["legacy"], not deleted. Every calibration of an attached USB camera
    is flagged in config["needs_lineup"] (today's number-to-camera guess may
    be wrong); saving a line-up clears it. True if config changed. Does nothing
    if it already ran, or when no camera got a name other than its number."""
    if config.get("cameras_named") or not any(n != f"usb:{i}" for i, n in names.items()):
        return False
    new = {f"usb:{i}": n for i, n in names.items()}  # old name -> new
    legacy = config.setdefault("legacy", {})
    for field in MAPS:
        d = config.get(field) or {}
        for old in [k for k in d if k.startswith("usb:") and k[4:].isdigit()]:
            if old in new and new[old] == old:
                continue  # a camera still named by its number
            value = d.pop(old)
            if old in new and new[old] not in d:
                d[new[old]] = value
            else:
                legacy.setdefault(field, {})[old] = value
    for field in LISTS:
        out = []
        for n in config.get(field) or []:
            if not (n.startswith("usb:") and n[4:].isdigit()) or new.get(n) == n:
                out.append(n)
            elif n in new:
                if new[n] not in out and new[n] not in config[field]:
                    out.append(new[n])
            else:
                legacy.setdefault(field, []).append(n)
        config[field] = out
    cal = config.get("calibration") or {}
    flagged = config.setdefault("needs_lineup", [])
    flagged.extend(n for n in names.values() if n in cal and n not in flagged)
    config["cameras_named"] = True
    return True
