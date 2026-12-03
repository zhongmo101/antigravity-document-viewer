# Third-Party Open-Source Notices

`antigravity-document-viewer` bundles the following pure-JavaScript browser libraries under `sidecars/viewer/vendor/` so that documents render 100% offline without requiring LibreOffice, Microsoft Office, Poppler, or Python:

| Library | License | Purpose | Upstream |
| :--- | :--- | :--- | :--- |
| `pdfjs-dist` (Mozilla PDF.js) | Apache-2.0 | Offline PDF rendering, text extraction & search | https://github.com/mozilla/pdf.js |
| `docx-preview` | Apache-2.0 | Pure-JS `.docx` (Word OOXML) visual renderer | https://github.com/VolodymyrBaydalka/docxjs |
| `jszip` | MIT OR GPL-3.0-or-later (used under MIT) | OOXML archive unpacking (`.docx` / `.pptx`) | https://github.com/Stuk/jszip |
| `pptx-preview` | ISC | Pure-JS `.pptx` (PowerPoint OOXML) slide renderer | https://github.com/501351981/pptx-preview |
| `xlsx` (SheetJS Community Edition) | Apache-2.0 | Pure-JS `.xlsx` / `.xls` / `.ods` / `.csv` parser | https://sheetjs.com/ |
| `marked` | MIT | Fast Markdown to HTML parser | https://github.com/markedjs/marked |

All third-party libraries remain the property of their respective copyright holders under their original licenses.
