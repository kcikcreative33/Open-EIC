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

4. **Devices & racks** – the quicker way to fill a fiber. Open **Device
   library** to build your gear once: a single channel (a BiDi SFP, an SDI
   transmitter) or a rack of ports (the built-in **CV Shed**: 4 × 12G-SDI
   TX, 4 × RX, Network A and B on BiDi SFPs behind an ST panel, Audio A and
   B 2x2 analog, 3 × Multidyne HUT). Each port has its signal, which way it
   runs from the rack (TX out, RX in, BiDi, or a duplex pair), and its panel
   connector. Place devices in the show at a location, name the far end,
   tick them and **Apply fiber**. Strands are numbered TX first, then RX,
   then BiDi, then pairs on odd strands, each device starting on a fresh
   pair. If they don't fit it stops and says so; it only splits onto a
   second fiber you pick. The library lives in `data/library.json`.

Drag a channel onto another on the diagram or the strand map to swap their
strands, or onto a spare strand on the strand map to move it there. Marking
a strand bad moves only the channel on it. "Re-pack every fiber" lays every
fiber out again from strand 1 in channel order. A duplex pair transmits on
its odd strand at the fiber's A end, so at the far end it is listed the
other way round (TX/RX flip between ends).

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
