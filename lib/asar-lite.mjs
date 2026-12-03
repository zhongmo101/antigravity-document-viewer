/**
 * Minimal, zero-dependency Electron ASAR archive reader & writer in pure Node.js.
 * Preserves unpacked file flags and computes SHA-256 block integrity metadata.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export function readAsarHeader(archivePath) {
  const fd = fs.openSync(archivePath, "r");
  try {
    const pre = Buffer.alloc(16);
    fs.readSync(fd, pre, 0, 16, 0);
    const jsonSize = pre.readUInt32LE(12);
    const padding = (4 - (jsonSize % 4)) % 4;
    const jsonBuf = Buffer.alloc(jsonSize);
    fs.readSync(fd, jsonBuf, 0, jsonSize, 16);
    const header = JSON.parse(jsonBuf.toString("utf8"));
    return { header, baseOffset: 16 + jsonSize + padding };
  } finally {
    fs.closeSync(fd);
  }
}

function findNode(header, relPath) {
  const parts = String(relPath).replace(/^[/\\]+/, "").split(/[/\\]+/).filter(Boolean);
  let cur = header;
  for (const part of parts) {
    if (!cur?.files || !Object.prototype.hasOwnProperty.call(cur.files, part)) {
      throw new Error(`File not found in ASAR: ${relPath}`);
    }
    cur = cur.files[part];
  }
  return cur;
}

export function listAsarFiles(archivePath) {
  const { header } = readAsarHeader(archivePath);
  const out = [];
  const walk = (node, prefix) => {
    for (const [name, info] of Object.entries(node.files || {})) {
      const rel = prefix ? `${prefix}/${name}` : name;
      if (info.files) {
        walk(info, rel);
      } else {
        out.push({ path: rel, info });
      }
    }
  };
  walk(header, "");
  return out;
}

export function extractAsarFile(archivePath, relPath) {
  const { header, baseOffset } = readAsarHeader(archivePath);
  const node = findNode(header, relPath);
  if (node.unpacked) {
    const unpackedFile = path.join(`${archivePath}.unpacked`, relPath);
    if (fs.existsSync(unpackedFile)) return fs.readFileSync(unpackedFile);
    return Buffer.alloc(node.size || 0);
  }
  const buf = Buffer.alloc(node.size || 0);
  const fd = fs.openSync(archivePath, "r");
  try {
    if (buf.length > 0) {
      fs.readSync(fd, buf, 0, buf.length, baseOffset + Number(node.offset));
    }
    return buf;
  } finally {
    fs.closeSync(fd);
  }
}

export function extractAllAsar(archivePath, destDir) {
  const { header, baseOffset } = readAsarHeader(archivePath);
  const fd = fs.openSync(archivePath, "r");
  try {
    const walk = (node, currentDir, relDir) => {
      fs.mkdirSync(currentDir, { recursive: true });
      for (const [name, info] of Object.entries(node.files || {})) {
        const target = path.join(currentDir, name);
        const rel = relDir ? `${relDir}/${name}` : name;
        if (info.files) {
          walk(info, target, rel);
        } else if (info.unpacked) {
          const unpackedSrc = path.join(`${archivePath}.unpacked`, rel);
          fs.mkdirSync(path.dirname(target), { recursive: true });
          if (fs.existsSync(unpackedSrc)) {
            fs.copyFileSync(unpackedSrc, target);
          } else {
            fs.writeFileSync(target, Buffer.alloc(0));
          }
        } else {
          const buf = Buffer.alloc(info.size || 0);
          if (buf.length > 0) {
            fs.readSync(fd, buf, 0, buf.length, baseOffset + Number(info.offset));
          }
          fs.writeFileSync(target, buf);
        }
      }
    };
    walk(header, destDir, "");
  } finally {
    fs.closeSync(fd);
  }
}

export function collectUnpackedSet(archivePath) {
  const { header } = readAsarHeader(archivePath);
  const unpacked = new Set();
  const walk = (node, prefix) => {
    for (const [name, info] of Object.entries(node.files || {})) {
      const rel = prefix ? `${prefix}/${name}` : name;
      if (info.unpacked) unpacked.add(rel);
      if (info.files) walk(info, rel);
    }
  };
  walk(header, "");
  return unpacked;
}

export function createAsarPackage(srcDir, destAsar, { unpackedPaths = new Set() } = {}) {
  let offset = 0;
  const chunks = [];
  const blockSize = 4 * 1024 * 1024;

  const build = (currentDir, relPosix) => {
    const files = {};
    const entries = fs.readdirSync(currentDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      const childPosix = relPosix ? `${relPosix}/${entry.name}` : entry.name;
      const isUnpacked = unpackedPaths.has(childPosix);
      if (entry.isDirectory()) {
        const dirNode = { files: build(fullPath, childPosix) };
        if (isUnpacked) dirNode.unpacked = true;
        files[entry.name] = dirNode;
      } else if (entry.isFile()) {
        const buf = fs.readFileSync(fullPath);
        const hash = crypto.createHash("sha256").update(buf).digest("hex");
        const blocks = [];
        for (let i = 0; i < buf.length; i += blockSize) {
          blocks.push(crypto.createHash("sha256").update(buf.subarray(i, i + blockSize)).digest("hex"));
        }
        if (blocks.length === 0) {
          blocks.push(crypto.createHash("sha256").update(Buffer.alloc(0)).digest("hex"));
        }
        const integrity = { algorithm: "SHA256", hash, blockSize, blocks };
        if (isUnpacked) {
          files[entry.name] = { size: buf.length, unpacked: true, integrity };
        } else {
          files[entry.name] = { size: buf.length, offset: String(offset), integrity };
          offset += buf.length;
          chunks.push(buf);
        }
      }
    }
    return files;
  };

  const headerObj = { files: build(srcDir, "") };
  const jsonBuf = Buffer.from(JSON.stringify(headerObj), "utf8");
  const jsonSize = jsonBuf.length;
  const padding = (4 - (jsonSize % 4)) % 4;
  const alignedSize = jsonSize + padding;
  const headerBuf = Buffer.alloc(16 + alignedSize);
  headerBuf.writeUInt32LE(4, 0);
  headerBuf.writeUInt32LE(8 + alignedSize, 4);
  headerBuf.writeUInt32LE(4 + alignedSize, 8);
  headerBuf.writeUInt32LE(jsonSize, 12);
  jsonBuf.copy(headerBuf, 16);

  const fd = fs.openSync(destAsar, "w");
  try {
    fs.writeSync(fd, headerBuf);
    for (const chunk of chunks) {
      fs.writeSync(fd, chunk);
    }
  } finally {
    fs.closeSync(fd);
  }
}
