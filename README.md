# Guitar tuner

A minimal guitar tuner for iPhone. Standard tuning, works offline, and sound never leaves the phone.

Open https://achallansres.github.io/guitar-tuner/ in Safari, then Share > Add to Home Screen.

Run the pitch tests with `node test.mjs`.

The headstock is a 3D render. `art/headstock.py` rebuilds it with Blender; if you move a peg or string there, update `PEGS` and `WIRES` in `app.js` to match.

Tap a peg to hear its string and tune to it, or touch and strum the strings. The sounds are computed in `pluck.js`, not recorded; `player.js` plays them and `tunings.js` lists the tunings.
