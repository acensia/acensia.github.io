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
  There are no model or image files: everything is built in code. Without WebGL 2 the overlay is
  not added and the Research interests scene draws its own 2D arm. Reduced motion gets a still
  scene. On a slow machine the overlay first drops resolution and shadows, then stops animating.
- `vendor/three/`: three.js 0.169.0 and three addons (MIT, see `vendor/three/LICENSE`), loaded
  through the import map in `index.html`.
- `benchmark/`: short URL that redirects to the report in the `awesome-mani-benchmark` submodule.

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
