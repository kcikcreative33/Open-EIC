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

4. **Devices** – place your gear at a location: a single channel (an AJA
   FiDO, a BiDi SFP, a generic SDI ST or LC module) or a fiber group of ports
   (a camera shed or rack panel, built in the order its panel reads: say
   TX 1, RX 1 … TX 4, RX 4 (12G-SDI), Audio A and B on audio-over-fiber
   units, Network A and B on BiDi SFPs behind an ST panel, and camera units).
   **Device library** in the menu bar browses them by maker and category
   and builds your own: name, maker, model, category, single or multimode,
   and each port's signal, way (TX out of the device, RX in, BiDi, or a
   duplex pair), panel connector and the gear's connector behind it. BiDi
   optics and converters come in pairs, so a BiDi port is an **A** or a
   **B** end, read from its name ("NET B 2" is a B end). A BiDi SFP or
   audio-over-fiber port is always BiDi, so pick the signal and the rest
   follows. SDI ports can be 12G-SDI or 3G-SDI: a run is named by its
   slower end, so it reads 12G-SDI only when both ends are 12G (a 3G truck
   to a 12G shed is 3G-SDI). Built in: the SDI Box 12G and SDI Box 3G, 8 ×
   SDI each way on ST. The library lives in `data/library.json`.
5. **Runs** – **Connect devices** joins a device to its twin at another
   location: each TX meets the matching RX, and a BiDi A end meets a B end
   (one shed's Network A meets the other shed's Network B). Every BiDi end
   is marked A or B on the drawing and the strand map, and a run with an A
   at both ends is flagged in Issues.
   **Single run** adds one add-on run either way, to a device port or to an
   open end (a patch, the truck).
6. **The fiber is added for you** – one fiber per pair of locations, sized
   to the strands the runs need (an 18-strand shed to its twin is a 24), its ends
   the connector most ports use (ST, LC…), a converter noted where a port
   differs. Strands are numbered device by device: TX first, then RX, then
   BiDi, then pairs on odd strands, each device starting on a fresh pair,
   and a run keeps its strands when others are added. Add your own fiber
   between two locations and the runs use it instead; if it's full it says
   so rather than splitting.

Drag a channel onto another on the diagram or the strand map to swap their
strands, or onto a spare strand on the strand map to move it there. Marking
a strand bad moves only the channel on it. "Re-pack every fiber" lays every
fiber out again from strand 1 in channel order. A duplex pair transmits on
its odd strand at the fiber's A end, so at the far end it is listed the
other way round (TX/RX flip between ends).

## NovaStar LED

The library has the NovaStar H5 (three H_16xRJ45+2xfiber sending cards, Card 1–3 OPT 1–2) and H9 (five of those cards), and the CVT4K-S (OPT 1–2, with OPT 3–4 as their backups) and CVT10-S (OPT 1, OPT 2 backup) fiber converters. Every OPT holds a BiDi SFP on one LC strand: the H5/H9 take the purple B end, the CVTs the blue A end. Connecting an H5 to a CVT pairs Card 1 OPT 1 with OPT 1 and Card 1 OPT 2 with OPT 2; backup ports start unticked. Delete the OPT ports of cards that aren't fitted.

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

Short fibers (12 strands or fewer) that fan out from one device to several places, like an H9 feeding CVTs at SL, Upstage and SR, are drawn together on one sheet: the device on the left, one bubble per fiber, each far device on the right. Longer fibers keep a sheet per pair of places.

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
| L | Device library |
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
