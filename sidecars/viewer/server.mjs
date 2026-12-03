import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import http from "node:http";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HTML_FILE = path.join(__dirname, "index.html");
const VENDOR_DIR = path.join(__dirname, "vendor");

const DATA_DIR =
  process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR ||
  path.join(os.homedir(), ".gemini", "antigravity", "sidecar_data", "document-viewer", "viewer", "data");
const UPLOAD_DIR = path.join(DATA_DIR, "uploads");
const RECENT_FILE = path.join(DATA_DIR, "recent.json");
const OPEN_TARGET_FILE = path.join(DATA_DIR, "open_target.json");
const RUNTIME_FILE = path.join(DATA_DIR, "runtime.json");

for (const d of [DATA_DIR, UPLOAD_DIR]) {
  fs.mkdirSync(d, { recursive: true });
}

const CATEGORIES = {
  pdf: new Set([".pdf"]),
  word: new Set([".docx", ".doc"]),
  ppt: new Set([".pptx", ".ppt"]),
  excel: new Set([".xlsx", ".xlsm", ".xls", ".ods", ".csv", ".tsv"]),
  markdown: new Set([".md", ".markdown"]),
  text: new Set([".txt", ".json", ".yaml", ".yml", ".xml", ".log", ".ini", ".toml"]),
  image: new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg", ".bmp"]),
};

const LEGACY_BINARY_EXTS = new Set([".doc", ".ppt"]);

const MIME_BY_EXT = {
  ".pdf": "application/pdf",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".doc": "application/msword",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".ppt": "application/vnd.ms-powerpoint",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".xlsm": "application/vnd.ms-excel.sheet.macroEnabled.12",
  ".xls": "application/vnd.ms-excel",
  ".ods": "application/vnd.oasis.opendocument.spreadsheet",
  ".csv": "text/csv; charset=utf-8",
  ".tsv": "text/tab-separated-values; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".markdown": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".yaml": "text/yaml; charset=utf-8",
  ".yml": "text/yaml; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".log": "text/plain; charset=utf-8",
  ".ini": "text/plain; charset=utf-8",
  ".toml": "text/plain; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".bmp": "image/bmp",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".bcmap": "application/octet-stream",
  ".pfb": "application/octet-stream",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
};

export function getCategory(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  for (const [cat, set] of Object.entries(CATEGORIES)) {
    if (set.has(ext)) return cat;
  }
  return "other";
}

export function safeDecode(s) {
  let cur = String(s || "").trim();
  for (let i = 0; i < 2; i++) {
    try {
      const next = decodeURIComponent(cur);
      if (next === cur) break;
      cur = next;
    } catch {
      break;
    }
  }
  return cur;
}

export function resolveUserPath(inputPath) {
  if (!inputPath || typeof inputPath !== "string") {
    throw new Error("缺少文件路径");
  }
  let p = inputPath.trim();
  if (p.startsWith("file://")) {
    try {
      p = fileURLToPath(p);
    } catch {
      p = p.replace(/^file:\/\//, "");
    }
  }
  if (p === "~" || p.startsWith("~/") || p.startsWith("~\\")) {
    p = path.join(os.homedir(), p.slice(1));
  }
  return path.resolve(p);
}

function loadRecent() {
  try {
    if (!fs.existsSync(RECENT_FILE)) return [];
    const arr = JSON.parse(fs.readFileSync(RECENT_FILE, "utf8"));
    return Array.isArray(arr) ? arr.filter((item) => item?.path && fs.existsSync(item.path)) : [];
  } catch {
    return [];
  }
}

function recordRecent(filePath, stat) {
  try {
    const list = loadRecent().filter((item) => item.path !== filePath);
    list.unshift({
      path: filePath,
      name: path.basename(filePath),
      ext: path.extname(filePath).toLowerCase(),
      category: getCategory(filePath),
      size: stat.size,
      openedAt: Date.now(),
    });
    fs.writeFileSync(RECENT_FILE, JSON.stringify(list.slice(0, 20), null, 2), "utf8");
  } catch {}
}

function getQuickRoots(workspaceParam = "") {
  const roots = [];
  const seen = new Set();
  const addRoot = (label, dirPath, kind = "folder") => {
    try {
      const resolved = resolveUserPath(dirPath);
      if (!seen.has(resolved) && fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
        seen.add(resolved);
        roots.push({ label, path: resolved, kind });
      }
    } catch {}
  };

  if (workspaceParam) {
    for (const raw of String(workspaceParam).split(",")) {
      if (!raw.trim()) continue;
      try {
        const p = resolveUserPath(raw);
        addRoot(`工作区 · ${path.basename(p)}`, p, "workspace");
      } catch {}
    }
  }

  const home = os.homedir();
  addRoot("文档", path.join(home, "Documents"), "docs");
  addRoot("下载", path.join(home, "Downloads"), "downloads");
  addRoot("桌面", path.join(home, "Desktop"), "desktop");
  addRoot("主目录", home, "home");
  return roots;
}

function listDirectory(dirInput, { filter = "all", q = "", recursive = false } = {}) {
  const dir = resolveUserPath(dirInput || os.homedir());
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    throw new Error(`目录不存在: ${dir}`);
  }

  const query = String(q || "").trim().toLowerCase();
  const dirs = [];
  const files = [];

  if (recursive) {
    const MAX_RESULTS = 200;
    const SKIP_DIRS = new Set(["node_modules", ".git", ".cache", "__pycache__", ".venv", "venv", "dist", "build"]);
    const walk = (cur, depth) => {
      if (depth > 4 || files.length >= MAX_RESULTS) return;
      let entries;
      try {
        entries = fs.readdirSync(cur, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (files.length >= MAX_RESULTS) break;
        if (entry.name.startsWith(".")) continue;
        const full = path.join(cur, entry.name);
        if (entry.isDirectory()) {
          if (!SKIP_DIRS.has(entry.name)) walk(full, depth + 1);
        } else if (entry.isFile()) {
          const category = getCategory(full);
          if (category === "other") continue;
          if (filter !== "all" && category !== filter) continue;
          if (query && !entry.name.toLowerCase().includes(query)) continue;
          try {
            const st = fs.statSync(full);
            files.push({
              name: entry.name,
              relPath: path.relative(dir, full),
              path: full,
              ext: path.extname(entry.name).toLowerCase(),
              category,
              size: st.size,
              mtimeMs: st.mtimeMs,
            });
          } catch {}
        }
      }
    };
    walk(dir, 0);
    files.sort((a, b) => b.mtimeMs - a.mtimeMs);
  } else {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const full = path.join(dir, entry.name);
      try {
        const st = fs.statSync(full);
        if (st.isDirectory()) {
          if (!query || entry.name.toLowerCase().includes(query)) {
            dirs.push({ name: entry.name, path: full, mtimeMs: st.mtimeMs });
          }
        } else if (st.isFile()) {
          const category = getCategory(full);
          if (category === "other") continue;
          if (filter !== "all" && category !== filter) continue;
          if (query && !entry.name.toLowerCase().includes(query)) continue;
          files.push({
            name: entry.name,
            path: full,
            ext: path.extname(entry.name).toLowerCase(),
            category,
            size: st.size,
            mtimeMs: st.mtimeMs,
          });
        }
      } catch {}
    }
    dirs.sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
    files.sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
  }

  const parent = path.dirname(dir);
  return {
    dir,
    parent: parent !== dir ? parent : null,
    dirs,
    files,
  };
}

function findFileByNameInRoots(targetName, searchRoots, maxDepth = 4) {
  const SKIP_DIRS = new Set(["node_modules", ".git", ".cache", "__pycache__", ".venv", "venv", ".npm", ".cargo"]);
  const matches = [];
  const lowerTarget = targetName.toLowerCase();

  for (const root of searchRoots) {
    if (!root || !fs.existsSync(root)) continue;
    const queue = [{ dir: root, depth: 0 }];
    const visited = new Set();
    while (queue.length > 0 && matches.length < 10) {
      const { dir, depth } = queue.shift();
      let real;
      try { real = fs.realpathSync(dir); } catch { continue; }
      if (visited.has(real)) continue;
      visited.add(real);

      let entries;
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
      for (const entry of entries) {
        if (entry.name.startsWith(".")) continue;
        const full = path.join(dir, entry.name);
        if (entry.isFile() && (entry.name === targetName || entry.name.toLowerCase() === lowerTarget)) {
          try {
            const st = fs.statSync(full);
            matches.push({ path: full, mtimeMs: st.mtimeMs });
          } catch {}
        } else if (entry.isDirectory() && depth < maxDepth && !SKIP_DIRS.has(entry.name)) {
          queue.push({ dir: full, depth: depth + 1 });
        }
      }
    }
    if (matches.length > 0) break;
  }

  matches.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return matches[0]?.path || null;
}

export function sanitizeFileToken(raw) {
  let s = safeDecode(raw || "")
    .replace(/此文件类型不支持预览[。.]?\s*/gi, "")
    .replace(/Preview\s+(?:is\s+)?not\s+available\s+for\s+this\s+file\s+type\.?\s*/gi, "")
    .replace(/No\s+preview\s+available\s+for\s+this\s+file\s+type\.?\s*/gi, "")
    .trim();
  s = s.replace(/^(?:下载|Download)\s*/i, "").trim();
  return s;
}

export function handleResolve(data) {
  const rawFile = sanitizeFileToken(data.file || "");
  const rawName = sanitizeFileToken(data.name || "");
  const rawHint = sanitizeFileToken(data.hint || "");
  const home = os.homedir();

  if (rawFile) {
    try {
      const p = resolveUserPath(rawFile);
      if (fs.existsSync(p) && fs.statSync(p).isFile()) {
        return { ok: true, path: p, source: "direct" };
      }
    } catch {}
  }

  const roots = [];
  const pushRoot = (r) => {
    try {
      const rp = resolveUserPath(r);
      if (fs.existsSync(rp) && fs.statSync(rp).isDirectory() && !roots.includes(rp)) roots.push(rp);
    } catch {}
  };
  if (data.workspaces) {
    for (const w of String(data.workspaces).split(",")) {
      if (w.trim()) pushRoot(w);
    }
  }
  pushRoot(path.join(home, "Documents", "Antigravity"));
  pushRoot(path.join(home, "Documents"));
  pushRoot(path.join(home, "Downloads"));
  pushRoot(path.join(home, "Desktop"));
  pushRoot(home);

  const hintParts = rawHint
    .split(/[>›/\\]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const fileName = rawName ? path.basename(rawName) : (hintParts.length ? hintParts[hintParts.length - 1] : "");

  if (hintParts.length > 0) {
    const relFull = path.join(...hintParts);
    const relWithoutFirst = hintParts.length > 1 ? path.join(...hintParts.slice(1)) : relFull;
    const directCandidates = [
      path.join(home, "Documents", relFull),
      path.join(home, relFull),
      ...roots.map((r) => path.join(r, relFull)),
      ...roots.map((r) => path.join(r, relWithoutFirst)),
    ];
    for (const cand of directCandidates) {
      if (fs.existsSync(cand) && fs.statSync(cand).isFile()) {
        return { ok: true, path: path.resolve(cand), source: "hint" };
      }
    }
  }

  if (fileName) {
    const rec = loadRecent().find((r) => r.name === fileName && fs.existsSync(r.path));
    if (rec) return { ok: true, path: rec.path, source: "recent" };

    const found = findFileByNameInRoots(fileName, roots, 4);
    if (found) return { ok: true, path: found, source: "search" };
  }

  return { ok: false, error: `未能定位本地文件: ${fileName || rawFile || rawHint}` };
}

function handleStat(data) {
  const filePath = resolveUserPath(data.path);
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    throw new Error(`文件不存在: ${filePath}`);
  }
  const stat = fs.statSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const category = getCategory(filePath);
  if (category === "other") {
    throw new Error(`暂不支持预览此文件类型: ${ext || "(无扩展名)"}`);
  }
  recordRecent(filePath, stat);
  return {
    ok: true,
    path: filePath,
    name: path.basename(filePath),
    ext,
    category,
    size: stat.size,
    mtimeMs: stat.mtimeMs,
    legacyBinary: LEGACY_BINARY_EXTS.has(ext),
  };
}

function handleFile(data, ResponseCtor) {
  const filePath = resolveUserPath(data.path);
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    return new ResponseCtor("File not found", { status: 404, contentType: "text/plain" });
  }
  const ext = path.extname(filePath).toLowerCase();
  const category = getCategory(filePath);
  if (category === "other") {
    return new ResponseCtor("Unsupported file type", { status: 400, contentType: "text/plain" });
  }
  const mime = MIME_BY_EXT[ext] || "application/octet-stream";
  const buf = fs.readFileSync(filePath);
  const safeName = encodeURIComponent(path.basename(filePath));
  return new ResponseCtor(buf, {
    status: 200,
    contentType: mime,
    headers: {
      "Content-Disposition": `inline; filename*=UTF-8''${safeName}`,
      "Cache-Control": "private, max-age=120",
    },
  });
}

function handleUpload(data) {
  const rawName = path.basename(String(data.name || "document"));
  const safeName = rawName.replace(/[^\w.\-\u4e00-\u9fff()（） ]+/g, "_");
  if (getCategory(safeName) === "other") {
    throw new Error(`暂不支持的文件类型: ${path.extname(safeName) || safeName}`);
  }
  const b64 = String(data.base64 || "");
  if (!b64) throw new Error("文件内容为空");
  const buf = Buffer.from(b64, "base64");
  if (buf.length > 80 * 1024 * 1024) {
    throw new Error("单文件超过 80 MB 限制，请直接从左侧目录浏览本地路径打开");
  }
  const dest = path.join(UPLOAD_DIR, `${Date.now()}_${safeName}`);
  fs.writeFileSync(dest, buf);
  return { ok: true, path: dest, name: rawName, size: buf.length };
}

function handleOpenTarget() {
  try {
    if (!fs.existsSync(OPEN_TARGET_FILE)) return { ok: true, target: null };
    const parsed = JSON.parse(fs.readFileSync(OPEN_TARGET_FILE, "utf8"));
    if (parsed?.path && fs.existsSync(parsed.path)) {
      return { ok: true, target: parsed };
    }
  } catch {}
  return { ok: true, target: null };
}

function collectVendorRoutes() {
  const routes = [];
  if (!fs.existsSync(VENDOR_DIR)) return routes;
  const walk = (dir, urlPrefix) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const urlPath = `${urlPrefix}/${entry.name}`;
      if (entry.isDirectory()) {
        walk(full, urlPath);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        const contentType = MIME_BY_EXT[ext] || "application/octet-stream";
        routes.push({ urlPath, fullPath: full, contentType });
      }
    }
  };
  walk(VENDOR_DIR, "/vendor");
  return routes;
}

function writeRuntimeAtomically(payload) {
  try {
    const tmp = `${RUNTIME_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), "utf8");
    fs.renameSync(tmp, RUNTIME_FILE);
  } catch {}
}

class LocalResponse {
  constructor(body, { contentType = "text/plain", status = 200, headers = {} } = {}) {
    this.body = body;
    this.contentType = contentType;
    this.status = status;
    this.headers = headers;
  }
}

async function startServer() {
  let SidecarApp = null;
  let SdkResponse = null;

  const fallbackSdkUrl = pathToFileURL(
    path.join(os.homedir(), ".gemini", "antigravity", "lib", "node_modules", "sidecar_sdk", "index.mjs")
  ).href;

  for (const modSpec of ["sidecar_sdk", fallbackSdkUrl]) {
    try {
      const sdk = await import(modSpec);
      if (sdk?.SidecarApp) {
        SidecarApp = sdk.SidecarApp;
        SdkResponse = sdk.Response || LocalResponse;
        break;
      }
    } catch {}
  }

  const isSidecarEnv = Boolean(
    process.env.ANTIGRAVITY_LS_ADDRESS &&
    process.env.ANTIGRAVITY_CSRF_TOKEN &&
    process.env.ANTIGRAVITY_SIDECAR_WEB_PORT &&
    SidecarApp
  );

  const ResponseCtor = SdkResponse || LocalResponse;
  const vendorRoutes = collectVendorRoutes();

  if (isSidecarEnv) {
    const app = new SidecarApp();

    app.page("/", () => fs.readFileSync(HTML_FILE, "utf8"));
    for (const vr of vendorRoutes) {
      app.page(vr.urlPath, () =>
        new ResponseCtor(fs.readFileSync(vr.fullPath), {
          status: 200,
          contentType: vr.contentType,
          headers: {
            "Cache-Control": "public, max-age=86400",
            "Access-Control-Allow-Origin": "*",
          },
        })
      );
    }

    app.api("/api/health", () => ({ ok: true, mode: "sidecar", engine: "pure-js", version: "1.0.1", platform: process.platform }), "GET");
    app.api("/api/roots", (data) => ({ ok: true, roots: getQuickRoots(data.workspaces || ""), recent: loadRecent() }), "GET");
    app.api("/api/list", (data) => ({
      ok: true,
      ...listDirectory(data.dir, {
        filter: data.filter || "all",
        q: data.q || "",
        recursive: data.recursive === "1" || data.recursive === true,
      }),
    }), "GET");
    app.api("/api/stat", (data) => handleStat(data), "GET");
    app.api("/api/file", (data) => handleFile(data, ResponseCtor), "GET");
    app.api("/api/resolve", (data) => handleResolve(data), "GET");
    app.api("/api/open-target", () => handleOpenTarget(), "GET");
    app.api("/api/upload", (data) => handleUpload(data), "POST");

    const srv = await app.run();
    const addr = srv?.address?.();
    const actualPort = (addr && typeof addr === "object" && addr.port)
      ? addr.port
      : parseInt(process.env.ANTIGRAVITY_SIDECAR_WEB_PORT || "0", 10);
    if (actualPort > 0) {
      writeRuntimeAtomically({
        origin: `http://127.0.0.1:${actualPort}`,
        port: actualPort,
        token: process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN || "",
        pid: process.pid,
        engine: "pure-js",
        updatedAt: Date.now(),
      });
    }
    return srv;
  }

  // Standalone HTTP mode (local development & automated tests)
  const port = parseInt(process.env.PORT || "47891", 10);
  const vendorMap = new Map(vendorRoutes.map((vr) => [vr.urlPath, vr]));
  const apiRoutes = new Map([
    ["GET /api/health", () => ({ ok: true, mode: "standalone", engine: "pure-js", version: "1.0.1", platform: process.platform })],
    ["GET /api/roots", (data) => ({ ok: true, roots: getQuickRoots(data.workspaces || ""), recent: loadRecent() })],
    ["GET /api/list", (data) => ({
      ok: true,
      ...listDirectory(data.dir, {
        filter: data.filter || "all",
        q: data.q || "",
        recursive: data.recursive === "1" || data.recursive === true,
      }),
    })],
    ["GET /api/stat", (data) => handleStat(data)],
    ["GET /api/file", (data) => handleFile(data, LocalResponse)],
    ["GET /api/resolve", (data) => handleResolve(data)],
    ["GET /api/open-target", () => handleOpenTarget()],
    ["POST /api/upload", (data) => handleUpload(data)],
  ]);

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, `http://127.0.0.1:${port}`);
    if (req.method === "GET" && url.pathname === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(fs.readFileSync(HTML_FILE, "utf8"));
      return;
    }
    if (req.method === "GET" && url.pathname === "/preload.js") {
      res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8" });
      res.end("window.sidecar = window.sidecar || { fetch: (u, o) => fetch(u, o), getWorkspaceUris: async () => [], onWorkspaceChange: () => () => {} };");
      return;
    }
    if (req.method === "GET" && vendorMap.has(url.pathname)) {
      const vr = vendorMap.get(url.pathname);
      res.writeHead(200, {
        "Content-Type": vr.contentType,
        "Cache-Control": "public, max-age=86400",
        "Access-Control-Allow-Origin": "*",
      });
      res.end(fs.readFileSync(vr.fullPath));
      return;
    }
    const handler = apiRoutes.get(`${req.method} ${url.pathname}`);
    if (!handler) {
      res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: false, error: "Not Found" }));
      return;
    }
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", async () => {
      try {
        const data = Object.fromEntries(url.searchParams.entries());
        if (body) Object.assign(data, JSON.parse(body));
        const result = await handler(data);
        if (result instanceof LocalResponse) {
          res.writeHead(result.status, { "Content-Type": result.contentType, ...result.headers });
          res.end(typeof result.body === "string" ? result.body : Buffer.from(result.body));
        } else {
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
          res.end(JSON.stringify(result));
        }
      } catch (err) {
        res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      }
    });
  });

  return new Promise((resolve) => {
    server.listen(port, "127.0.0.1", () => {
      const actualPort = server.address().port;
      console.log(`[antigravity-document-viewer] standalone server listening at http://127.0.0.1:${actualPort}`);
      resolve(server);
    });
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  startServer();
}
