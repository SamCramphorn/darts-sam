# When something goes wrong

Button names are as the app shows them in English. How everything normally works
is in [using.md](using.md); setting it up is in [setup.md](setup.md).

## A dart scored wrongly

1. Tap that dart in your visit and tap the board where it really landed (or choose **Miss** or **Remove**).
   **Undo** takes back the last dart. After the darts are pulled, use **Fix last visit**.
2. To help us find out why, press **View**, then **Report a dart**, *before* you pull the darts out.

If it keeps happening:

- **Cameras:** the green lines should sit on the wires, with the green 20 in the 20. If not, take the darts out,
  press **Find the board** and tap inside the 20.
- **Every score is on the wrong number:** the 20 was tapped in the wrong place, or a camera has moved. Do the same.
- Light the board evenly. Make sure each camera is in focus and sees the whole double ring.

## A dart was not scored

Tap it in on the board. Then check:

- **Was it straight after another player's turn?** With two or more players the app waits (4 seconds to start with)
  before counting the next player's darts. Change **Delay between turns** in **Settings › In game**.
- **Was the computer throwing?** Nothing on your board counts until it finishes.
- **"Please wait" or "Remove darts"?** The cameras are being lined up. Take the darts out and wait.
- **"Camera scoring is paused"?** Press **Resume**.
- **"Another device is scoring this board"?** Press **Take over** to score on this one.
- **Hidden behind another dart?** If only one camera can see it, it is not scored.
- **Greyed darts and "Camera may have moved"?** Press **Count** or **Remove** under each.
- **Bounce-out:** the app may ask **Bounce-out?** If it doesn't, press **Miss**.

## The turn doesn't move on, or nothing more is scored

Take all the darts out. If it is still stuck, open **Cameras** with the board empty and press **Board is empty now**.

## Camera not found, or "No picture"

- A camera showing **No picture**: check its cable, then press **Look again**.
- Still **Looking for a camera…**: unplug it and plug it into another USB port.
- Close other programs that use the camera (video calls, camera apps).
- **Mac:** allow it in **System Settings › Privacy & Security › Camera**.
- **Linux:** run `sudo usermod -aG video $USER`, then log out and back in.
- **Windows, first time:** open **Cameras** and choose **USB camera** to start the search.
- **Switched a camera off?** Press **+ Add a camera**, then **Use this camera** next to it.
- **Used a Target Omni before?** USB cameras are not looked for while it is connected. Press **Disconnect**.
- **Phone or network camera:** its app must be running, on the same Wi-Fi. Type the address it shows.

## "Couldn't find the board"

Take out all the darts. The whole double ring must be in the picture, evenly lit, on a red and green board. Press
**Try again**. If it still can't, press **Mark it by hand** and tap the four points it asks for.

## "Camera looks knocked" or "looks swapped"

Take the darts out and press **Line it up again**. For swapped, check each camera is in the USB port it was in before.
"Very low frame rate": put the cameras in separate USB ports rather than one hub.

## Scoring with your phone's camera (Beta)

- It needs the website (https); it is not offered from a home address starting `http://`.
- **"The camera isn't allowed":** allow the camera for this site in your browser's settings, then **Try again**.
- **"The camera is busy"** or **"The camera stopped":** close other camera apps and press **Try again**.
- **The first start is slow:** it downloads about 27 MB once.
- **It asks "Which bed?" a lot, or gets darts wrong:** one camera can't be as sure as three. Stand it to one side,
  level with the bull, light the board well, and don't move it.
- **The option is missing:** if a home computer is connected to your account, the Cameras screen shows its cameras.

## The app won't open on the computer

- **Windows:** "Windows protected your PC": click **More info**, then **Run anyway**.
- **Mac:** open **System Settings › Privacy & Security** and click **Open Anyway**.
- **Linux:** unpack it and run `./install.sh` in the folder.
- **"Darts S.A.M could not start":** something else may be using port 8000. Close it and try again. The details are
  in `DartsSAM.log` (on Linux, in the terminal window).

## My phone, tablet or TV can't reach the computer at home

- The computer must be on, with Darts S.A.M open (closing its window stops it), and both on the same home network.
- Type the computer's IP address with `:8000`, for example `http://192.168.1.20:8000`.
- **"Darts S.A.M doesn't answer to this address"** means you used a name it doesn't know. Use the IP address.

## Connecting your home computer to your account

1. On the computer: **Settings › Online account › Connect to your account**. It shows a 6-letter code.
2. Press **Open** next to it, or type the code under **Cameras** on the website. Press **Connect**.
3. Back on the computer, answer **Sync your players** and press **Save**. Games are not copied until you do.

- **"That code isn't right, or it has run out":** codes last 10 minutes. Get a new one.
- **"Your cameras' computer isn't connected":** check it is on, online and running Darts S.A.M.
- **Games not reaching your account:** under **Online account**, press **Choose who syncs** if it is there, and
  check **Last synced** and the computer's internet.

## Signing in

- **No code in your email:** check spam. You can ask again after a minute.
- **Code refused:** it lasts 15 minutes and allows 5 tries. Ask for a new one. An emailed link works once.
- **A sign-in button is missing or does nothing:** try without ad blockers, or use **Continue with email**.
- **Signed in but everything is empty:** you probably used a different way in. Google, Apple, Facebook and email
  each make their own account. Sign out and use the one you used first.

## Games or players are missing

- **Played without signing in?** Those games are only on that device and browser. Sign in there to save them.
- **Status shows "to sync" or "syncing"?** They are still on this device. Keep it online, and don't sign out, clear
  your browser's data or remove the app.
- **Status shows "this device's storage is full"?** Don't close the app. Get online, wait for syncing to finish, then free space.
- **Quit a game?** If **Save your results** was unticked, it was thrown away.
- **Removed a player?** Add them again with the same name and their darts come back.
- A game deleted on the website is deleted on the home computer too, and the other way round.

## Updates

The website updates itself when you are on the menu with no game open. The Mac and Windows apps update themselves.
On Linux, unpack the download and run `./install.sh` again.

## Still stuck?

Use **Settings › Send feedback** (shown when you are signed in, or sharing is on), or write to
**hello@dartssam.co.uk**. Say what you were doing, what you saw, and which device. Never send a password, a sign-in
or connection code, or your `config.json` file.
