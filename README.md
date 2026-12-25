# Personal Profile Page

Static GitHub Pages profile for Junhyeok Choi. No build step.

## Files

- `index.html`: all content. News items, publications and CV rows are plain HTML lists.
- `styles.css`: design tokens at the top (`:root`). One dark theme on a steel-plate wall: cyan for
  anything projected, gold for anything physical or selected.
- `workshop.js`: the scene in Research interests. A robot arm takes one of four cores from a tray
  and sets it on a projector pad, which projects a wireframe hologram for that research area.
  Selecting a card or a core in the tray changes the projection, and the hologram can be dragged
  to turn it. Left alone, the arm works through the four areas in turn. Visitors who ask for
  reduced motion get a still frame that switches at once. With scripts off the scene is hidden and
  the four cards remain.
- `factory/`: the WebGL overlay (three.js). A transparent canvas sits over the page with a camera
  set up so the page plane lines up with the page pixel for pixel, so 3D machinery can work on DOM
  elements. Arms on side rails weld the heading rules and drive bolts into the panels, following
  the viewport as it scrolls, and a floor arm carries the cores in the Research interests scene.
  - `kit.js`: procedural textures, materials, the reflection environment and the arm model.
  - `fx.js`: sparks, weld seams that cool, smoke, glows, bolts.
  - `main.js`: layout from the DOM, the arms' work cycle, the render loop.
  - `boot.js`: picks the level and loads the rest only when it is wanted.
  There are no model or image files: everything is built in code. Without WebGL 2 the overlay is
  not added and the Research interests scene draws its own 2D arm. Reduced motion gets a still
  scene.
- `vendor/three/`: three.js 0.169.0 and three addons (MIT, see `vendor/three/LICENSE`), loaded
  through the import map in `index.html`.
- `benchmark/`: short URL that redirects to the report in the `awesome-mani-benchmark` submodule.

## Effect levels

The FX switch at the top of the page sets how much runs. The choice is remembered in the browser;
`?fx=full`, `?fx=lite` or `?fx=off` in the address overrides it.

| Level | What runs | CPU, one core = 100% |
| --- | --- | --- |
| Full | Four arms, shadows, smoke and steam, 60 frames a second, up to 1.75x pixel density | about 45 to 60% |
| Lite | One arm a side working one at a time, no shadows or haze, 30 frames a second at 1x density, 10 while a seam only cools, nothing drawn while the arms rest. The hologram scene runs at about 20 frames a second | about 17 to 27% |
| Off | three.js is not downloaded (about 770 KB less). The hologram scene draws its 2D arm and holds still until it is used or hovered | about 1% |

The CPU figures are for the top of the page in headless Chromium at 1440x900 on a server with a
workstation GPU, summed over all browser processes. They are for comparing the levels, not a
prediction for a laptop.

Without a saved choice the level is guessed: Off when the browser asks to save data, Lite on
narrow or touch screens and on machines reporting four or fewer cores or 4 GB or less, Full
otherwise. A software-only renderer gets Off. If frames come too slowly the overlay steps down by
itself, Full to Lite and Lite to Off, without overwriting a saved choice.

## Still to fill in

- The CV link points to `#`. Add a PDF under `assets/` and link it.
- The Google Scholar link points to the Scholar home page. Replace it with the profile URL.

## Editing the research interests

Each interest is an `<article class="interest" data-tag="...">` in `index.html`, in the order of
the cores in the tray. `data-tag` is the short name shown at the top right of the scene.

The hologram for each card is a function in `workshop.js`, listed in `MODELS` in the same order:
`modelWorld`, `modelArm`, `modelTeam`, `modelReward`. Each one returns 3D line shapes in a unit
box. To add a fifth interest, add a card and a model function. With fewer models than cards the
models repeat.

## Local preview

```sh
git submodule update --init   # only needed for /benchmark
python3 -m http.server 8000
```

Then open http://localhost:8000.
