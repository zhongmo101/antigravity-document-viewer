/**
 * Optional, reversible inline preview bridge for Google Antigravity.
 * When enabled, clicking Word / PDF / PPT / Excel links inside a conversation
 * renders the document directly inside Antigravity's native file preview tab.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import crypto from "node:crypto";
import {
  listAsarFiles,
  extractAsarFile,
  extractAllAsar,
  collectUnpackedSet,
  createAsarPackage,
} from "./asar-lite.mjs";

const sha = (buf) => crypto.createHash("sha256").update(buf).digest("hex");

export const CS_START = "// --- Antigravity Document Viewer CustomScheme Bridge Start ---";
export const CS_END = "// --- Antigravity Document Viewer CustomScheme Bridge End ---";
export const CS_TOK_START = "/* --- DV_TOKEN_START --- */";
export const CS_TOK_END = "/* --- DV_TOKEN_END --- */";
export const PL_START = "// --- Antigravity Document Viewer Inline Preview Start ---";
export const PL_END = "// --- Antigravity Document Viewer Inline Preview End ---";

export function findAsarPath(explicitPath = "") {
  if (explicitPath) {
    const resolved = path.resolve(explicitPath);
    if (fs.existsSync(resolved)) return resolved;
    throw new Error(`未找到指定的 app.asar: ${resolved}`);
  }
  const home = os.homedir();
  const candidates = [];
  if (process.platform === "win32") {
    const localApp = process.env.LOCALAPPDATA || path.join(home, "AppData", "Local");
    const progFiles = process.env.ProgramFiles || "C:\\Program Files";
    candidates.push(
      path.join(localApp, "Programs", "antigravity", "resources", "app.asar"),
      path.join(progFiles, "antigravity", "resources", "app.asar"),
      path.join(progFiles, "Google Antigravity", "resources", "app.asar")
    );
  } else if (process.platform === "darwin") {
    candidates.push(
      "/Applications/Antigravity.app/Contents/Resources/app.asar",
      path.join(home, "Applications", "Antigravity.app", "Contents", "Resources", "app.asar")
    );
  } else {
    candidates.push(
      "/opt/antigravity/resources/app.asar",
      "/usr/lib/antigravity/resources/app.asar",
      "/usr/share/antigravity/resources/app.asar",
      path.join(home, ".local", "share", "antigravity", "resources", "app.asar")
    );
  }
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  throw new Error("未能自动检测到 Antigravity 的 app.asar，请通过 --path <app.asar> 手动指定。");
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripRange(src, startTag, endTag) {
  const re = new RegExp(`\\r?\\n?${escapeRe(startTag)}[\\s\\S]*?${escapeRe(endTag)}\\r?\\n?`, "g");
  return src.replace(re, "\n");
}

export function patchCustomSchemeSource(raw, unpatch = false) {
  let cleaned = stripRange(raw, CS_START, CS_END);
  cleaned = cleaned.replace(new RegExp(`${escapeRe(CS_TOK_START)}[\\s\\S]*?${escapeRe(CS_TOK_END)}`, "g"), "");
  cleaned = cleaned.replace(
    "let originalHost = exports.extensionAuthorities.get(authority);",
    "const originalHost = exports.extensionAuthorities.get(authority);"
  );
  if (unpatch) return cleaned;

  const anchor1 = "const originalHost = exports.extensionAuthorities.get(authority);";
  const anchor2 = "const targetUrl = new URL(`${sidecar.origin}${url.pathname}${url.search}`);";
  if (!cleaned.includes(anchor1)) {
    throw new Error("dist/customScheme.js 缺少预期锚点 originalHost，已中止修改。");
  }
  if (!cleaned.includes(anchor2)) {
    throw new Error("dist/customScheme.js 缺少预期锚点 targetUrl，已中止修改。");
  }

  const injection1 = `let originalHost = exports.extensionAuthorities.get(authority);
${CS_START}
        const _readDvRuntime = () => {
            try {
                const _fs = require('fs');
                const _path = require('path');
                const _os = require('os');
                const _rtPath = _path.join(_os.homedir(), '.gemini', 'antigravity', 'sidecar_data', 'document-viewer', 'viewer', 'data', 'runtime.json');
                if (_fs.existsSync(_rtPath)) {
                    const _rt = JSON.parse(_fs.readFileSync(_rtPath, 'utf8'));
                    if (_rt && typeof _rt.origin === 'string' && /^http:\\/\\/127\\.0\\.0\\.1:\\d+$/.test(_rt.origin)) {
                        return _rt;
                    }
                }
            } catch {}
            return null;
        };
        let _dvToken = null;
        if (!originalHost && authority === 'docviewer') {
            for (let _attempt = 0; _attempt < 16; _attempt++) {
                const _rt = _readDvRuntime();
                if (_rt) {
                    originalHost = _rt.origin;
                    if (typeof _rt.token === 'string' && _rt.token) _dvToken = _rt.token;
                    break;
                }
                await new Promise((_r) => setTimeout(_r, 250));
            }
        }
${CS_END}`;

  const injection2 = `${anchor2}${CS_TOK_START} if (_dvToken && !targetUrl.searchParams.has('token')) { targetUrl.searchParams.set('token', _dvToken); } ${CS_TOK_END}`;

  return cleaned.replace(anchor1, () => injection1).replace(anchor2, () => injection2);
}

export function buildPreloadBridgeSnippet() {
  return `\n${PL_START}
(function () {
  try {
    if (typeof window === "undefined" || typeof document === "undefined") return;
    if (window.location && window.location.protocol === "plugin:") return;
    if (globalThis.__AG_DOC_VIEWER_BRIDGE_INSTALLED__) return;
    globalThis.__AG_DOC_VIEWER_BRIDGE_INSTALLED__ = true;

    const EXT_RE = /\\.(docx|doc|odt|rtf|pptx|ppt|odp|xlsx|xlsm|xls|ods|csv|tsv|pdf)$/i;
    const FALLBACK_TEXTS = new Set([
      "此文件类型不支持预览。",
      "此文件类型不支持预览",
      "Preview is not available for this file type.",
      "Preview is not available for this file type",
      "Preview not available for this file type.",
      "No preview available for this file type."
    ]);

    const clickedByName = new Map();

    function safeDecode(s) {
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

    function basenameOf(p) {
      const clean = safeDecode(p).split(/[?#]/)[0].replace(/\\\\/g, "/");
      const parts = clean.split("/").filter(Boolean);
      return parts.length ? parts[parts.length - 1] : clean;
    }

    function detectTheme() {
      try {
        const bg = getComputedStyle(document.body).backgroundColor || "";
        const m = bg.match(/rgba?\\((\\d+)\\s*,\\s*(\\d+)\\s*,\\s*(\\d+)/i);
        if (m) {
          const lum = (0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3])) / 255;
          return lum > 0.55 ? "light" : "dark";
        }
      } catch {}
      return "dark";
    }

    function sendThemeToIframe(iframe) {
      try {
        const theme = detectTheme();
        iframe.contentWindow?.postMessage({ type: "dv-theme", theme }, "*");
        const rootStyle = getComputedStyle(document.documentElement);
        const cssVariables = {};
        for (const k of ["--background", "--foreground", "--card", "--secondary", "--border", "--muted-foreground", "--primary"]) {
          const v = rootStyle.getPropertyValue(k).trim();
          if (v) cssVariables[k] = v;
        }
        if (Object.keys(cssVariables).length) {
          iframe.contentWindow?.postMessage({ type: "theme-change", payload: { cssVariables } }, "*");
        }
      } catch {}
    }

    document.addEventListener("click", (ev) => {
      try {
        const el = ev.target && ev.target.closest ? ev.target.closest("a, button, [role='button'], [data-uri], [title]") : null;
        if (!el) return;
        const candidates = [
          el.getAttribute && el.getAttribute("href"),
          el.getAttribute && el.getAttribute("data-uri"),
          el.getAttribute && el.getAttribute("data-path"),
          el.getAttribute && el.getAttribute("title"),
          (el.textContent || "").trim()
        ].filter(Boolean);

        let fullPath = "";
        let name = "";
        for (const c of candidates) {
          const dec = safeDecode(c);
          if (/^(file:\\/\\/|\\/|[A-Za-z]:[\\\\/])/.test(dec) && EXT_RE.test(dec.split(/[?#]/)[0])) {
            fullPath = dec.split(/[?#]/)[0];
            name = basenameOf(fullPath);
            break;
          }
          if (!name && EXT_RE.test(dec)) {
            name = basenameOf(dec);
          }
        }
        if (name && fullPath) {
          clickedByName.set(name, { path: fullPath, ts: Date.now() });
        }
      } catch {}
    }, true);

    function findFallbackNodes() {
      const results = [];
      if (!document.body) return results;
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        const txt = (node.nodeValue || "").trim();
        if (!txt || txt.length > 60) continue;
        if (FALLBACK_TEXTS.has(txt) && node.parentElement) {
          results.push(node.parentElement);
        }
      }
      return results;
    }

    function extractDocInfo(fallbackHost) {
      let file = "";
      let name = "";
      let hint = "";

      const links = Array.from(fallbackHost.querySelectorAll("a"));
      for (const a of links) {
        const dl = safeDecode(a.getAttribute("download") || "");
        const href = safeDecode(a.getAttribute("href") || "");
        const rawTxt = (a.textContent || "").trim();
        const decTxt = safeDecode(rawTxt).replace(/^(下载|Download)\\s*/i, "").trim();

        if (href && /^(file:\\/\\/|\\/|[A-Za-z]:[\\\\/])/.test(href) && EXT_RE.test(href.split(/[?#]/)[0])) {
          file = href.split(/[?#]/)[0];
        }
        for (const cand of [dl, decTxt, href]) {
          if (!cand) continue;
          const b = basenameOf(cand);
          if (EXT_RE.test(b)) {
            name = b;
            break;
          }
        }
        if (name || file) break;
      }

      let pane = fallbackHost.parentElement;
      for (let depth = 0; depth < 6 && pane && pane !== document.body; depth++) {
        const rect = pane.getBoundingClientRect();
        if (rect.width > 240 && rect.height > 260) {
          const headerText = Array.from(pane.querySelectorAll("button, span, a"))
            .slice(0, 60)
            .filter((el) => !fallbackHost.contains(el) && el.children.length <= 2)
            .map((el) => (el.textContent || "").trim())
            .filter((t) => t && t.length < 180 && EXT_RE.test(t) && !FALLBACK_TEXTS.has(t));
          if (headerText.length) {
            const withSep = headerText.find((t) => t.includes(">") || t.includes("›") || t.includes("/"));
            hint = withSep || headerText[0];
            if (!name) name = basenameOf(hint);
            break;
          }
        }
        pane = pane.parentElement;
      }

      if (!file && name && clickedByName.has(name)) {
        file = clickedByName.get(name).path;
      }
      return { file, name, hint };
    }

    function mountForTextEl(textEl) {
      let host = textEl;
      for (let i = 0; i < 8 && host.parentElement && host.parentElement !== document.body; i++) {
        const r = host.getBoundingClientRect();
        if (r.height >= 240 && r.width >= 240) break;
        host = host.parentElement;
      }
      const rect = host.getBoundingClientRect();
      if (rect.width < 180 || rect.height < 140) return;

      const { file, name, hint } = extractDocInfo(host);
      const checkTarget = name || file || hint;
      if (!checkTarget || !EXT_RE.test(checkTarget.split(/[?#]/)[0])) return;

      const docKey = file + "|" + name + "|" + hint;
      let iframe = host.querySelector(":scope > iframe[data-ag-docviewer='1']");
      if (iframe && iframe.getAttribute("data-doc-key") === docKey) return;

      const cs = getComputedStyle(host);
      if (cs.position === "static") host.style.position = "relative";

      const theme = detectTheme();
      const qs = new URLSearchParams({ embed: "1", theme });
      if (file) qs.set("file", file);
      if (name) qs.set("name", name);
      if (hint) qs.set("hint", hint);
      const src = "plugin://docviewer/?" + qs.toString();

      if (!iframe) {
        iframe = document.createElement("iframe");
        iframe.setAttribute("data-ag-docviewer", "1");
        iframe.style.cssText = "position:absolute;inset:0;width:100%;height:100%;border:0;z-index:20;display:block;background:var(--background,#ffffff);";
        iframe.addEventListener("load", () => sendThemeToIframe(iframe));
        host.appendChild(iframe);
      }
      iframe.setAttribute("data-doc-key", docKey);
      iframe.src = src;
    }

    let timer = null;
    function scan() {
      timer = null;
      try {
        for (const el of findFallbackNodes()) mountForTextEl(el);
      } catch {}
    }
    function scheduleScan() {
      if (timer) return;
      timer = setTimeout(scan, 90);
    }

    function startObserver() {
      if (!document.body) return;
      scan();
      new MutationObserver(scheduleScan).observe(document.body, { childList: true, subtree: true, characterData: true });
      new MutationObserver(() => {
        document.querySelectorAll("iframe[data-ag-docviewer='1']").forEach(sendThemeToIframe);
      }).observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
    }

    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", startObserver);
    else startObserver();
  } catch (e) {
    console.warn("[DocumentViewerBridge] init warning:", e);
  }
})();
${PL_END}\n`;
}

export function patchPreloadSource(raw, unpatch = false) {
  const cleaned = stripRange(raw, PL_START, PL_END);
  if (unpatch) return cleaned;
  return cleaned.trimEnd() + "\n" + buildPreloadBridgeSnippet();
}

export function isBridgeInstalled(asarPath) {
  try {
    const cs = extractAsarFile(asarPath, "dist/customScheme.js").toString("utf8");
    const pl = extractAsarFile(asarPath, "dist/preload.js").toString("utf8");
    return cs.includes(CS_START) && pl.includes(PL_START);
  } catch {
    return false;
  }
}

export function transformAsarArchive(srcAsar, outAsar, { unpatch = false } = {}) {
  const stamp = `${process.pid}_${Date.now()}`;
  const staging = path.join(os.tmpdir(), `ag-docviewer-stage-${stamp}`);
  fs.mkdirSync(staging, { recursive: true });

  try {
    extractAllAsar(srcAsar, staging);
    const csPath = path.join(staging, "dist", "customScheme.js");
    const plPath = path.join(staging, "dist", "preload.js");
    if (!fs.existsSync(csPath) || !fs.existsSync(plPath)) {
      throw new Error("ASAR 内缺少 dist/customScheme.js 或 dist/preload.js。");
    }

    const csNew = patchCustomSchemeSource(fs.readFileSync(csPath, "utf8"), unpatch);
    const plNew = patchPreloadSource(fs.readFileSync(plPath, "utf8"), unpatch);

    new vm.Script(csNew, { filename: "dist/customScheme.js" });
    new vm.Script(plNew, { filename: "dist/preload.js" });

    fs.writeFileSync(csPath, csNew, "utf8");
    fs.writeFileSync(plPath, plNew, "utf8");

    const unpackedPaths = collectUnpackedSet(srcAsar);
    createAsarPackage(staging, outAsar, { unpackedPaths });

    const beforeFiles = listAsarFiles(srcAsar);
    const allowed = new Set(["dist/customScheme.js", "dist/preload.js"]);
    let verified = 0;
    for (const { path: rel, info } of beforeFiles) {
      if (!allowed.has(rel) && !info.unpacked) {
        if (sha(extractAsarFile(srcAsar, rel)) !== sha(extractAsarFile(outAsar, rel))) {
          throw new Error(`校验失败：非目标文件发生变化 (${rel})`);
        }
      }
      verified++;
    }

    new vm.Script(extractAsarFile(outAsar, "dist/customScheme.js").toString("utf8"), { filename: "dist/customScheme.js" });
    new vm.Script(extractAsarFile(outAsar, "dist/preload.js").toString("utf8"), { filename: "dist/preload.js" });

    return {
      ok: true,
      mode: unpatch ? "unpatch" : "patch",
      verifiedFiles: verified,
      outSha256: sha(fs.readFileSync(outAsar)),
      outSize: fs.statSync(outAsar).size,
    };
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}
