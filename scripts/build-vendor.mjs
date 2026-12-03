#!/usr/bin/env node
/**
 * Copies pre-built browser bundles from node_modules into sidecars/viewer/vendor/
 * so the plugin runs 100% offline with zero runtime npm dependencies and zero external apps.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const nmDir = path.join(rootDir, "node_modules");
const vendorDir = path.join(rootDir, "sidecars", "viewer", "vendor");

fs.rmSync(vendorDir, { recursive: true, force: true });
fs.mkdirSync(vendorDir, { recursive: true });

const files = [
  ["pdfjs-dist/build/pdf.min.mjs", "pdf.min.mjs"],
  ["pdfjs-dist/build/pdf.worker.min.mjs", "pdf.worker.min.mjs"],
  ["jszip/dist/jszip.min.js", "jszip.min.js"],
  ["docx-preview/dist/docx-preview.min.js", "docx-preview.min.js"],
  ["xlsx/dist/xlsx.full.min.js", "xlsx.full.min.js"],
  ["pptx-preview/dist/pptx-preview.umd.js", "pptx-preview.umd.js"],
  ["marked/lib/marked.umd.js", "marked.umd.js"],
];

let totalBytes = 0;
for (const [srcRel, dstRel] of files) {
  const src = path.join(nmDir, srcRel);
  const dst = path.join(vendorDir, dstRel);
  if (!fs.existsSync(src)) {
    throw new Error(`Missing vendor source: ${src}`);
  }
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
  const sz = fs.statSync(dst).size;
  totalBytes += sz;
  console.log(`  copied ${dstRel} (${(sz / 1024).toFixed(1)} KB)`);
}

// Copy PDF.js CJK cmaps & standard_fonts for offline CJK PDF rendering
for (const [srcRel, dstRel] of [
  ["pdfjs-dist/cmaps", "cmaps"],
  ["pdfjs-dist/standard_fonts", "standard_fonts"],
]) {
  const src = path.join(nmDir, srcRel);
  const dst = path.join(vendorDir, dstRel);
  if (fs.existsSync(src)) {
    fs.cpSync(src, dst, { recursive: true });
    console.log(`  copied ${dstRel}/`);
  }
}

console.log(`Done! Core JS vendor size: ${(totalBytes / (1024 * 1024)).toFixed(2)} MB`);
