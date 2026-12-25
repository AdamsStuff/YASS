# YASS: Yet Another Song Selector

YASS is a song browser for [YARG](https://yarg.in). It runs on the computer that hosts the
game and serves your song library to phones on the same network. Guests can sort, filter,
and search the library, see album art, play previews, and see which song is playing now.

YASS reads YARG's files and never writes to them. When you scan songs in YARG, every
connected phone updates automatically.

To see YASS without installing it, [try the demo](https://devprice.github.io/YASS/).

## Get started

Before you begin, scan your songs in YARG at least once.

1. From the [releases page](https://github.com/DevPrice/YASS/releases), download the file
   for your operating system: the `.exe` for Windows or the `.AppImage` for Linux.
1. Run the file on the computer that runs YARG. YASS has no installer and no window; its
   icon appears in the notification area.
1. Open the YASS popover. On Windows, click the icon. On Linux, right-click the icon, and
   then click **Settings…**.
1. On a phone that's on the same Wi-Fi network, scan the QR code in the popover, or enter
   the address shown there in a browser.

The Windows build isn't code-signed. If SmartScreen warns you, click **More info**, and
then click **Run anyway**.

On Linux, also do the following:

- Make the AppImage executable with `chmod +x`.
- On Ubuntu 24.04 or later, install `libfuse2`, or run the AppImage with
  `--appimage-extract-and-run`.
- For album art and previews, install ffmpeg with your package manager, and then restart
  the server.

If YASS doesn't find your songs, open the popover, expand **Settings**, and set **YARG data
folder** to the folder that contains `songcache.bin`.

### Run a party queue

This fork adds a party queue. Everyone picks a few songs, YASS mixes them so that turns go round
the room, and people join each other's songs with a tap.

1. On the computer that runs YARG, open YASS in a browser from the popover. It asks which
   instruments you have and how many of each. You can change this at any time from **Set up**.
1. Open the **TV screen** from the same page, on a TV or a spare laptop. It shows who's on, who's
   next, and a QR code for joining.
1. Guests scan the code, type their name, tap what they play, and pick 5 songs. After that, their
   phone opens to the list of upcoming songs. To join one, tap an empty bubble. Picking a song puts
   you on your usual instrument, and tapping another bubble under it switches. **Any instrument**
   puts you where the band is short.
1. To move someone, hold their name and drag it to another spot, in the same song or another one.
   Drop it on a person to swap them.
1. Start each song in YARG yourself. YASS can't do that for you, but it sees which song is
   playing, marks it in the queue, and takes it off when it ends. A song that stops before
   halfway goes back to its place in the queue, in case you restarted it. Starting another chart of
   the same song counts too.

A laptop is shared by everyone from the start, and a tablet is once you choose **Everyone shares
this screen** on it. It then asks who's joining each
time, and shows a code for anyone who'd rather use their phone.

To help guests get on your Wi-Fi, enter its name and password in **Set up**. The TV and shared laptop
then show a code that joins it. The password is stored as plain text in `wifi.json` in YASS's own
settings folder, and YASS only gives it to devices already on your network.

YASS keeps it even by itself:

- Songs go one per person per round. In each round, whoever has waited longest since their
  last pick goes first, so latecomers don't wait until the end.
- Each person can have 5 songs waiting, and gets another pick when one of theirs plays.
- Each person can hold the same instrument in 2 upcoming songs, besides their own picks.
- The TV and shared laptop name someone who hasn't played much beside each open spot.

You can change both numbers in **Set up** > **Keep it fair**. On the computer that runs YARG, you
can also drag songs up and down to change the order. While you're dragging one, a spot to remove it
appears at the bottom.

Anyone who can open the page can add or remove sign-ups. Only that computer can change the order.

### Guests who aren't on your network

If you run your own tunnel or reverse proxy to YASS, enter its address in **Settings** >
**Public address** (or set `YASS_PUBLIC_URL`). The QR code then shows that address, and
the LAN addresses stay under **other addresses**. The address must start with `https://`
or `http://`.

**Experimental: who's up next, on top of YARG.** Turn it on in the tray app's settings and pick a
corner. It shows between songs and hides while one plays, and <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Y</kbd>
shows or hides it. YARG has to be in a window or borderless full screen.

The setting only changes what the popover displays. YASS doesn't open, forward, or check
anything because of it; the tunnel or proxy is yours to run. For example, a temporary
Cloudflare tunnel:

```bash
npx cloudflared tunnel --url http://<LAN IP>:<port>
```

Point the tunnel at the LAN address shown in the popover, not at `localhost`. YASS treats a
loopback connection that has no proxy headers as the host itself, so a tunnel that connects
over loopback could give every guest the host-only settings.

Anyone who has the public address can browse your library, play previews, and change the party
queue.

## Build from source

You need Node.js 20 or later, or Node.js 22 or later to run the tests.

```bash
git clone --recurse-submodules https://github.com/DevPrice/YASS.git
cd YASS
npm install
npm run dev
```

The `vendor/opensource` submodule is required. If you cloned without it, run
`git submodule update --init`.

The following commands are the most common:

| Command | Description |
|---|---|
| `npm run dev` | Runs the client on port 5173 and the API on port 4321. |
| `npm test` | Runs the tests. |
| `npm run build` then `npm start` | Builds and runs the server at `http://localhost:4321`. |
| `npm run dist` | Packages the tray app for your platform into `dist/`. |

## License

YASS is in the public domain under [the Unlicense](LICENSE). Some bundled third-party
material has its own license; see [Third-party notices](THIRD-PARTY-NOTICES.md).

YASS is unofficial and isn't affiliated with YARC, Harmonix, Activision, or Epic Games.
