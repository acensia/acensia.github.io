# Personal Profile Page

Static GitHub Pages profile for Junhyeok Choi. No build step.

## Files

- `index.html`: all content. News items, publications and CV rows are plain HTML lists.
- `styles.css`: design tokens at the top (`:root`), shared with the benchmark report under
  `/benchmark` (IBM Plex, the same ink, background and accent). Dark colors follow the
  visitor's system setting.
- `rollout.js`: the animated figure in Research interests. A toy robot replans toward a goal;
  dashed lines are imagined futures, the solid line is the executed path, orange ticks are the
  residual. Hovering one of the three interests brings its mark forward. It draws a single still
  frame for visitors who ask for reduced motion.
- `benchmark/`: short URL that redirects to the report in the `awesome-mani-benchmark` submodule.

## Still to fill in

- The CV link points to `#`. Add a PDF under `assets/` and link it.
- The Google Scholar link points to the Scholar home page. Replace it with the profile URL.

## Editing the research interests

Each interest is an `<article class="interest" data-mark="...">` in `index.html`. `data-mark` is
one of `imagine`, `act`, `measure` and ties the text to a mark in the figure, so keep the three
values if you reword them.

## Local preview

```sh
git submodule update --init   # only needed for /benchmark
python3 -m http.server 8000
```

Then open http://localhost:8000.
