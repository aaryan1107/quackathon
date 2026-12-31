# Local document conversion

Research already accepts HTML, Markdown, plain text, tables, form-feed-separated PDF text and timestamped transcripts through `server/sources.ts`. Remote page extraction and transcript requests use `server/pages.ts` and `server/engine.ts`. The local converter produces one Research request and a separate location report. It makes no provider calls.

```sh
umask 077
mkdir -p .cache/extract
node --import tsx scripts/extract.ts report.pdf https://example.org/report.pdf "What is the export limit?" --ocr \
  >.cache/extract/request.json 2>.cache/extract/locations.json
```

Use the actual source URL and an authorized local file. The URL is citation metadata supplied by the operator. This command cannot establish that the local file matches the URL. Inspect the exit status and report before sending the request JSON to POST /api/research. Keep both files private. They may contain the entire document.

- Use Poppler's pdftotext for PDFs. Native lines include top-left xMin, yMin, xMax and yMax in page points. The report records SHA-256 of the input. Research receives page numbers through form feeds. Bounding boxes remain in the local report.
- Optional `--ocr` uses pdftoppm and English Tesseract for up to five textless pages. PNG and JPEG require that flag. OCR boxes are word coordinates in raster pixels, with the longer PDF dimension scaled to 2,000 pixels. OCR and unread pages force partial status. A page containing only a native header may still hide a scan. Review mixed pages manually.
- HTML, Markdown, TXT, SRT and WebVTT are passed as UTF-8 to existing upload parsers. Caption timestamps depend on valid cues. Raw audio and video are unsupported. Use authorized caption files. PDF layout order and table row or column recovery are not guaranteed. Prefer structured uploads for critical table values.
- The converter rejects unsupported inputs, empty results, PDFs over 50 pages, files over 24 MB, requests over 5 MB and extraction failures. External processes run with output and time limits. This CLI is for a local operator with trusted files and installed tools. Hostile documents require an isolated sandbox.

## Verification

Run `node --import tsx --test tests/extract.test.ts`. A generated digital PDF with a blank first page preserved page two through the upload parser and reported partial status. Raw video failed explicitly. In a separate smoke check, English OCR recovered “The export limit is 50 files.” from one synthetic PNG and an image-only PDF. A VTT sample retained its cues in the request. These checks do not measure general transcription accuracy.

## Alternatives reviewed

These are documentation assessments. None of the following packages was installed or measured for this converter.

| Candidate | Installation and tradeoff |
| --- | --- |
| [Docling](https://github.com/docling-project/docling) | Python package, MIT code with separate model licenses. Consider layout models for complex tables after measuring memory and accuracy on the Mac. |
| [Apache Tika](https://github.com/apache/tika) | Apache 2.0. The 4.x documentation specifies Java 17. Its broad format support would add a JVM process for Office and other documents. |
| [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR) | Apache 2.0 project with separate inference runtime and model downloads. Evaluate CPU support for the specific Apple Silicon build before adopting it for multilingual scans. |
| [Whisper](https://github.com/openai/whisper) | MIT code and weights. Python, PyTorch and FFmpeg add compute and storage costs. Test a small model on uncaptained recordings before offering automatic transcription. |
