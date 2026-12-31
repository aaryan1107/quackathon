# Local document conversion

Research already accepts HTML, Markdown, plain text, tables, form-feed-separated PDF text and timestamped transcripts through `server/sources.ts`. Remote page extraction and transcript requests use `server/pages.ts` and `server/engine.ts`. The local converter produces one Research request and a separate location report. By default it makes no network calls.

```sh
umask 077
mkdir -p .cache/extract
node --import tsx scripts/extract.ts report.pdf https://example.org/report.pdf "What is the export limit?" --ocr \
  >.cache/extract/request.json 2>.cache/extract/locations.json
```

Use the actual source URL and an authorized local file. The URL is citation metadata supplied by the operator. This command cannot establish that the local file matches the URL. Inspect the exit status and report before sending the request JSON to POST /api/research. Keep both files private. They may contain the entire document.

- Use Poppler's pdftotext for PDFs. Native lines include top-left xMin, yMin, xMax and yMax in page points. The report records SHA-256 of the input. Research receives page numbers through form feeds. Bounding boxes remain in the local report.
- Optional `--ocr` uses pdftoppm and English Tesseract for up to five textless pages. PNG and JPEG require that flag. OCR boxes are word coordinates in raster pixels, with the longer PDF dimension scaled to 2,000 pixels. OCR and unread pages force partial status. A page containing only a native header may still hide a scan. Review mixed pages manually.
- HTML, Markdown, TXT, SRT and WebVTT are passed as UTF-8 to existing upload parsers. Caption timestamps depend on valid cues. Audio transcription is unsupported. Use authorized caption files. PDF layout order and table row or column recovery are not guaranteed. Prefer structured uploads for critical table values.
- The converter rejects unsupported inputs, empty results, PDFs over 50 pages, files over 24 MB, requests over 5 MB and extraction failures. External processes run with output and time limits. This CLI is for a local operator with trusted files and installed tools. Hostile documents require an isolated sandbox.

## Local video evidence

Use a trusted local MP4, MOV, M4V, MKV or WebM file with known duration, FFmpeg, ffprobe and English Tesseract. The matching UTF-8 VTT or SRT file is optional. Check that the video, URL and captions refer to the same cut.

```sh
umask 077
mkdir -p .cache/extract
node --import tsx scripts/extract.ts demo.mp4 https://example.org/demo.mp4 \
  "What is the export limit?" --frames demo.vtt \
  >.cache/extract/request.json 2>.cache/extract/locations.json
```

- The CLI samples up to 12 frames within the first 10 minutes, at least two seconds apart. Each image fits within 1,600 × 1,600 pixels. Identical images reuse the first OCR result. Temporary images are removed on completion. The converter allows up to 15 seconds per external process with a shared 45-second time budget.
- Research receives separate partial transcript inputs for visible text and supplied captions, each with the same source URL. They describe one source and cannot independently corroborate each other. Research runs with zero external calls and local generation disabled. The private location report records file and sampled-image hashes, presentation times in seconds, raster dimensions and word boxes in top-left pixel coordinates. Check critical values against the cited frame. Sparse sampling can miss brief or small text.
- To request a visual observation, append `--describe` after the optional captions argument. This sends the query and first and last sampled images to a local Ollama instance with `qwen3-vl:8b`. Set `QUACK_MODEL_PORT=11509` for the project instance, otherwise the CLI defaults to 11434. One request is allowed, with up to two images, 4,096 context tokens, 256 generated tokens and 30 seconds within the shared deadline. An unavailable model leaves OCR and caption results intact.
- Generated observations appear only in the private report as `visual.status: unverified`. They cannot become citations through this converter. When neither OCR nor supplied captions provide text, the CLI returns `no_readable_text` and exits with code 1, leaving stdout empty even if the model offered a hypothesis. This is an operator workflow only. It does not add remote video ingestion or audio transcription.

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
