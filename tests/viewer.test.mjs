import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createAsarPackage, extractAsarFile } from "../lib/asar-lite.mjs";
import { isBridgeInstalled, transformAsarArchive } from "../lib/inline-bridge.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const serverPath = path.join(repoRoot, "sidecars", "viewer", "server.mjs");

async function startStandaloneServer(dataDir, port) {
  const env = { ...process.env, PORT: String(port), ANTIGRAVITY_EXECUTABLE_DATA_DIR: dataDir };
  delete env.ANTIGRAVITY_LS_ADDRESS;
  delete env.ANTIGRAVITY_CSRF_TOKEN;
  delete env.ANTIGRAVITY_SIDECAR_WEB_PORT;

  const child = spawn(process.execPath, [serverPath], { env, stdio: ["ignore", "pipe", "pipe"] });
  const baseUrl = `http://127.0.0.1:${port}`;

  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return { child, baseUrl };
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  child.kill();
  throw new Error("Standalone server failed to start");
}

test("Pure-JS viewer server serves vendor bundles, lists, resolves, streams files, and uploads safely", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ag-dv-test-"));
  const docsDir = path.join(tmpDir, "MyWorkspace");
  const dataDir = path.join(tmpDir, "data");
  fs.mkdirSync(docsDir, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });

  const sampleDocx = path.join(docsDir, "测试报告(2026).docx");
  const samplePdf = path.join(docsDir, "notes.pdf");
  const sampleCsv = path.join(docsDir, "metrics.csv");
  const sampleMd = path.join(docsDir, "readme.md");
  const sampleBin = path.join(docsDir, "ignore.exe");

  fs.writeFileSync(sampleDocx, Buffer.from("PK\x03\x04dummy-docx-bytes"));
  fs.writeFileSync(samplePdf, Buffer.from("%PDF-1.4\n%dummy"));
  fs.writeFileSync(sampleCsv, "col1,col2\nval1,val2\n", "utf8");
  fs.writeFileSync(sampleMd, "# Hello\nPure JS viewer!\n", "utf8");
  fs.writeFileSync(sampleBin, Buffer.from("MZ"));

  const port = 48100 + Math.floor(Math.random() * 500);
  const { child, baseUrl } = await startStandaloneServer(dataDir, port);

  try {
    // 1. Health check confirms pure-js engine
    const health = await (await fetch(`${baseUrl}/api/health`)).json();
    assert.equal(health.ok, true);
    assert.equal(health.engine, "pure-js");

    // 2. Vendor bundles are served with valid JS MIME type
    for (const v of [
      "/vendor/pdf.min.mjs",
      "/vendor/pdf.worker.min.mjs",
      "/vendor/jszip.min.js",
      "/vendor/docx-preview.min.js",
      "/vendor/xlsx.full.min.js",
      "/vendor/pptx-preview.umd.js",
      "/vendor/marked.umd.js",
    ]) {
      const r = await fetch(`${baseUrl}${v}`);
      assert.equal(r.status, 200, `Expected 200 for ${v}`);
      assert.match(r.headers.get("content-type") || "", /javascript/);
      assert.equal(r.headers.get("access-control-allow-origin"), "*");
      const len = (await r.arrayBuffer()).byteLength;
      assert.ok(len > 10000, `Expected non-empty bundle for ${v}`);
    }

    // 3. Offline PDF.js CJK cmap served cleanly
    const cmapRes = await fetch(`${baseUrl}/vendor/cmaps/Adobe-GB1-UCS2.bcmap`);
    assert.equal(cmapRes.status, 200);

    // 4. Directory listing includes supported docs and filters unsupported .exe
    const list = await (await fetch(`${baseUrl}/api/list?dir=${encodeURIComponent(docsDir)}`)).json();
    assert.equal(list.ok, true);
    const names = list.files.map((f) => f.name).sort();
    assert.deepEqual(names, ["metrics.csv", "notes.pdf", "readme.md", "测试报告(2026).docx"]);

    // 5. Path resolver handles URL-encoded Chinese filenames, dirty UI prefixes & workspace hints
    const encodedName = encodeURIComponent("测试报告(2026).docx");
    const resolved = await (
      await fetch(
        `${baseUrl}/api/resolve?name=${encodeURIComponent(encodedName)}&workspaces=${encodeURIComponent(docsDir)}`
      )
    ).json();
    assert.equal(resolved.ok, true);
    assert.equal(resolved.path, sampleDocx);

    const dirtyResolved = await (
      await fetch(
        `${baseUrl}/api/resolve?name=${encodeURIComponent("此文件类型不支持预览。下载 测试报告(2026).docx")}&workspaces=${encodeURIComponent(docsDir)}`
      )
    ).json();
    assert.equal(dirtyResolved.ok, true);
    assert.equal(dirtyResolved.path, sampleDocx);

    // 6. Stat + binary file streaming with accurate MIME
    const st = await (await fetch(`${baseUrl}/api/stat?path=${encodeURIComponent(sampleDocx)}`)).json();
    assert.equal(st.ok, true);
    assert.equal(st.category, "word");

    const fileRes = await fetch(`${baseUrl}/api/file?path=${encodeURIComponent(sampleDocx)}`);
    assert.equal(fileRes.status, 200);
    assert.match(fileRes.headers.get("content-type") || "", /wordprocessingml/);

    const blockedRes = await fetch(`${baseUrl}/api/file?path=${encodeURIComponent(sampleBin)}`);
    assert.equal(blockedRes.status, 400);

    // 7. Upload endpoint accepts supported files and rejects unsupported extensions
    const upOk = await (
      await fetch(`${baseUrl}/api/upload`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "deck.pptx", base64: Buffer.from("PK\x03\x04").toString("base64") }),
      })
    ).json();
    assert.equal(upOk.ok, true);
    assert.ok(fs.existsSync(upOk.path));

    const upBad = await fetch(`${baseUrl}/api/upload`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "script.sh", base64: Buffer.from("echo hi").toString("base64") }),
    });
    assert.equal(upBad.status, 500);
  } finally {
    child.kill();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Pure-Node ASAR engine & optional inline bridge patch/unpatch cleanly", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ag-dv-asar-"));
  const srcTree = path.join(tmpDir, "src");
  fs.mkdirSync(path.join(srcTree, "dist"), { recursive: true });

  const origCustomScheme = `"use strict";
exports.extensionAuthorities = new Map();
function registerCustomSchemeHandlers() {
  electron_1.protocol.handle('plugin', async (request) => {
    const url = new URL(request.url);
    const authority = url.hostname;
    const originalHost = exports.extensionAuthorities.get(authority);
    if (!originalHost) return new Response(null, { status: 404 });
    const sidecar = new URL(originalHost);
    const targetUrl = new URL(\`\${sidecar.origin}\${url.pathname}\${url.search}\`);
    return fetch(targetUrl.href);
  });
}
`;
  const origPreload = `"use strict";\nconsole.log("preload loaded");\n`;
  const origOther = `{"name":"antigravity","version":"2.35.1"}\n`;

  fs.writeFileSync(path.join(srcTree, "dist", "customScheme.js"), origCustomScheme);
  fs.writeFileSync(path.join(srcTree, "dist", "preload.js"), origPreload);
  fs.writeFileSync(path.join(srcTree, "package.json"), origOther);

  const origAsar = path.join(tmpDir, "orig.asar");
  const patchedAsar = path.join(tmpDir, "patched.asar");
  const unpatchedAsar = path.join(tmpDir, "unpatched.asar");

  try {
    createAsarPackage(srcTree, origAsar);
    assert.equal(isBridgeInstalled(origAsar), false);

    const pRes = transformAsarArchive(origAsar, patchedAsar, { unpatch: false });
    assert.equal(pRes.ok, true);
    assert.equal(pRes.verifiedFiles, 3);
    assert.equal(isBridgeInstalled(patchedAsar), true);
    assert.equal(extractAsarFile(patchedAsar, "package.json").toString("utf8"), origOther);

    const uRes = transformAsarArchive(patchedAsar, unpatchedAsar, { unpatch: true });
    assert.equal(uRes.ok, true);
    assert.equal(isBridgeInstalled(unpatchedAsar), false);
    assert.equal(extractAsarFile(unpatchedAsar, "dist/preload.js").toString("utf8").trim(), origPreload.trim());
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
