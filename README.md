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
3. **Devices** – what sits at each location: SFPs, BiDi SFPs, QSFP, switches,
   media converters, BNC/SDI converters, cameras, CCUs, audio converters,
   intercom, LED processors, KVM, routers, patch panels.
4. **Links** – each signal between two devices, with how many strands it
   groups (2 for a duplex SFP, 1 for a one-way SDI converter, 8 for QSFP SR4)
   and how they run (duplex, one way, BiDi).

Auto-assign walks the links in list order and gives each one free, good
strands on a cable between its two locations: a pair starts on an odd strand
(1/2, 3/4…), a group of four on 1, 5, 9… It never uses a bad strand, honours
a chosen cable and single/multimode-only devices, and keeps any link you
lock. A duplex pair transmits on its odd strand at the A end, so at the far
end it is listed the other way round (TX/RX flip between ends).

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
