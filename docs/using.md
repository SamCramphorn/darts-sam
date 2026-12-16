# Using the app

What the app keeps and shows once it is running. Setting it up is in
[setup.md](setup.md).

## Getting started on a computer

Open Darts S.A.M and choose whether to share anonymous games. This is
independent of an online account and email preferences. Enter a player
name and country, then choose **Set up a camera** or **Start 15-dart practice**.
You can also take a tour or tap the demo board without saving scores.

1. Choose **USB camera** for webcams plugged into the computer, or **Phone
   or network camera** for a camera with a local network address.
2. Remove the darts, check each picture shows the whole board and use
   **Find the board**. Check that the green lines match the wires.
3. Choose **Start 15-dart practice**. Check the score as you throw and
   use **Undo** to correct mistakes.

If a camera needs attention when the desktop app starts, the guide opens
again. **Not now** skips it for this session. Choosing manual scoring
keeps setup from opening automatically. You can open **Cameras** later.

## Optional emails on the hosted site

Choose **Email preferences** during signup or in **Settings → Account**.
Select the topics you want, enter a contact address and enter the eight-digit
code sent there. Both topics start off. To stop, clear both boxes and save.
To switch addresses, remove the old one first, then confirm the new one.

## Players, history and stats

Players, settings, finished games and **every dart thrown** are saved by the
server in one database file, `data/dartssam.db` (SQLite, created on first
run). The app saves each change on the device first and then sends it to the
server, so nothing is lost if the server is unreachable (see "Working offline"
in [setup.md](setup.md#working-offline-needs-https)). On the hosted site each
account has a database of its own instead.

- **Players:** add them on the home screen, or under **Settings › Players and
  darts**, where each player has a card: tap it to rename them, look after
  their darts or remove them. Then tap who is playing in
  throwing order. With two or more playing, Start (and Play again) asks who
  throws first: **Closest to bull** (one dart each at the bull, taken out
  before the next player throws; the nearest starts, and players who are level
  throw again) or **Random**. Removing a player only hides them:
  their throws are kept, and adding the same name again brings them back.
- **Playing the computer:** in X01, **Bot** is one more player to tap. Once it
  is playing, **Bot level** sets how good it is, from 1 (averages about 18,
  and hits a double with about 1 dart in 12) to 15 (averages about 110 and
  hits 80% of its doubles). Once you have thrown some X01 the menu shows your
  own average, and the level is set to the first one that averages as much as
  you or more (on 40, the level that averages 44). Change the level and it
  stays where you put it; **Use level …** goes back to the suggested one. It
  throws by itself when its turn comes, a dart at
  a time, and each dart is shown landing on the board (**Settings › In a
  game** switches that off). While it throws, nothing at the real board is
  scored, so your darts can come out. Undo takes back your last dart, along
  with anything the bot has thrown since. Each level's games are kept like a
  player's, but bots are not listed with the players.
- **Darts:** add each set you own to your card under **Settings › Players,
  darts and boards**, pick which you
  are throwing on the Play screen, and see how much each set has been thrown
  and its stats on their own. **More details** on a set keeps its brand,
  tungsten, barrel shape, grip, shaft, flight and a note. Under **Stats ›
  Games** the sets are side by side: 3-dart average and checkout rate (X01) and
  trebles hit. A figure says "not yet" until the set has enough darts behind
  it (300 for the average and trebles, 50 at a double for checkouts), and
  nothing picks a "best" set.
- **Boards:** **Settings › Players, darts and boards** lists your boards under
  the players, each with its brand, model, the year it was bought and a note.
  One is **on the wall**, and every game started is played on it. When you swap
  boards, add the new one and **Put on the wall**: say the day it went up, and
  the games since then move to it. **Played on it before a date** moves every
  game from before that day to an older board. With two boards or more,
  **Stats** has a **Board** picker beside **Darts** (both can be picked), and
  **Stats › Games** puts the boards side by side the way it does the sets,
  with the same "not yet" until a board has enough darts.
- **Achievements:** a first game of each kind, a first 180, a 170 finish and
  the like are shown and called as they happen, and listed for each player
  under **Stats › Achievements** with the game each was earned in. They are
  worked out from the games on record, never stored: a game that is thrown
  away takes what was earned in it with it. **Settings › In a game** turns
  the showing off.
- **Stats:** **Stats** has a page for all games together and one for
  each game type, with that game's own averages (X01 and Count Up: 3-dart
  average; Cricket: marks per round; Around the Clock: hit rate and darts to
  finish; 121 Checkout: checkout rate; the other training games have their own
  figures too, such as Bob's 27 score or Segment Training points per dart) and a heat map of where the darts
  landed on the board.
- **X01 in depth:** the X01 page has the figures the PDC publishes for its
  matches: three-dart and first-nine averages, 180s / 140+ / 100+ / 60+,
  checkout rate (checkouts per dart thrown at a double), highest and 100+
  checkouts, legs won with and against the throw, best leg and darts per leg.
  A match of several legs counts leg by leg.
- **Opening a figure up:** anything marked with a › can be tapped to see what
  it was counted from, and each line of that can be tapped again. **140+**
  lists every visit of 140 or more with when it was thrown, the darts and what
  it left; tapping one shows the whole leg's scoresheet with that visit
  marked. **Checkout rate** opens into each double (hit / darts at it) and
  then the visits behind it; the averages open into a list of legs; the darts
  figures into how often each number was hit; a line under **Games** into
  those games and their scoresheets, for every game type. Tap a column
  heading to sort by it. A visit typed in as one number has no single darts,
  so it counts towards scores and averages but not doubles or numbers hit.
- **Addresses and the back button:** every screen has an address, so the
  browser's or phone's back button goes back a screen and a reload stays where
  it was. A game's address is its kind and its id, `#/501/<id>` (X01 by its
  start score; `#/cricket/<id>` and so on for the others): the game itself
  while it is being played, its scoresheet once it is over. A game
  under **Stats** opens its scoresheet. The others are `#/`,
  `#/stats`, `#/cameras` and `#/settings`.
- **Match time:** a clock runs in the top bar from "Game on" to the winning
  dart. The time is saved with the finished game, and the stats show the
  average, quickest and total time for each game type. **Time played** on a
  player's stats adds up every game they threw in, a game quit part-way and
  kept counting up to its last dart.

## Career

Open **Career** from the **Modes** tab on the menu. It plays X01 against
computer pros, one career for each player.

- **Tiers:** five, from Pub League to the World Championship. Each has its
  own pros, nearest your level, and you pick where to start.
- **A season:** a short league against different pros, then a knockout cup.
  You never meet the same pro twice in one season: the cup is drawn from pros
  you did not play in the league.
- **Points:** every league and cup match earns points, more for a win and a
  cup final win the most. They count towards the Order of Merit.
- **Promotion:** win your tier's cup, or reach its promotion points, and the
  next tier opens; you choose to step up when the season ends. When you do,
  your points become the higher of what you had and that tier's starting
  points, so nobody loses what they earned. You can also stay and play another
  season in the tier you are in.
- **The career screen:** **Tour** shows your next match, the cup draw and your
  progress towards promotion; **Rankings** is the Order of Merit; **Trophies** holds your
  trophy cabinet and your last matches; **Settings** turns the pub or arena
  noise, the crowd, the opponents' back-chat (and whether it is spoken
  aloud) and their coughing on and off, and plays a sample of each accent.
- **In a match:** **Undo** takes back a winning dart and the career result
  with it. Quitting asks first; a quit match is not counted in the career.
  At the end, **Back to Career** returns to the tour.
- **Starting again:** **Reset career** on the career screen (tap it twice)
  wipes that player's career. Signed in, a career is kept with your account
  and follows you to your other devices.

## Cameras finding the board again

With cameras on the computer, each lined-up camera finds the board again by itself
whenever the server starts, if no darts are in the board; one that can't keeps its
old line-up. Turn it off with **Auto-calibrate on start** on the Cameras screen.
**Find the board on all** shows prominently only when a camera needs lining up or looks
knocked; otherwise a smaller **Recalibrate all cameras** button asks first.

If a camera on the computer looks moved, darts it sees are not counted straight away. They
show greyed in the visit with **Count** and **Remove** under each, and a line says the camera
may have moved. When the camera reads still again (or you line it up) they are counted, in
the order they landed. A take-out waits until you have dealt with them.

## Scoring with your phone's camera (Beta)

On the hosted site a phone can score by itself with its own camera, with no
computer and nothing to install. Open **Cameras** and press **Use this Device
Camera**, stand the phone to one side of the board (about level with it, with
the whole board in the picture), take the darts out, press **Find the board**
and tap the 20. The first time it downloads about 27 MB; after that it starts
in a few seconds, even with no network.

It is in **Beta**: one camera can't be as sure as two or three, so it gets some
darts wrong. When it isn't sure, it asks **Which bed?** with its best guesses
and how likely each is; pick one, or **Somewhere else** and tap the board. After
a dart it was sure of, **Change** shows for a few seconds to put it right. Tap the
board preview to focus, use **Focus lock** / **Exposure lock** where your browser
supports them, and turn on **Mount lock** once lined up so you don't knock the
phone; pair it with the **voice caller** or **TV view** on a second screen for
hands-free play. See
[Phone camera (Beta): mount setup & hands-free play](setup.md#phone-camera-beta-mount-setup--hands-free-play)
for tripod placement, lighting and multi-device tips. If the phone gets moved it
pauses and realigns once the board is empty (or asks you to find the board again).
Everything is worked out on the phone; no pictures are sent anywhere, except when
you tap **Report** in a game: that sends the camera's last few pictures to your
account, to help put it right.

## When a dart is scored wrongly

Use **Undo** and tap the board where the dart really is. If the cameras got it
wrong, tap **Report** in the game's top bar straight away, before pulling the
darts: the server saves what each camera saw, and the app then shows each
camera's picture marked up and asks what the dart should have been.
[How a dart is found](detection.md#when-a-dart-is-scored-wrongly) says what is
in a report and how to run the detection over it again.

Things the cameras don't do yet:

- A dart only one camera can see (hidden behind earlier darts from the
  others) is not scored: enter it by tapping the board.
- Bounce-outs are not detected (press Miss).

And about the rest:

- Stats count every dart saved, those of a game still in progress included. **Quit
  game** asks if you are sure and offers to save your results: left ticked, the
  darts thrown stay in your stats; unticked, the game is thrown away, darts and
  all.
- X01 is double out; its checkout hints follow the standard published chart.
- With **Sound** on (Settings › In a game; off to begin with), scores are called
  in the device's own voice: each visit's total, and each dart as well if **Call
  each dart** is on. A device with no voice (most Linux PCs) stays quiet. Pick
  the voice under **Voice** (British English ones come first when the app is in
  English) and tap **Test this voice** to hear it.

## Settings > Online account

On a computer running it at home, **Settings > Online account** connects it to your
account on the online site, with or without a camera. Press **Connect to your
account**. It shows a code and an **Open** button: press it and the site opens with
the code filled in (sign in there if asked), says that this computer and your account
will share all their players, games and darts, and waits for you to press **Connect**.
Or type the code yourself on the site's **Cameras** screen, on any device. A sheet then
says what happens: every player on this computer, with their names, games, darts,
country flags and boards, is copied to your online account, and your account's
players come here. Each player here has a row: pick the **Account holder** (your
account's own player; they take your account's name, and an account still called
**Player** takes theirs instead) and, for the others, which player on the account
they are. Players with the same name start paired; set one to **New on the account**
to keep them apart. Computer players are paired with the account's of the same
level. The games already played go up too. The section then shows that every player
syncs and when it last did; **Change** opens the sheet again, and **Disconnect**
stops it, leaving both copies where they are.

While it syncs, games you play at home show up in your account and games in your
account show up at home, usually within a minute while both are online. In the
copy on the other side, anyone in a game who is not a player here shows as
**Opponent** (**Opponent 2** and so on) or **Computer**, with their scores; they are
not added to your list of players. Deleting a game on one side deletes it on the
other.

## Backing up

Copy the database file. From a Linux computer running it from the code, to your laptop:

```bash
scp me@my-computer.local:dartssam/data/dartssam.db dartssam-backup.db
```

The desktop apps keep theirs in their data folder ([setup.md](setup.md#3-or-the-desktop-app)
says where). If you have an older copy from when the app was called OmniSam or
DartsOmni, its `data/omnisam.db` (or `data/dartsomni.db`) is renamed to
`data/dartssam.db` the first time the new version starts, so nothing is lost.

The tables are described at the top of `server/db.py`. To look inside:
`sqlite3 data/dartssam.db` then, for example, `SELECT * FROM throws LIMIT 20;`.
