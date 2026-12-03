# Antigravity Document Viewer

[简体中文](README.md) · **English** · [AI Agent Install Guide (`llms.txt`)](llms.txt)

A **zero-native-dependency, pure-JavaScript offline document viewer plugin** for **Google Antigravity**. Preview **Word (`.docx`), PDF (`.pdf`), PowerPoint (`.pptx`), Excel (`.xlsx` / `.xls` / `.ods` / `.csv`), Markdown, and images** directly inside Antigravity on Windows, macOS, and Linux — without installing LibreOffice, Microsoft Office, Poppler, or Python.

## Features

- **Zero External Apps Required**: Bundles offline pure-JS rendering engines (`pdfjs-dist` + CJK cmaps, `docx-preview`, `jszip`, `pptx-preview`, `xlsx`, `marked`) under `sidecars/viewer/vendor/`. Runs on Antigravity's built-in Node.js runtime completely offline.
- **Multi-Format Preview**:
  - **Word (`.docx`)**: Native OOXML rendering with embedded images, tables, headers/footers, zoom, text selection, and live keyword search.
  - **PDF (`.pdf`)**: HiDPI Canvas rendering with selectable text layer via Mozilla PDF.js, supporting continuous/single/two-page spread modes, thumbnail strip, full-text search, text extraction, and download.
  - **PowerPoint (`.pptx`)**: Slide-deck & list modes, keyboard `←` / `→` stepping, and slide text search.
  - **Excel & CSV (`.xlsx` / `.xlsm` / `.xls` / `.ods` / `.csv` / `.tsv`)**: Multi-sheet tabs, sticky headers, UTF-8/GB18030 decoding, and row filtering.
  - **Markdown, Text & Images**: Built-in Markdown prose view and image preview.
- **Antigravity Integration**:
  - Syncs with active workspace folders, supports drag-and-drop, recent files, and light/dark theme switching.
  - Send extracted text or annotations straight to your next chat message via `window.sidecar.ui.addArtifactComment`.
- **Non-Invasive by Default, Optional Inline Bridge**:
  - Installs cleanly into `~/.gemini/config/plugins/document-viewer/` with **zero `app.asar` changes**.
  - Optionally enable `node bin/cli.mjs enable-inline-preview` so clicking `.docx` / `.pptx` / `.xlsx` links inside any conversation renders them inline instead of showing "Preview is not available for this file type."

## Quick Start

No `npm install` needed — pre-built vendor bundles are included in the repository:

```bash
git clone https://github.com/zhongmo101/antigravity-document-viewer.git
cd antigravity-document-viewer
node bin/cli.mjs install
```

Open **Document Viewer** from Antigravity's right side pane right away (no restart required).

### Optional: Inline Preview When Clicking Chat Links

```bash
# Quit Antigravity first (use sudo on Linux if installed under /opt/antigravity)
node bin/cli.mjs enable-inline-preview

# Cleanly remove the bridge anytime
node bin/cli.mjs disable-inline-preview
```

## Development & Tests

```bash
npm install
npm run build:vendor
npm test
```

## License

MIT — see [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
