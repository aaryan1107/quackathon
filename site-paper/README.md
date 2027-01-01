# QuackLens website: the paper trail

A one-page static site. Open `index.html` through any web server, or put the folder on a static host. All paths are relative, so it also works from a subfolder. There is no build step, no library and no outside request.

Local preview: `python3 -m http.server 4183 --bind 127.0.0.1`, then open http://127.0.0.1:4183.

## Files

- `index.html`: all text. The page can be read without JavaScript.
- `style.css`: layout and colours. `--pw` is the paper width, and it sets the scale: 720 tokens for each paper width of length.
- `torn.css`: the shape of the tear, used by both edges so that they match.
- `script.js`: the unrolling paper, the token counter, the printer, the tear and the copy button.
- `lens.js`: the reading lens (WebGL 2). Without WebGL 2, with reduced motion, or in a window under 420 px high, the page shows the full sheet and the strips instead.
- `roll-5504.svg` and `slip-1461.svg`: the two papers. Each has exactly one mark per token, 15 to a line, on the same line spacing.
- `fonts/`: Instrument Sans and Source Serif 4, with their licences.

- `numbers.css` and `numbers.js`: the architecture diagram, the measured numbers and the nine problems. Built by Gemini Neon through Antigravity, with the figures written and checked by Claude. Every figure comes from a report in `bench/`.

## Demo video

Search `index.html` for `DEMO VIDEO GOES HERE` and put the embed there.

## Colours

Green is the cutting mat, white is paper and near-black is hardware. Yellow only marks sentences that go to the agent. Rust only marks open questions.

If you change the text of the sample page, change it in both `index.html` and the `DOC` list in `lens.js`.

The navigation, footer, section grounds and transitions are in `polish.css`, `polish.js` and `grounds.css`. They were designed by Gemini Neon through Antigravity, with navbar.gallery and footer.design as references, and adjusted by Claude. Motion uses GSAP and ScrollTrigger 3.15.1, kept in `vendor/` under the [GSAP standard licence](https://gsap.com/standard-license).
