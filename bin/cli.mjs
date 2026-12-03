#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findAsarPath, isBridgeInstalled, transformAsarArchive } from "../lib/inline-bridge.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

function getPluginTargetDir(isWorkspace = false) {
  if (isWorkspace) {
    return path.join(process.cwd(), ".gemini", "plugins", "document-viewer");
  }
  return path.join(os.homedir(), ".gemini", "config", "plugins", "document-viewer");
}

function getRuntimeFile() {
  return path.join(
    os.homedir(),
    ".gemini",
    "antigravity",
    "sidecar_data",
    "document-viewer",
    "viewer",
    "data",
    "runtime.json"
  );
}

function installPlugin(isWorkspace = false) {
  const vendorDir = path.join(repoRoot, "sidecars", "viewer", "vendor");
  if (!fs.existsSync(path.join(vendorDir, "pdf.min.mjs"))) {
    throw new Error("缺少离线渲染依赖 sidecars/viewer/vendor/，请先执行 npm run build:vendor");
  }

  const dest = getPluginTargetDir(isWorkspace);
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(dest, { recursive: true });

  for (const rel of [
    "plugin.json",
    "LICENSE",
    "THIRD_PARTY_NOTICES.md",
    "README.md",
    "assets",
    "skills",
    "sidecars",
  ]) {
    const src = path.join(repoRoot, rel);
    if (fs.existsSync(src)) {
      fs.cpSync(src, path.join(dest, rel), { recursive: true });
    }
  }

  console.log(`✅ 已安装 Antigravity Document Viewer（纯前端零外部依赖版）`);
  console.log(`   目标路径: ${dest}`);
  console.log(`   无需重启即可在 Antigravity 侧栏「文档浏览器」中使用！`);
}

function uninstallPlugin(isWorkspace = false) {
  const dest = getPluginTargetDir(isWorkspace);
  if (fs.existsSync(dest)) {
    fs.rmSync(dest, { recursive: true, force: true });
    console.log(`✅ 已卸载插件: ${dest}`);
  } else {
    console.log(`ℹ️ 插件未安装: ${dest}`);
  }
}

function showStatus(explicitAsar = "") {
  const globalDir = getPluginTargetDir(false);
  const installed = fs.existsSync(path.join(globalDir, "plugin.json"));
  const vendorOk = fs.existsSync(path.join(globalDir, "sidecars", "viewer", "vendor", "pdf.min.mjs"));
  let runtime = null;
  const rtFile = getRuntimeFile();
  if (fs.existsSync(rtFile)) {
    try { runtime = JSON.parse(fs.readFileSync(rtFile, "utf8")); } catch {}
  }
  let asarPath = null;
  let inlineBridge = false;
  try {
    asarPath = findAsarPath(explicitAsar);
    inlineBridge = isBridgeInstalled(asarPath);
  } catch {}

  console.log(JSON.stringify({
    pluginInstalled: installed,
    pluginDir: globalDir,
    offlineVendorReady: vendorOk,
    sidecarRuntime: runtime ? { origin: runtime.origin, pid: runtime.pid, engine: runtime.engine || "unknown" } : null,
    asarPath,
    inlineBridgeEnabled: inlineBridge,
  }, null, 2));
}

function applyBridge(unpatch, args) {
  const pathIdx = args.indexOf("--path");
  const explicitPath = pathIdx >= 0 ? args[pathIdx + 1] : "";
  const forceMac = args.includes("--force-mac-asar");
  const asarPath = findAsarPath(explicitPath);

  if (process.platform === "darwin" && !forceMac) {
    const plist = path.resolve(asarPath, "..", "..", "Info.plist");
    if (fs.existsSync(plist) && fs.readFileSync(plist, "utf8").includes("ElectronAsarIntegrity")) {
      throw new Error(
        "检测到 macOS 应用包启用了 ElectronAsarIntegrity，修改 app.asar 会破坏官方签名。" +
        "建议直接使用免改盘侧栏模式；如明确需要测试请追加 --force-mac-asar。"
      );
    }
  }

  const bakPath = `${asarPath}.docviewer.bak`;
  if (!unpatch && !fs.existsSync(bakPath)) {
    fs.copyFileSync(asarPath, bakPath);
    console.log(`📦 已创建桥接前备份: ${bakPath}`);
  }

  const tmpOut = path.join(os.tmpdir(), `app.asar.docviewer.${process.pid}.${Date.now()}`);
  try {
    const report = transformAsarArchive(asarPath, tmpOut, { unpatch });
    fs.copyFileSync(tmpOut, asarPath);
    console.log(`✅ ${unpatch ? "已移除" : "已启用"}点击对话链接原地预览桥接`);
    console.log(`   目标: ${asarPath} (已校验 ${report.verifiedFiles} 个文件, SHA256: ${report.outSha256})`);
    console.log(`   请重启 Antigravity 客户端使其生效。`);
  } finally {
    fs.rmSync(tmpOut, { force: true });
  }
}

function printHelp() {
  console.log(`
Antigravity Document Viewer CLI (Pure-JS, Zero Native App Dependencies)

用法:
  node bin/cli.mjs install [--workspace]               安装纯原生侧栏插件（默认全局，零改盘）
  node bin/cli.mjs uninstall [--workspace]             卸载侧栏插件
  node bin/cli.mjs status [--path <app.asar>]          查看插件、侧栏与桥接状态
  node bin/cli.mjs enable-inline-preview [--path ...]  [可选] 启用点击对话文件链接原地预览桥接
  node bin/cli.mjs disable-inline-preview [--path ...] [可选] 移除原地预览桥接
`);
}

const args = process.argv.slice(2);
const cmd = args[0] || "--help";
const isWorkspace = args.includes("--workspace") || args.includes("-w");

try {
  if (cmd === "install") {
    installPlugin(isWorkspace);
  } else if (cmd === "uninstall") {
    uninstallPlugin(isWorkspace);
  } else if (cmd === "status") {
    const pathIdx = args.indexOf("--path");
    showStatus(pathIdx >= 0 ? args[pathIdx + 1] : "");
  } else if (cmd === "enable-inline-preview") {
    applyBridge(false, args);
  } else if (cmd === "disable-inline-preview") {
    applyBridge(true, args);
  } else {
    printHelp();
  }
} catch (err) {
  console.error(`❌ 执行失败: ${err.message}`);
  process.exit(1);
}
