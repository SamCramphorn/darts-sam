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
  3. else "usb:<number>", as before.
On Windows and macOS the system's own id for the camera is read through
cv2-enumerate-cameras: "usb:win-<device path>" or "usb:mac-<unique id>", each
made of the camera's serial or the port it is in. It is used only when the list
is sure to be in OpenCV's order (see _os_ids()); otherwise, and for two cameras
with one id, the name is "usb:<number>". What an older version saved under a number
is never moved to an id by that number: see settle() and take_own_name(). At a start
where the list can't be used, cameras lined up under their ids go by "usb:temp-<number>"
(_stand_in()).
A port name follows the PORT, not the camera: move cables or a hub and a
calibration can sit on the wrong camera. The calibration health check (a saved
reference picture) is the safety net for that; it is not part of this module.
"""
import copy
import os
import re
import sys
from urllib.parse import urlsplit

SCHEMES = ("http", "https", "rtsp")


SYSFS = "/sys/class/video4linux"
_names: dict[int, str] = {}  # camera number -> its name, set by identify()
_waiting: dict[int, str] = {}  # camera number -> its own id, while it goes by its number (settle)
OS_NAMES = ("usb:win-", "usb:mac-")  # names from the system's own camera id
_unlisted = False  # cameras were found, but the system's list of them could not be used
TEMP = "usb:temp-"
os_ids_on = False  # whether _os_ids() is asked at all: the feature "cameraIds" (see choose_names)
_before: dict[int, str] | None = None  # _os_ids() as a search for cameras started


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


def _mac_order() -> list[str]:
    """The unique ids of a Mac's cameras in the order OpenCV numbers them: what
    its cap_avfoundation_mac.mm does, video then muxed devices, sorted by id."""
    import AVFoundation
    devices = [d for media in (AVFoundation.AVMediaTypeVideo, AVFoundation.AVMediaTypeMuxed)
               for d in AVFoundation.AVCaptureDevice.devicesWithMediaType_(media)]
    return sorted(str(d.uniqueID()) for d in devices)


def _os_ids(platform: str) -> dict[int, str]:
    """Windows and macOS: OpenCV's number -> a name from the system's own id, for
    every camera listed. {} when the list can't be had or can't be trusted."""
    if platform not in ("win32", "darwin") or not os_ids_on:
        return {}
    try:
        import cv2
        from cv2_enumerate_cameras import enumerate_cameras
        # Windows: the DirectShow list OpenCV itself numbers from, in its order.
        listed = list(enumerate_cameras(cv2.CAP_DSHOW if platform == "win32" else cv2.CAP_AVFOUNDATION))
        # macOS: the library looks for other kinds of device than OpenCV does, so
        # its numbers are only taken when the two lists are the same.
        if platform == "darwin" and [(d.index, str(d.path)) for d in listed] != list(enumerate(_mac_order())):
            print("cameras: named by number, the camera list is not in OpenCV's order")
            return {}
        if len({d.index for d in listed}) != len(listed):
            return {}
        ids = {}
        for d in listed:
            # "\\?\usb#vid_…&pid_…&mi_00#<serial or port>#{class}\global" -> the part that is this camera
            path = str(d.path or "").lower().removeprefix("\\\\?\\").split("#{")[0]
            path = re.sub(r"[^a-z0-9_.]+", "-", path).strip("-")
            if path:
                ids[d.index] = f"{OS_NAMES[platform == 'darwin']}{path}"
        return ids
    except Exception as exc:
        print("cameras: named by number, cannot read their ids:", exc)
        return {}


def choose_names(config: dict, on: bool):
    """Before a search: whether Windows and macOS cameras may be named by the system's
    id. On a computer whose saved settings have such names already it stays so with the
    feature off: by number, none of its line-ups would be found again."""
    global os_ids_on
    saved = [k for field in MAPS + LISTS for k in config.get(field) or ()]
    os_ids_on = on or any(k.startswith(OS_NAMES) for k in saved)


def before_search(platform: str | None = None):
    """Note the system's list before the cameras are tried, so identify() can tell
    that one was plugged or unplugged meanwhile (which moves the numbers)."""
    global _before
    platform = platform or sys.platform
    _before = _os_ids(platform) if platform in ("win32", "darwin") else None


def identify(found: list[int], platform: str | None = None, sysfs: str | None = None) -> dict[int, str]:
    """Name every camera in `found` (see the top of this file) and remember it,
    replacing the last start's. Returns number -> name."""
    global _before, _unlisted
    platform = platform or sys.platform
    before, _before = _before, None
    infos = {i: _usb_info(i, sysfs or SYSFS) for i in found} if platform == "linux" else {}
    listed = _os_ids(platform) if found else {}
    if any(i not in listed for i in found) or before not in (None, listed):
        listed = {}  # the list and what OpenCV opened disagree
    _unlisted = bool(found) and not listed and os_ids_on and platform in ("win32", "darwin")
    same = list(listed.values())
    ids = [(v["id"], v["serial"]) for v in infos.values() if v and v["serial"]]
    names = {}
    for i in found:
        v = infos.get(i)
        if v and v["serial"] and ids.count((v["id"], v["serial"])) == 1:
            names[i] = f"usb:{v['id']}:{v['serial']}"
        elif v and v["port"]:
            names[i] = f"usb:port-{v['port']}"
        elif i in listed and same.count(listed[i]) == 1:
            names[i] = listed[i]
        else:
            names[i] = f"usb:{i}"
    _waiting.clear()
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
    if not host or any(c.isspace() for c in host):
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
    return sorted(devices, key=lambda d: rank.get(name(d), rank.get(own(name(d)), len(rank))))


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


MAPS = ("calibration", "camera_controls", "camera_levels", "anchors")  # saved by name, in a dict
LISTS = ("off", "order")  # saved by name, in a list
FLAGS = (*LISTS, "needs_lineup")


def settle(config: dict) -> bool:
    """Windows and macOS, after identify(): a camera goes by the system's id once
    something is saved under it, or if nothing is saved under its number. Where
    something is, only the number says it is this camera's, and numbers move: it
    goes by its number, as before, and its id waits (own()) until take_own_name().
    Each camera by itself, so one that never comes back holds up no other. True if
    config changed."""
    _waiting.clear()
    if _unlisted:
        return _stand_in(config)
    if not any(n.startswith(OS_NAMES) for n in _names.values()):
        return False
    changed = _end_stand_in(config)
    saved = {k for field in MAPS for k in config.get(field) or {}} | set(config.get("off") or [])
    by_place = any(k.isdigit() for k in config.get("calibration") or {})  # still to be moved by adopt()
    for i, n in list(_names.items()):
        if n.startswith(OS_NAMES) and n not in saved and (by_place or f"usb:{i}" in saved):
            _waiting[i], _names[i] = n, f"usb:{i}"
    last = {str(i): n for i, n in _names.items()}
    changed = changed or config.get("last_names") != last
    config["last_names"] = last
    return changed


def _stand_in(config: dict) -> bool:
    """The system's list can't be used at this start, and there are line-ups saved by
    its ids. The cameras get temporary names, so nothing saved now lands on another
    camera's id. With the same numbers found as at the last good start, each is given
    a copy of what the camera of that number had then. With others found, the numbers
    have moved: none is given any, and if a camera was switched off, all are, since
    any of them may be the one. Kept while the list stays away and the same numbers
    are found; the next good start goes back to the ids. True if config changed."""
    ids = {k for field in MAPS for k in config.get(field) or {} if k.startswith(OS_NAMES)}
    off = [n for n in config.get("off") or [] if n.startswith(OS_NAMES)]
    if not ids and not off:
        return False  # by number, as before
    for i in _names:
        _names[i] = f"{TEMP}{i}"
    here = sorted(_names)
    if config.get("standing_in") == here:
        return False
    _end_stand_in(config)
    last = config.get("last_names") or {}
    if set(last) == set(map(str, here)):
        print("cameras: the system's list can't be used, taken to be numbered as at the last start")
        for i, temp in _names.items():
            was = last[str(i)]
            for field in MAPS:
                if was in (config.get(field) or {}):
                    config[field][temp] = copy.deepcopy(config[field][was])
            for field in FLAGS:
                if was in (config.get(field) or []):
                    config[field].insert(config[field].index(was) + 1, temp)
    else:
        print("cameras: the system's list can't be used and the numbers have changed, so no line-up is used")
        if off:
            config["off"].extend(_names.values())
    config["standing_in"] = here
    return True


def _end_stand_in(config: dict) -> bool:
    """Take the temporary names out again. What was changed under them is kept aside in config["legacy"]."""
    if not config.pop("standing_in", None):
        return False
    for field in MAPS:
        d = config.get(field) or {}
        for temp in [k for k in d if k.startswith(TEMP)]:
            value = d.pop(temp)
            if value not in d.values():
                config.setdefault("legacy", {}).setdefault(field, {})[temp] = value
    for field in FLAGS:
        config[field] = [n for n in config.get(field) or [] if not n.startswith(TEMP)]
    return True


def waiting(device) -> bool:
    """Whether this camera goes by its number only because it is not sure that what is saved there is its own."""
    return device in _waiting


def own(name: str) -> str:
    """The system's id of the camera now called `name`, if it has one that waits; else `name`."""
    return next((_waiting[i] for i, n in _names.items() if n == name and i in _waiting), name)


def take_own_name(config: dict, device, sure: bool):
    """The camera is being lined up, so from now on it goes by the system's id. The
    picture settings it was lined up with are copied; the caller saves the line-up and
    its picture. What is saved under the number stays there for the camera it may
    belong to, unless it is `sure` to be this one's: then it is kept aside in
    config["legacy"], so no other camera is given it."""
    new, old = _waiting.pop(device), _names[device]
    for field in ("camera_controls", "camera_levels"):
        d = config.get(field) or {}
        if old in d:
            d[new] = copy.deepcopy(d[old])
    if sure:
        for field in MAPS:
            if old in (config.get(field) or {}):
                config.setdefault("legacy", {}).setdefault(field, {})[old] = config[field].pop(old)
    if old in (config.get("order") or []):
        config["order"] = [new if n == old else n for n in config["order"] if n != new]
    _names[device] = new
    config.setdefault("last_names", {})[str(device)] = new


def migrate(config: dict, names: dict[int, str]) -> bool:
    """Once, when cameras first get identity names: config.json saved
    everything under "usb:<number>", so rename each key to the name the camera at
    that number has now. Never replaces a key that already has a new name; a
    number with no camera now, or a key that would collide, is kept aside in
    config["legacy"], not deleted. Every calibration of an attached USB camera
    is flagged in config["needs_lineup"] (today's number-to-camera guess may
    be wrong); saving a line-up clears it. True if config changed. Does nothing
    if it already ran, or when no camera got a name other than its number.

    Never on Windows and macOS, where a number can be another camera's: settle()."""
    if config.get("cameras_named") or not any(n != f"usb:{i}" for i, n in names.items()):
        return False
    if any(n.startswith(OS_NAMES) for n in names.values()):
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
