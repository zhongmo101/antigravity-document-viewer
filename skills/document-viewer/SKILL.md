---
name: document-viewer
description: Open and preview local Word (.docx), PDF (.pdf), PowerPoint (.pptx), Excel (.xlsx/.xls/.ods/.csv), Markdown, and image files directly inside Antigravity's Document Viewer side pane using zero-native-dependency pure-JS rendering. Use when the user asks to view, preview, or open an Office or PDF document in Antigravity.
---

# Document Viewer

This plugin provides an offline, zero-external-app side-pane viewer (`[文档浏览器](sidecar://document-viewer/viewer/)`) that renders local Word (`.docx`), PDF (`.pdf`), PowerPoint (`.pptx`), Excel (`.xlsx`/`.xls`/`.ods`/`.csv`/`.tsv`), Markdown, and image files purely in JavaScript inside Antigravity.

## Opening a specific file from chat

To open a specific local file automatically in the Document Viewer side pane:

1. Write the target path to the sidecar data file:
   - Linux / macOS: `~/.gemini/antigravity/sidecar_data/document-viewer/viewer/data/open_target.json`
   - Windows: `%USERPROFILE%\.gemini\antigravity\sidecar_data\document-viewer\viewer\data\open_target.json`
   ```json
   {"path": "/absolute/path/to/file.docx", "ts": 1733217600000}
   ```
2. Surface the sidecar pill `[文档浏览器](sidecar://document-viewer/viewer/)` in your reply so the user can open or focus the panel in one click.
