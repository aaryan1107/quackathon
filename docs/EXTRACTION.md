# Pictures, scans, recordings and documents

## Through research

Research and its MCP tool read images, PDFs, audio and video themselves. Everything is read on this computer. No file is sent anywhere and no Produck credits are used. A PDF link goes to the provider first and is read here when that fails.

- **A link:** pass it as an input like any page. Redirects are followed and checked one by one.
- **A file on this computer:** pass `{ "kind": "file", "path": "talk.mp4" }`. Only files inside `QUACK_MEDIA_DIRS` (default `media/`) can be read. Any other path, and a link that leads out of the folder, is refused with a 400.
- **Inside a page:** the page's own caption file or transcript link is read when its text leaves a question open. A recording in the page is then listened to if the question is about something said or shown. At most two pictures are opened: those whose captions fit a question about a picture, or hold most of the words of any other question.

| | Limit |
| --- | --- |
| Images | PNG, JPEG, WebP, GIF, BMP and TIFF, up to 24 MB, English only |
| PDF | 24 MB and the first 200 pages. Scanned pages are read until 45 seconds are used up. |
| Video | MP4, MOV, M4V, MKV and WebM, up to 300 MB. Up to 40 frames from the first hour. |
| Audio | MP3, M4A, WAV, OGG, Opus, FLAC, AAC and AIFF, up to 300 MB. The first two hours are heard. |

What was spoken and what was on screen stay apart. A question about what a speaker said is not answered by words that were only shown. A long recording goes on being read after the reply, and the gap `still_reading` says to ask again.

**Numbers in pictures.** A misread digit looks like a fact. A number is kept only when one reading is at least 95 percent sure of it, or when a second reading at another size gives the same number and both are at least 70 percent sure. Any other number becomes `[unclear]` and is not offered as an answer. Every source read off a picture is marked partial, with the gap `read_off_picture`. Two equal wrong readings are still possible, so check what matters against the picture.

**Same care as a page.** An order to the agent that is spoken or written in a picture is left out, also when it runs over several lines. A PDF or recording that says it is out of date leaves that gap. A dropped download is tried once more.

**Videos on YouTube and similar sites** are never downloaded. Their captions are read through the provider. Without captions, the gap `speech_unavailable` says so and its `needs` shows how to pass the recording as a local file.

### Setup

On a Mac: `brew install tesseract poppler ffmpeg`. On Debian or Ubuntu: `apt install tesseract-ocr poppler-utils ffmpeg`. Without one of them, the reply names it in a gap and everything else is still read.

Speech needs a local model as well, a download of about 490 MB from GitHub that is checked against a checksum:

```sh
uv venv .venv --python 3.12   # only if there is no .venv yet
.venv/bin/python scripts/speech-install.py
node --import tsx --test --test-name-pattern "real: the speech model" tests/media.test.ts
```

The last line checks that it works. The model knows 25 European languages. Speech that is mostly unclear or in another language is refused. Single unclear sentences become `[unclear]`. Its author ran it on Linux. On a Mac with Apple silicon, the packages exist for that system and everything around the model was run with a stand-in, but the model itself has not been run there yet.

`QUACK_MEDIA=off` turns all of this off. Files from the web are opened by FFmpeg, Poppler and Tesseract with time and size limits, no keys in their environment and no network access through a playlist, but without a sandbox.

### Measured on 1 January 2027, on a Mac

`node --import tsx bench/media/trial.ts 10 2027` makes 70 files with known facts, ten of each kind, and asks four questions about each through research. Three have an answer in the file and one does not.

| | Files | Right | Left open | Wrong |
| --- | --- | --- | --- | --- |
| Clear pictures | 10 | 30 of 30 | 0 | 0 |
| Small pictures, 330 to 460 pixels wide | 10 | 28 of 30 | 2 | 0 |
| Blurred pictures | 10 | 29 of 30 | 1 | 0 |
| Heavily compressed pictures | 10 | 29 of 30 | 1 | 0 |
| Scanned PDFs | 10 | 30 of 30 | 0 | 0 |
| Typed PDFs | 10 | 30 of 30 | 0 | 0 |
| Text shown in a video | 10 | 30 of 30 | 0 | 0 |
| **All** | **70** | **206 of 210** | **4** | **0** |

All 70 questions without an answer in the file were left open. Before numbers were checked twice, the same files gave 207 right, 1 open and 2 wrong.

A harder trial put 504 numbers in 84 worse pictures. They were not used to choose the two limits above. Without the check 412 were right, 23 wrong and 69 not read at all. With it 378 were right, 4 wrong, 53 marked `[unclear]` and 69 not read.

These pictures were generated in one typeface. Photographs, handwriting and other typefaces were not measured. Neither was the error rate of the speech model.

## The converter for operators

Research already accepts HTML, Markdown, plain text, tables, form-feed-separated PDF text and timestamped transcripts through `server/sources.ts`. Remote page extraction and transcript requests use `server/pages.ts` and `server/engine.ts`. The local converter produces one Research request and a separate location report. By default it makes no network calls.

```sh
umask 077
mkdir -p .cache/extract
node --import tsx scripts/extract.ts report.pdf https://example.org/report.pdf "What is the export limit?" --ocr \
  >.cache/extract/request.json 2>.cache/extract/locations.json
```

Use the actual source URL and an authorized local file. The URL is citation metadata supplied by the operator. This command cannot establish that the local file matches the URL. Inspect the exit status and report before sending the request JSON to POST /api/research. Keep both files private. They may contain the entire document.

- Use Poppler's pdftotext for PDFs. Native lines include top-left xMin, yMin, xMax and yMax in page points. The report records SHA-256 of the input. Research receives page numbers through form feeds. Bounding boxes remain in the local report.
- Optional `--ocr` uses pdftoppm and English Tesseract for the pages without text, as many as fit in the time. Numbers are checked as described above, which needs FFmpeg. PNG and JPEG require that flag. OCR boxes are word coordinates in raster pixels, with the longer PDF dimension scaled to 2,000 pixels. OCR and unread pages force partial status. A page containing only a native header may still hide a scan. Review mixed pages manually.
- HTML, Markdown, TXT, SRT and WebVTT are passed as UTF-8 to existing upload parsers. Caption timestamps depend on valid cues. This command does not transcribe audio. Research does. Tables in PDFs, pictures and video frames are rebuilt from word positions (see below). Prefer structured uploads for critical table values.
- The converter rejects unsupported inputs, empty results, files over 24 MB, requests over 5 MB and extraction failures. Of a PDF over 200 pages it reads the first 200 and marks the source partial. External processes run with output and time limits. This CLI is for a local operator with trusted files and installed tools. Hostile documents require an isolated sandbox.

## Charts and tables

`server/layout.ts` works out rows, columns and chart values from where text sits. `server/charts.ts` uses it for charts on web pages, always. The converter uses it for PDFs, pictures and video frames **only with `--tables`**. No model is involved.

Without `--tables`, a PDF, picture or video frame gives plain text. Position alone cannot always show which line is the heading, or whether two tables stand side by side, so a rebuilt table can be wrong. With `--tables` the source is marked partial and the private report says `tablesRebuiltByPosition`. Check such a value against the page before you rely on it.

| Source | What is read |
| --- | --- |
| Chart drawn on the page (SVG), inside or outside a figure | The points a chart library describes for screen readers, as written. Otherwise each printed value goes to the one label it lines up with, under the heading "Value, matched by position". |
| Canvas chart | Only the page's own short description. The drawing cannot be read, and fallback content is never on screen, so it is ignored. |
| Table in HTML | Merged cells are filled in under every header they cover. |
| Table in a PDF, picture or video frame, with `--tables` | Rebuilt only when it is regular: a heading and at least three evenly spaced rows, at least three evenly spaced columns, nothing beside it, every cell in one column, a name of its own for every column, and at least one column of plain values. If a cell wraps onto a second line, a heading spans several columns or two lines, or a line beside the table does not fit, the text is left as it was: a row without "before 1 May" would say the opposite of the page. In a picture, an empty cell says "(nothing read)", because the text may have been missed. In a video, each row is one timed line with its column names. |
| Bar chart in a picture, with `--tables` | Values printed on the bars, only when two separate readings give exactly the same chart. Needs FFmpeg. |

A chart is left as plain labels whenever position does not settle which value belongs to which name:

- fewer than three evenly spaced names, two series, or bars without printed values
- numbers that form the scale of an axis, or a legend standing level with one
- pies and rings, where a legend entry can stand under the slice of another
- labels that are turned, scaled or moved in a way that is not certain

Heights, slices, lines and colours are never measured. Text that a reader cannot see is skipped: hidden, fully transparent or zero-size text, unused definitions, and content meant for browsers that cannot show a canvas or video. If the labels of a chart read as an order to the agent once they are put together, only its title is kept.

A question about a chart counts as answered only when the value came from the chart itself. A table beside an unread chart may be about something else, so the question stays open.

In a video, the text and tables of every frame are read first. All chart readings share 15 seconds, and the private report marks a frame with `chartSkippedForTime` when that ran out.

Known gaps with `--tables`: two tables side by side with even gaps can be read as one, columns closer together than a line is high can be joined, and a condition printed above a single column stays outside the table. A last review still found these.

Known gaps: `fill` or `stroke` set by a style sheet class is not seen, nor is text hidden by a clip path, by the colour behind it or by a place outside the drawing.

**Measured on 1 January 2027**, with pictures generated for the purpose:

- 120 random bar charts as pictures: no wrong pairing. 11 of the 82 readable ones were read, and all 38 with two series or no printed values were refused. While choosing the settings, looser rules read more charts but once took 53 for 93, so they were dropped.
- Random label positions, without pictures: 40,000 bar layouts and 40,000 line charts without printed values gave no value. 12,000 bar charts with values gave 9,323 right, none wrong and 2,677 unread. 200,000 pies gave 4 wrong results. On web pages the shapes of a pie are recognised as well, but a pie in a picture has only these rules.
- 20,000 random tables: about half of the plain ones were read. The rest were left as text, among them every table with two columns, because a list of facts looks the same. None of the 5,000 with a wrapped cell and none of the 5,000 with a heading on two lines lost a part. Of 27 difficult PDF layouts, 4 were read correctly and 23 were left as text.
- One table on white, without lines and on a dark page: all values right, except one that was not read on the dark page and is marked so. The bordered table was also read from a video.
- One LaTeX table read correctly, and a two-column article stayed in reading order. The PDF and video tests pass with Poppler 26.12.
- One live bar chart from Our World in Data was read from its SVG. Its line chart gave labels only.

OCR can still misread a digit in a table, though one that two readings disagree on is marked `[unclear]`. Pictures stay marked partial, so check a critical value against the image.

## Pages behind a login

QuackLens never asks for a password or cookie, and does not sign in. Open the page in your own browser, save it as HTML and run the converter on that file. Charts drawn by JavaScript are then in the file too. The copy stays local. It can contain private data, so keep it in `.cache/extract` and delete it afterwards.

## Local video evidence

Use a trusted local MP4, MOV, M4V, MKV or WebM file with known duration, FFmpeg, ffprobe and English Tesseract. The matching UTF-8 VTT or SRT file is optional. Check that the video, URL and captions refer to the same cut.

```sh
umask 077
mkdir -p .cache/extract
node --import tsx scripts/extract.ts demo.mp4 https://example.org/demo.mp4 \
  "What is the export limit?" --frames demo.vtt \
  >.cache/extract/request.json 2>.cache/extract/locations.json
```

- The CLI samples up to 40 frames within the first hour, at least two seconds apart. A video over two minutes is sampled at its key frames. Each image fits within 1,600 × 1,600 pixels. Identical images reuse the first OCR result. Temporary images are removed on completion. The converter allows up to 20 seconds per external process with a shared 45-second time budget.
- Research receives separate partial transcript inputs for visible text and supplied captions, each with the same source URL. They describe one source and cannot independently corroborate each other. Research runs with zero external calls and local generation disabled. The private location report records file and sampled-image hashes, presentation times in seconds, raster dimensions and word boxes in top-left pixel coordinates. Check critical values against the cited frame. Sparse sampling can miss brief or small text.
- To request a visual observation, append `--describe` after the optional captions argument. This sends the query and first and last sampled images to a local Ollama instance with `qwen3-vl:8b`. Set `QUACK_MODEL_PORT=11509` for the project instance, otherwise the CLI defaults to 11434. One request is allowed, with up to two images, 4,096 context tokens, 256 generated tokens and 30 seconds within the shared deadline. An unavailable model leaves OCR and caption results intact.
- Generated observations appear only in the private report as `visual.status: unverified`. They cannot become citations through this converter. When neither OCR nor supplied captions provide text, the CLI returns `no_readable_text` and exits with code 1, leaving stdout empty even if the model offered a hypothesis. This is an operator workflow only.

## Verification

Run `node --import tsx --test tests/extract.test.ts`. A generated digital PDF with a blank first page preserved page two through the upload parser and reported partial status. Video without the explicit frame flag failed as expected. In a separate smoke check, English OCR recovered “The export limit is 50 files.” from one synthetic PNG and an image-only PDF. A VTT sample retained its cues in the request. These checks do not measure general transcription accuracy.

Run `node --import tsx --test tests/video.test.ts` with Poppler and the video dependencies installed. The four-second synthetic silent MP4 test recovered “50 files” from the screen at 2 seconds and “under Reports” from captions at 1 second through Research with zero outbound attempts. One local run took 670 ms including fixture creation and Research. A second test uses a mock model to check that a textless clip produces no citable request.

A separate manual run used real local Qwen on a silent 320 × 240 clip with no captions. Asked which color appeared first and last, it reported “Red appears first, blue appears last.” for the 0 and 2 second samples. The structured model call took 13.99 seconds with 2,146 input and 78 output tokens. An earlier 96-token unstructured trial cut off mid-answer. The converter now requires a complete structured result. These are synthetic smoke tests only. Real presentations, complex motion and long-video accuracy remain unmeasured.

## Alternatives reviewed

These are documentation assessments. None of the following packages was installed or measured for this converter.

| Candidate | Installation and tradeoff |
| --- | --- |
| [Docling](https://github.com/docling-project/docling) | Python package, MIT code with separate model licenses. Consider layout models for complex tables after measuring memory and accuracy on the Mac. |
| [Apache Tika](https://github.com/apache/tika) | Apache 2.0. The 4.x documentation specifies Java 17. Its broad format support would add a JVM process for Office and other documents. |
| [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR) | Apache 2.0 project with separate inference runtime and model downloads. Evaluate CPU support for the specific Apple Silicon build before adopting it for multilingual scans. |
| [Whisper](https://github.com/openai/whisper) | MIT code and weights. Python, PyTorch and FFmpeg add compute and storage costs. Test a small model on uncaptained recordings before offering automatic transcription. |
