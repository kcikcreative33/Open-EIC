# Open EIC

![License: free to use](https://img.shields.io/badge/license-free%20to%20use-2f81f7)

Plan a show's fiber: the runs, where they go, what plugs into each end, and
which strand carries what. Strands are assigned for you and printed as a
fiber diagram and a strand-by-strand patch sheet in the TIA-598 colour code
(1 Blue, 2 Orange, 3 Green, 4 Brown, 5 Slate, 6 White, 7 Red, 8 Black,
9 Yellow, 10 Violet, 11 Rose, 12 Aqua; past 12 the colours repeat with a
black tracer). Anyone on the same network can open a live, read-only phone
view and see the patch from whichever end they are standing at.

## Run it

Needs Node.js 18 or newer, nothing else (no `npm install`).

- Double-click **Open EIC.command**, or
- `npm start` and open http://localhost:8640

The menu bar shows the phone-view address on your network
(`http://<this-computer>:8640/view`). Editing works only on the computer
running the planner; other devices can look but not change anything
(`OFP_ALLOW_REMOTE_EDIT=1 npm start` lifts that). `PORT=9000 npm start`
picks another port. Projects are saved as JSON in `data/projects`;
deleted ones move to `data/trash`.

## Hosting it with a login (Railway, or any server)

The same code runs two ways. On your Mac or a show network it needs no login,
as above. Set environment variables and it becomes a private website:

| Variable | What it does |
| --- | --- |
| `OFP_ADMIN_PASSWORD` | Turns login on. This password can do everything, plus see the activity log and manage patch links at `/admin`. |
| `OFP_CREW_PASSWORD` | Optional second password for crew: edit shows, but no log or access page. |
| `OFP_SESSION_SECRET` | Optional extra secret for the login cookies. |
| `OFP_DATA` | Where shows are kept (a Railway volume, e.g. `/data`). |
| `OFP_PUBLIC_URL` | The site's address, e.g. `https://fiber.kcikcreative.com`. Used for links and QR codes. |
| `OFP_TRUST_PROXY=1` | Behind Railway/another proxy: use the real visitor address. The Dockerfile sets this. |

Everyone enters a name with the password, and the name goes in the activity
log (`/admin`, saved in `data/logs`) next to what they changed. Changing
`OFP_ADMIN_PASSWORD` or `OFP_CREW_PASSWORD` signs that login out everywhere.

**Patch links.** In `/admin` > Patch access, turn on a show to get a password.
The link `/p/<show>` plus that password lets a phone patch that one show and
nothing else. Make a new password (or turn it off) to end access; do it for
each show. The activity log also works without login, for debugging.

**Passwords** can be changed from `/admin` > Logins (admin, crew), and
patch passwords per show. A password set there replaces the environment
variable; changing one signs that login out everywhere. Passwords need 8+
characters. Hardening matches the LED calculator site: Secure/HttpOnly
cookies, security headers and a content policy, scrypt hashing, login
limits (5 misses per address per login and 20 per address per 15 minutes),
and `OFP_SESSION_SECRET` is required when `NODE_ENV=production`.

The `Dockerfile` and `railway.json` deploy it; a push to `main` redeploys the site.

## Mac app

`mac/build.sh` builds **dist/Open EIC.app**: a native Mac window around the
planner, with this Mac's Node bundled inside so it runs on its own. Opening
it starts the planner and its phone view; quitting stops both. Projects live
in `~/Library/Application Support/Open EIC` (File › Show Projects Folder).
View › Copy Phone View Link gives the address to open on a phone.

## How it works

1. **Locations** – Truck, Camera shed, FOH, Stage left…
2. **Fiber cables** – type (TAC, MTP/MPO, SMPTE 311M hybrid, opticalCON
   DUO / QUAD / MTP, expanded beam, TFOCA-II, breakout, distribution, patch
   cord, other), strand count, single mode / multimode and grade (OS2, OM4…),
   connector at each end, length, and the two locations it runs between.
   Mark any strand bad here or by clicking it on the strand map.
3. **Channels** – each signal on a fiber. Pick its type (SDI, SDI
   transceiver, SFP, BiDi SFP, QSFP, network, Dante, MADI, intercom, camera,
   LED processor, KVM, tally…), which sets how many strands it takes and how
   they run, then pick the fiber it rides. It takes the first free, good
   strands on that fiber (a pair starts on an odd strand) and keeps them.
   Name what it plugs into at each end of the fiber, and the port.

4. **Name the ends** – each channel names what it plugs into at each end
   of the fiber, and the port. Strands are handed out per fiber, so adding
   another fiber between two locations gives you more room.

Drag a channel onto another on the diagram or the strand map to swap their
strands, or onto a spare strand on the strand map to move it there. Marking
a strand bad moves only the channel on it. "Re-pack every fiber" lays every
fiber out again from strand 1 in channel order. A duplex pair transmits on
its odd strand at the fiber's A end, so at the far end it is listed the
other way round (TX/RX flip between ends).

## Node graph (the main screen)

The app opens on one big node graph, drawn the way the Fiber Plan tab in LED
Raster Designer draws it. The paperwork (diagram sheets, strand map, issues) is
unchanged: **VIEW PAPERWORK** (top right, beside PRINT / PDF) switches to it, and **NODE GRAPH**
(or key **4**) comes back.

- Each location is a dashed zone. Drag its title bar to put it where it sits on a map, pull its corner to resize it; its devices move with it. Every device a signal plugs
  into stands in its location's zone with a dot for each port.
- Every fiber is a white box you can drag anywhere. A coloured dot sits on both
  edges for each strand in use (bad strands in red); the **N spare** pill under
  it shows every strand. Wires run from port to strand in the strand's colour.
- Drag a port dot onto a fiber to put its signal there (the first free strands
  are picked), or onto one exact strand dot. Drag a strand dot onto a port to
  move that signal. The fiber has to reach the device's location.
- Click a fiber to see it in the panel on the right, double-click it for the
  fiber actions, click a wire or port for its strand picker, double-click a
  device to edit it. Drag a free strand onto empty canvas to start Add signal.
- Left panel: **+ ADD FIBER** (TAC 4 / 8 / 12 / 24), Add signal, Locations,
  Fibers, Show info, Undo / Redo, Reset layout. The drawing uses the same paper
  style as the sheets: white device boxes, grey port pills, cable pills, black lines.
- **Paper size** (Show info): Letter, Tabloid 17 × 11, ARCH C 24 × 18, ARCH D 36 × 24, A4 or A3,
  the sizes LED Raster Designer offers. Type prints the same size on every sheet, so a bigger
  sheet holds more: more strands to a diagram sheet and more fibers to a strand map page.
- **LOOK** (left panel) flips between the dark canvas with strand-coloured wires
  (the default) and the white paper look of the sheets with black wires.
- **Barrels** that join one fiber's strand to another's show inside their location as BARREL pills, the incoming strand on the left and the outgoing one on the right, with the strand-coloured wires passing through.
- **Pick several things** by dragging a box on empty canvas (Shift adds to the picks, Esc clears). A bar appears with align left / center / right, top / middle / bottom, and distribute across / down. Dragging any picked thing moves them all.
- **Rename a port** by double-clicking its name on a device (Enter saves, Esc cancels).
- **Signal label**: the green + on each port is the same field as on the paperwork: type what feeds it or where it goes and it shows on both.
- **Add signals**: ADD SIGNALS (or + SIGNALS on a location) adds a set of ports at one place, so many of each kind (TX, RX, Net A/B...). They wait unpatched on the device there, and on the paperwork's Not assigned sheet.
- **Patch by dragging or clicking**: drag an unpatched port onto a fiber, or onto a port or location elsewhere and the route is found, through barrels if it has to. Or click the port, click a fiber for each hop, then the port or location it goes to (Esc cancels). A TX goes only to an RX, an A only to a B, and both must be the same kind; dropped on a location, it takes the next free port there that fits.
- **Pan** by holding Space and dragging.
- **Zoom** with the − / + / FIT / 1:1 buttons at the bottom right, or Ctrl/⌘ + scroll
  (a trackpad pinch) anchored at the pointer. FIT shows the whole graph.
- Where you drag things is remembered per show in this browser.

The graph reads and edits the same locations, fibers and signals as the
paperwork, so the sheets, Patch mode and the phone view always agree with it.

## Patch mode

The green **PATCH MODE** button (or P) asks **which fiber**, then **which end you're at**, with big buttons, then steps through that end's patches one at a time: the strand colours, the device, port and connector at your end, and where it goes at the far end. **Patched ✓** (or Enter) checks off your end and moves on; Back / Skip move without marking, Undo ✓ takes a mark back. Each end of a channel is checked off on its own, so one person at each end can patch the same fiber at once and see the other side's checks as they land.

Type the **input signal** (at the sending end) or **output destination** (at the receiving end) if you like; they print next to the ports. Patched ends turn green with a ✓ on their own side of the diagram, strand map, printout and phone view, and each fiber's label counts them ("3/4 ends patched", "✓ all patched").

**📱 Phone** in Patch mode shows a QR code to `/patch` on your network: the same fiber → end → patch flow on a phone. Phones may only check off patches and type those two notes; every other change still needs the computer running Open EIC. The QR code is drawn locally (bundled [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator), MIT), so it works on a show network with no internet.

## Barrels

A barrel can go on either end of any channel (**Barrel at …** in the
channel editor: pick the connector on its out side; ST on one side and LC
on the other is a hybrid barrel). Add a **Converter** on the same end and
it prints as the jumper from the barrel to the gear ("ST–ST barrel → ST→LC
jumper"). **Barrel through to** couples the end to another channel at the
same place, so a line runs on: FOH to the truck on one fiber, barreled
there onto the fiber out to SR. Each strand meets the one that carries it
on (TX into the strand that sends onward), and the line keeps its devices
end to end. Every location's barrels sit on a barrel panel numbered B1,
B2…; the fiber sheet shows **BARREL PANEL** at a coupled end, and each
location with barrels gets a **Barrels** sheet listing them. Patch mode
says it plainly: "Barrel **TAC 12 FOH** Fiber **3** (green) to
**TAC24 Red** Fiber **1** (blue)", and patching a barrel checks off both
fibers' ends.

## Show only connected

Untick **Show only connected** above the diagram and every strand of every
fiber shows, free ones as spare rows (bad ones crossed out). Click a free
strand to add a channel right there.

## Breakouts share a sheet

Fibers that fan out from one location to several places are drawn together on one sheet while they fit (see Sheet layout below): the shared location on the left, one bubble per fiber, each far device on the right.

## One of each A/B pair

Connecting two devices ticks only one end of each A/B pair to start: Network A but not Network B, Audio A but not Audio B. The other one is still listed in the Connect window, unticked, so you can add it whenever it's needed.

## Saving, undo and shortcuts

Every change saves itself about a quarter second later; the menu bar shows "Saving…" then "✓ Saved" (or "Not saved" if the server can't be reached). Undo and Redo in the menu bar, or ⌘Z and ⇧⌘Z (Ctrl+Z and Ctrl+Y on Windows/Linux), step back through the last 100 changes. Changes less than a moment apart, such as typing a name, undo together. Inside a text box, ⌘Z undoes the typing instead.

| Key | Does |
| --- | --- |
| ⌘Z / ⇧⌘Z | Undo / redo |
| ⌘S | Save now |
| ⌘P | Print / PDF |
| 1 2 3 | Diagram, Strand map, Issues |
| D | Place a device |
| C | Connect two devices |
| R | Add a single run |
| ? | Show the shortcuts |
| Esc | Close a window or popup |

## Tests

`npm test`

## License

Open EIC is free to use for any lawful purpose, including paid
shows and productions, and anything you make with it is yours. It is
licensed under the Open EIC License, a source-available license
(the same terms as LED Raster Designer's); see [LICENSE](LICENSE) for the
full terms.

- You may not sell it, include it in paid software or a commercial
  product, or run it as a paid online service without a commercial
  license: open an issue on this repository.
- Forks are shared free, under the same license, say "Based on Open EIC", and use a different name.
- Third-party components keep their own licenses; see
  [THIRD-PARTY-NOTICES](THIRD-PARTY-NOTICES).

<!-- deploy test -->
<!-- deploy test 2 -->

## Sheet layout

Fibers that start at the same location share a sheet while they fit: one sheet holds 1 x 24-strand fiber, 2 x 12, 3 x 8, 4 x 6 or 8 x 4 (a size in between counts as the next size up, and a mix adds up: a 12 and two 6s fill one). A fiber bigger than 24 strands goes over several sheets of 24.

## Versions

Small changes are 0.8.x; the version lives in `package.json` and shows in the app's header.
