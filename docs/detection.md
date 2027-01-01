# How a dart is found

Once each camera knows where the board is ([calibration.md](calibration.md)),
scoring a dart is the same idea the commercial systems use:

1. Wait until the picture is still, then compare it with the previous still
   picture.
2. What changed is the new dart. Fit a line along it.
3. Lay that line on the board using the camera's calibration. The dart's tip
   touches the board, so the tip is somewhere on that line.
4. Lines from two or three cameras cross at the tip: that is the segment and
   whether it is a single, double or treble.
5. When the picture goes back to matching the empty board, the darts have been
   pulled out, which moves the game on to the next player.

The code is [`server/detect.py`](../server/detect.py) (one picture: find the
dart, cross the lines) and [`server/tracker.py`](../server/tracker.py) (a
stream of pictures: what happened). Neither touches a camera or the network,
so both are tested on drawn pictures (`python -m tests.test_vision`).

## Step by step

**Is anything moving?** Each camera's picture is shrunk and compared with the
one before. While more than a sliver of it is changing (a hand, a dart in
flight, the board shaking), nothing is looked at. After three still pictures
in a row, it looks.

**What changed?** The still picture is compared with the reference: the still
picture from before the dart. Pixels that differ make a mask
(`detect.diff_mask`). If more than 12% of a picture changed, that is no dart
but someone standing in view or the lights changing, and it is left alone.

**Is there a dart in it?** (`detect.find_dart`) A dart rarely shows up in one
piece: wires, glare on the barrel and the thin point split it, and the flight
is far bigger than the rest. So every piece that isn't speckle is kept, if it
lies along the same line as the biggest piece and within a dart's length of
it; the dart's shadow, off to one side, is dropped. The line is fitted through
the middle of the dart's width all the way along, so the lumpy flight doesn't
pull it about. The lens's bend is taken out first, so a straight dart is a
straight line.

**Which end is the tip?** The end nearer the camera. The dart sticks out of
the board, so seen from the camera its flight lands further away on the board
than its point does.

**A dart added, or darts pulled out?** The tracker keeps a picture of the
empty board and measures how much of the board now differs from it. Less than
before means something came out: everything (a **takeout**), or one dart that
fell or was pulled (**removed**). More means something went in. The last few
pictures of the empty board are kept, because the newest can be wrong (taken
with darts or a person in it): matching any of them is a takeout. What may
still differ is measured against the size of the darts thrown, and after a
pull-out it is checked again as the picture settles.

One camera can take several seconds to restore its white balance after a hand
leaves. If at least two cameras match the empty board and only one differs,
the tracker checks that view for a colour cast. It can recognise the empty
board straight away if brightness and strong colour changes both stay below
the size of a dart.

**Is it really a dart?** Five checks, each there because of a dart scored out
of thin air:

- More than one camera must see it. A change in a single camera is the camera
  or board still shaking from the last dart, a shadow, or a hand leaving.
- It must add to what differs from the empty board. A dart sagging in the
  board, or a wire glinting, changes the pictures without adding anything.
- The position must be near where at least one camera saw a tip. Lines through
  scraps cross anywhere.
- It must stay put. A dart on its way in can be too small a change to count as
  motion, and would be scored in the air.
- One uncovered when others are pulled must not have been scored already.

**Where is it?** (`detect.locate`) The point nearest all the cameras' lines.
With three lines that don't agree, each camera is left out in turn and the
best pair kept. Each result carries a confidence: 0.95 from three cameras that
agree, 0.8 from two, lower when a camera had to be left out or the lines only
roughly cross. With a single camera running there are no lines to cross, and
the position is that camera's own guess at the tip.

**How sure is one camera?** (`detect.bed_odds`) A single camera knows the
dart's line well but not where along it the point is. So its tip is taken as a
spread of places, 6 mm along the dart and 2.5 mm across it to begin with
(wider where the camera sees that part of the board coarsely, or saw little of
the dart), and the spread is added up inside each bed. The dart then carries
its likeliest beds, such as `"odds": [{"seg": 20, "mult": 3, "p": 0.71},
{"seg": 20, "mult": 1, "p": 0.25}]`, and its confidence is the first one's. A
phone scoring with its own camera (Beta) asks the player when that is under 80%
(`web/ask.js`). The spreads are the constants at the top of `bed_odds`, to be
tuned from what players choose.
A phone scoring with its own camera uses this classic finder only: it is sent
only the files in `VISION_FILES` (`server/version.py`), so it has neither the
pose model nor `detect_nn`.

The tracker then says what happened, and the server passes it to every open
app over a WebSocket (`/ws`):

```json
{"type": "dart", "x": 0.4, "y": 103.2, "seg": 20, "mult": 3, "confidence": 0.95, "cameras": 3}
{"type": "takeout"}
{"type": "takeout", "hand": false}
{"type": "removed"}
```

`x` and `y` are millimetres from the bull, `x` to the right and `y` up.

A takeout after one or two darts ends the visit: the game counts the darts it
didn't see as misses, which is how a bounce-out gets counted, and **Undo**
opens the visit again. `"hand": false` means the one dart left in the board
went with nothing the size of a hand moving in front of it (`HAND_FRACTION` in
`tracker.py`): it dropped out by itself, so an unfinished visit stays open. With the feature
`pullOut` turned off ([hosting.md](hosting.md)) the app doesn't read it, and any takeout
ends the visit.

When a takeout schedules automatic calibration, the server sends
`board_readiness` with state `waiting` before the takeout. The visit ends
normally, but players should leave the board empty during the three seconds
of settling and any camera adjustments. Each adjustment uses the frame the
tracker checked. A dart-sized change on any camera cancels that adjustment.
Updating the camera geometry preserves the tracker's empty-board picture.

An early dart changes the state to `clear_board`. The tracker watches for
its removal without scoring it or ending another visit. The server sends
`ready` after removal or once the final camera check settles. The next
player can then throw.

### When the cameras adjust

The camera settings switch **Smart camera recalibration** keeps the previous
low-accuracy preference. A confirmed movement still schedules a check at
takeout even with the switch off. The following limits apply only to
adjustments prompted by disagreement between cameras.

- Each camera must see at least 20 of the last 30 darts. Only visits with
  new sightings count towards the three consecutive checks required.
- Below 85% agreement, the camera indicator turns amber. Tap it to see
  the percentage. Scoring continues.
- During play, all three checks must show less than 70% agreement and
  a mean tip offset vector longer than 12 mm. Errors in opposite directions
  cancel out, which helps distinguish drift from scattered readings.
- Otherwise, three checks below 85% allow a check after the scoring tab
  confirms the match has ended. The board must settle after a takeout.
  A new match or another throw cancels that opportunity.
- Each camera gets at most one agreement-based attempt per match, with at
  least ten minutes between attempts, including failures. The server keeps
  this history in memory until it restarts.

To see the app react without a camera, send a dart yourself while a game is
on its screen:

```bash
curl -X POST localhost:8000/api/simulate -H 'Content-Type: application/json' -d '{"x":0,"y":103}'
```

## When a dart is scored wrongly

Tap **Report** in the game's top bar straight away, before pulling the darts.
The server saves a folder in `data/reports/` with the cameras' pictures from
the last twelve times the board changed (before and after each), what each
camera made of them, what was scored and why, and the board as it is now. The
app then shows each camera's picture marked up (what changed, the board as
calibrated, the dart's line and tip, the scored position) and asks what the
dart should have been. [`server/report.py`](../server/report.py) lists what is
in the folder.

```bash
python -m server.replay        # run today's detection over every saved report
```

That prints, for each reported dart, what was scored then, what the code
scores now and what you said it should have been, so a change to `detect.py`
can be checked against the darts that went wrong. The replay finds each dart
with the tracker's own comparison (same region, no strength map for a camera
board), so a report made by the live system replays to what it scored. A report is 25 to 80 MB
(the pictures are kept exact, and it holds the last 12 times the board changed,
which is about three darts; `tracker.HISTORY`, was 4); delete the folders you no longer need.

## Tuning

These depend on your lighting and your cameras' exposure. Every report records
the values it was made with (all but the first here).

| Name | Value | What it is |
|---|---|---|
| `detect.diff_mask(thresh=…)` | 28 | How much a pixel must change (grey, out of 255) to count as changed. |
| `detect.MIN_DART_AREA` | 150 px | Fewer changed pixels than this is noise, not a dart. |
| `detect.MAX_DART_FRACTION` | 0.12 | More of the picture than this changing is a hand or a body. |
| `detect.MIN_PART_AREA` | 30 px | A piece of the dart smaller than this is speckle. |
| `detect.MAX_OFF_AXIS` | 14 px | A piece further than this from the dart's line isn't part of it. |
| `detect.MAX_DART_LENGTH` | 0.25 | Of the picture's width: pieces further apart than this aren't one dart. |
| `tracker.MOTION_FRACTION` | 0.0015 | More of the (shrunk) picture than this changing between frames is movement. |
| `tracker.STABLE_FRAMES` | 3 | Still pictures needed before looking for a dart. |
| `tracker.STUCK_FRAMES` | 90 | A big change that stays this long is taken as the new empty board. |
| `tracker.MAX_TIP_GAP` | 40 mm | A position further than this from every camera's own tip is no dart. |

The cameras' picture size and rate (`"width"`, `"height"`, `"fps"`: 1280, 720
and 15) are in `config.json`.

## How good is it

In simulation (`python -m tests.test_vision`: three drawn cameras on the ring,
darts leaning at random): 120 darts thrown, all found, all in the right
segment, 0.4 mm from the truth on average, and all 40 takeouts seen. The same
test covers the cases that went wrong on real boards: a dart in pieces, a
camera shaking, a dart that sags, glints, a lens that bends the picture.

On real cameras it works but is not yet as good as that: wires, shadows and
flights still fool it now and then, which is what **Report** and
`server.replay` are for. What it doesn't do yet:

- A dart only one camera can see (hidden behind earlier darts from the others)
  is not scored: enter it by tapping the board.
- Not every bounce-out is noticed: if the app doesn't ask **Bounce-out?**, press
  **Miss**, or pull your darts out, and the dart that isn't there counts as a miss.

Reports with the pictures and the right answer are the most useful thing to
send: see [CONTRIBUTING.md](../CONTRIBUTING.md).
