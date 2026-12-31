# Website

A static page about QuackLens, with no build step. To see it, run `python3 -m http.server 4180` in this folder and open http://localhost:4180.

The numbers come from [bench/real/README.md](../bench/real/README.md), and the example is the workbench's "Two pasted sources, offline". Change them here when they change there. The place for the demo video is marked with a comment in `index.html`.

`duck.js` holds the drawing of the duck in two poses. `water.js` draws the moving words. `script.js` runs the scenes that follow the scroll position, the question picker and the copy button. With reduced motion, or without JavaScript, every scene is a still picture and all text stays readable.

Built by Claude Opus, with two details from a second version by Gemini Neon. The fonts are Instrument Sans and Source Serif 4, under the SIL Open Font License in `fonts/`.
