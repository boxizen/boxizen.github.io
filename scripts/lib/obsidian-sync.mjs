import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parse, stringify } from "yaml";
import { validateWorkItem } from "../../src/lib/works-logic.mjs";
import { createS3MediaClient, resolveS3MediaConfig } from "./s3-media.mjs";

const groups = ["pages", "posts", "trips", "projects", "takes"];
const hidden = (name) => /^[._]/.test(name);
const slugPattern = /^[\p{L}\p{N}_-]+$/u;
const ALLOWED_MEDIA_EXT =
  /^\.(webp|png|jpe?g|gif|avif|svg|heic|heif|mp4|webm|mp3|m4a)$/i;
const HEIC_IMAGE_EXT = /^\.(heic|heif)$/i;
const SANITIZABLE_IMAGE_EXT = /^\.(webp|jpe?g|png)$/i;
const LOGO_IMAGE_EXT = /^\.(png|jpe?g|webp|heic|heif)$/i;
const AUTO_OPTIMIZE_VIDEO_EXT = /^\.mp4$/i;
const LARGE_MEDIA_BYTES = 1024 * 1024; // 1 MB threshold for streaming hash + size/mtime fast skip
const VIDEO_OPTIMIZE_PRESET_VERSION = "web-opt-v1";
const HEIC_OPTIMIZE_PRESET_VERSION = "heic-webp-1600-q84-v2";
const IMAGE_SANITIZE_PRESET_VERSION = "img-webp-1600-q84-v2";
const LOGO_OPTIMIZE_PRESET_VERSION = "logo-webp-128-q90-v1";
export const DEFAULT_AUTO_OPTIMIZE_IMAGE_THRESHOLD_BYTES = 500 * 1024;
const IMAGE_OUTPUT_SOFT_CAP_BYTES = 460 * 1024;
const LOGO_OUTPUT_SOFT_CAP_BYTES = 10 * 1024;
export const DEFAULT_AUTO_OPTIMIZE_VIDEO_THRESHOLD_BYTES = 38 * 1024 * 1024;
export const DEFAULT_MAX_SYNCED_ASSET_BYTES = 48 * 1024 * 1024;
export const DEFAULT_S3_MAX_SYNCED_ASSET_BYTES = 200 * 1024 * 1024;
const DEFAULT_VIDEO_OPTIMIZE_TARGET_CAP_BYTES = 45 * 1024 * 1024;
const OPTIMIZE_VIDEO_SWIFT = fileURLToPath(
  new URL("./optimize-video.swift", import.meta.url),
);
const HEIC_TO_JPEG_SWIFT = fileURLToPath(
  new URL("./heic-to-jpeg.swift", import.meta.url),
);

export function isDraft(value) {
  if (value === undefined || value === null || value === false) return false;
  if (typeof value === "string" && value.trim().toLowerCase() === "false")
    return false;
  return true;
}

export function parseBlockedTerms(raw) {
  if (!raw) return [];
  const items = Array.isArray(raw) ? raw : String(raw).split(/[,，\r\n]+/);
  const seen = new Set();
  const terms = [];
  for (const item of items) {
    const term = String(item).trim();
    if (!term) continue;
    const key = term.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    terms.push(term);
  }
  return terms;
}

export function parseNote(text) {
  const match = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(
    text,
  );
  if (!match) return;
  const data = parse(match[1]);
  if (data?.publish === true && !isDraft(data.draft)) {
    if (data.draft !== undefined && data.draft !== null) data.draft = false;
    return { data, body: text.slice(match[0].length) };
  }
}

export function check(text, blockedTerms = []) {
  if (
    /\/Users\/|[A-Za-z]:\\|02\s*主题|01\s*资产管理|\/home\/|file:\/\//i.test(
      text,
    )
  )
    throw Error("敏感路径");
  const terms = parseBlockedTerms(blockedTerms);
  if (terms.length) {
    const lower = text.toLowerCase();
    for (const term of terms) {
      if (lower.includes(term.toLowerCase())) throw Error("命中敏感屏蔽词");
    }
  }
}

export function links(body, index) {
  return body.replace(
    /\[\[([^\]|]+)(?:\|([^\]]*))?\]\]/g,
    (_, target, label) => {
      const name = target.split(/[\\/]/).pop().replace(/\.md$/i, "");
      const slug = index.get(target.replace(/\.md$/i, ""));
      return label || (slug ? "[" + name + "](/posts/" + slug + ")" : name);
    },
  );
}

function inside(root, relative) {
  let dir = root;
  for (const part of relative.split("/")) {
    if (!part || hidden(part) || part.includes("\\")) throw Error("越界路径");
    dir = path.join(dir, part);
    if (fs.lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink())
      throw Error("拒绝符号链接 " + relative);
  }
  return dir;
}

function walk(root, relative, visit, fail) {
  let dir;
  try {
    dir = inside(root, relative);
  } catch (e) {
    fail(relative, e);
    return;
  }
  if (!fs.existsSync(dir)) return;
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    if (hidden(f.name)) continue;
    const key = relative + "/" + f.name;
    if (f.isSymbolicLink()) fail(key, Error("拒绝符号链接"));
    else if (f.isDirectory()) walk(root, key, visit, fail);
    else if (f.isFile()) visit(key);
  }
}

function hashFileHex(filePath, size, salt = "") {
  const hash = createHash("sha256");
  if (salt) hash.update(salt);
  if (size < LARGE_MEDIA_BYTES) {
    hash.update(fs.readFileSync(filePath));
    return hash.digest("hex");
  }
  const fd = fs.openSync(filePath, "r");
  const chunk = Buffer.allocUnsafe(1024 * 1024);
  try {
    let read = 0;
    while ((read = fs.readSync(fd, chunk, 0, chunk.length, null)) > 0) {
      hash.update(read === chunk.length ? chunk : chunk.subarray(0, read));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest("hex");
}

function formatMiB(bytes) {
  return (bytes / (1024 * 1024)).toFixed(2) + " MiB";
}

export function assetPath(ref, note) {
  const raw = String(ref ?? "")
    .trim()
    .replace(/^!\[\[([^|\]]+).*$/, "$1")
    .replace(/^<|>$/g, "");
  if (/^[a-z]+:\/\//i.test(raw) || raw.startsWith("/"))
    throw Error("附件越界或格式不支持 " + ref);
  const value = decodeURIComponent(raw).replace(/^\.\//, "");
  const rel = value.startsWith("../")
    ? path.posix.join(path.posix.dirname(note), value)
    : value.includes("/")
      ? value
      : "assets/" + value;
  if (
    !rel.startsWith("assets/") ||
    !ALLOWED_MEDIA_EXT.test(path.extname(rel)) ||
    rel.split("/").some(hidden)
  )
    throw Error("附件越界或格式不支持 " + ref);
  return rel;
}

export function isSafeHttpUrl(raw) {
  if (typeof raw !== "string") return false;
  const s = raw.trim();
  if (!s || /[\u0000-\u001f\u007f\\]/.test(s)) return false;
  try {
    const u = new URL(s);
    return (
      (u.protocol === "https:" || u.protocol === "http:") &&
      !u.username &&
      !u.password
    );
  } catch {
    return false;
  }
}

function rewriteFrontmatterMedia(data, resolveMedia) {
  if (typeof data.cover === "string" && data.cover.trim()) {
    data.cover = resolveMedia(data.cover);
  }
  if (Array.isArray(data.heroSlides)) {
    for (const slide of data.heroSlides) {
      if (slide && typeof slide.image === "string" && slide.image.trim()) {
        slide.image = resolveMedia(slide.image);
      }
    }
  }
  if (Array.isArray(data.photos)) {
    for (const photo of data.photos) {
      if (photo && typeof photo.image === "string" && photo.image.trim()) {
        photo.image = resolveMedia(photo.image);
      }
    }
  }
  if (Array.isArray(data.projects)) {
    for (const project of data.projects) {
      if (!project || typeof project !== "object") continue;
      if (project.url !== undefined && project.url !== null) {
        if (!isSafeHttpUrl(project.url)) {
          throw Error(
            "项目链接协议不安全（仅允许 http/https）：" + String(project.url),
          );
        }
        project.url = project.url.trim();
      }
      if (typeof project.logo === "string" && project.logo.trim()) {
        project.logo = resolveMedia(project.logo, { kind: "logo" });
      }
    }
  }
  if (Array.isArray(data.items)) {
    for (const item of data.items) {
      if (!item || typeof item !== "object") continue;
      validateWorkItem(item);
      if (item.url !== undefined && item.url !== null && String(item.url).trim() !== "") {
        if (!isSafeHttpUrl(item.url)) {
          throw Error(
            "作品链接协议不安全（仅允许 http/https）：" + String(item.url),
          );
        }
        item.url = item.url.trim();
      }
      for (const field of ["poster", "video", "audio"]) {
        if (typeof item[field] === "string" && item[field].trim()) {
          item[field] = resolveMedia(item[field]);
        }
      }
    }
  }
}

function runVideoOptimizer(srcPath, dstPath, capBytes) {
  if (process.platform !== "darwin") {
    throw Error("非 macOS 环境无法自动转码超大视频");
  }
  execFileSync(
    "swift",
    [OPTIMIZE_VIDEO_SWIFT, srcPath, dstPath, String(capBytes)],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
}

const MARKER_EXIF_CHUNK = Buffer.from("EXIF");
const MARKER_XMP_CHUNK = Buffer.from("XMP ");
const MARKER_JPEG_EXIF = Buffer.from("Exif\0\0");
const MARKER_XMP_NS = Buffer.from("http://ns.adobe.com/xap/1.0/");

export function hasExifOrXmpMetadata(filePath, ext = path.extname(filePath)) {
  const lowerExt = String(ext || "").toLowerCase();
  if (!SANITIZABLE_IMAGE_EXT.test(lowerExt)) return false;
  const buf = fs.readFileSync(filePath);
  if (lowerExt === ".webp") {
    if (
      buf.length >= 12 &&
      buf.subarray(0, 4).toString("ascii") === "RIFF" &&
      buf.subarray(8, 12).toString("ascii") === "WEBP"
    ) {
      let off = 12;
      while (off + 8 <= buf.length) {
        const fourcc = buf.subarray(off, off + 4).toString("ascii");
        if (fourcc === "EXIF" || fourcc === "XMP ") return true;
        const chunkSize = buf.readUInt32LE(off + 4);
        const next = off + 8 + chunkSize + (chunkSize % 2);
        if (next <= off || next > buf.length) {
          return (
            buf.includes(MARKER_EXIF_CHUNK) || buf.includes(MARKER_XMP_CHUNK)
          );
        }
        off = next;
      }
      return false;
    }
    return buf.includes(MARKER_EXIF_CHUNK) || buf.includes(MARKER_XMP_CHUNK);
  }
  if (lowerExt === ".png") {
    if (
      buf.length >= 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47
    ) {
      let off = 8;
      while (off + 12 <= buf.length) {
        const chunkLen = buf.readUInt32BE(off);
        const type = buf.subarray(off + 4, off + 8).toString("ascii");
        const dataEnd = off + 8 + chunkLen;
        if (dataEnd + 4 > buf.length) break;
        if (type === "eXIf") return true;
        if (type === "iTXt" || type === "tEXt" || type === "zTXt") {
          const chunkData = buf.subarray(off + 8, dataEnd);
          if (
            chunkData.includes(MARKER_XMP_NS) ||
            chunkData.includes(Buffer.from("XML:com.adobe.xmp"))
          ) {
            return true;
          }
        }
        if (type === "IEND") break;
        off = dataEnd + 4;
      }
      return false;
    }
    return false;
  }
  // JPEG (.jpg / .jpeg)
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xd8) {
    let off = 2;
    while (off + 4 <= buf.length) {
      if (buf[off] !== 0xff) break;
      while (off < buf.length && buf[off] === 0xff) off++;
      if (off >= buf.length) break;
      const marker = buf[off++];
      if (marker === 0xd9 || marker === 0xda) break; // EOI / SOS
      if (marker >= 0xd0 && marker <= 0xd7) continue; // RST
      if (off + 2 > buf.length) break;
      const segLen = buf.readUInt16BE(off);
      if (segLen < 2 || off + segLen > buf.length) break;
      if (marker === 0xe1) {
        const seg = buf.subarray(off + 2, off + segLen);
        if (
          seg.includes(MARKER_JPEG_EXIF) ||
          seg.includes(MARKER_XMP_NS) ||
          seg.includes(MARKER_EXIF_CHUNK) ||
          seg.includes(MARKER_XMP_CHUNK)
        ) {
          return true;
        }
      }
      off += segLen;
    }
    return false;
  }
  return (
    buf.includes(MARKER_JPEG_EXIF) ||
    buf.includes(MARKER_XMP_NS) ||
    buf.includes(MARKER_EXIF_CHUNK) ||
    buf.includes(MARKER_XMP_CHUNK)
  );
}

function runHeicToWebpConverter(srcPath, dstPath) {
  if (process.platform !== "darwin") {
    throw Error("非 macOS 环境无法自动转换与脱敏图片");
  }
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "boxi-img-"));
  const tmpJpg = path.join(workDir, "converted.jpg");
  try {
    execFileSync(
      "swift",
      [HEIC_TO_JPEG_SWIFT, srcPath, tmpJpg, "1600"],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    execFileSync(
      "cwebp",
      ["-q", "84", "-metadata", "none", tmpJpg, "-o", dstPath],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    if (fs.statSync(dstPath).size > IMAGE_OUTPUT_SOFT_CAP_BYTES) {
      execFileSync(
        "cwebp",
        ["-q", "76", "-m", "6", "-metadata", "none", tmpJpg, "-o", dstPath],
        { stdio: ["ignore", "pipe", "pipe"] },
      );
    }
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

function runLogoToWebpConverter(srcPath, dstPath) {
  const ext = path.extname(srcPath).toLowerCase();
  if (HEIC_IMAGE_EXT.test(ext)) {
    if (process.platform !== "darwin") {
      throw Error("非 macOS 环境无法自动转换 HEIC Logo");
    }
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "boxi-logo-"));
    const tmpJpg = path.join(workDir, "logo.jpg");
    try {
      execFileSync("swift", [HEIC_TO_JPEG_SWIFT, srcPath, tmpJpg, "256"], {
        stdio: ["ignore", "pipe", "pipe"],
      });
      execFileSync(
        "cwebp",
        [
          "-q",
          "90",
          "-m",
          "6",
          "-resize",
          "128",
          "128",
          "-metadata",
          "none",
          tmpJpg,
          "-o",
          dstPath,
        ],
        { stdio: ["ignore", "pipe", "pipe"] },
      );
    } finally {
      fs.rmSync(workDir, { recursive: true, force: true });
    }
    return;
  }
  execFileSync(
    "cwebp",
    [
      "-q",
      "90",
      "-alpha_q",
      "100",
      "-m",
      "6",
      "-resize",
      "128",
      "128",
      "-metadata",
      "none",
      srcPath,
      "-o",
      dstPath,
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  if (fs.statSync(dstPath).size > LOGO_OUTPUT_SOFT_CAP_BYTES) {
    execFileSync(
      "cwebp",
      [
        "-q",
        "78",
        "-alpha_q",
        "90",
        "-m",
        "6",
        "-resize",
        "128",
        "128",
        "-metadata",
        "none",
        srcPath,
        "-o",
        dstPath,
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
  }
}

export async function sync({
  source,
  dest,
  dry = false,
  blockedTerms,
  autoOptimizeImageThresholdBytes = DEFAULT_AUTO_OPTIMIZE_IMAGE_THRESHOLD_BYTES,
  autoOptimizeVideoThresholdBytes = DEFAULT_AUTO_OPTIMIZE_VIDEO_THRESHOLD_BYTES,
  maxSyncedAssetBytes,
  optimizeVideo = runVideoOptimizer,
  convertHeic = runHeicToWebpConverter,
  convertImage,
  convertLogo = runLogoToWebpConverter,
  s3,
  fetchImpl,
}) {
  const imageConverter = convertImage ?? convertHeic;
  const logoConverter = convertLogo ?? runLogoToWebpConverter;
  let s3Client = null;
  try {
    const rawS3 = s3 === undefined ? process.env : s3;
    const s3Config = resolveS3MediaConfig(rawS3);
    if (s3Config) {
      s3Client = createS3MediaClient(s3Config, fetchImpl ? { fetchImpl } : {});
    }
  } catch (e) {
    return {
      errors: ["s3-config " + e.message],
      events: ["检测到错误，已暂停清理旧文章及附件"],
    };
  }
  const effectiveMaxSyncedAssetBytes =
    maxSyncedAssetBytes ??
    (s3Client
      ? DEFAULT_S3_MAX_SYNCED_ASSET_BYTES
      : DEFAULT_MAX_SYNCED_ASSET_BYTES);
  if (fs.lstatSync(source).isSymbolicLink()) throw Error("源根不能是符号链接");
  const root = fs.realpathSync(source),
    out = fs.realpathSync(dest);
  if ([root, out].some((p, i) => ([out, root][i] + "/").startsWith(p + "/")))
    throw Error("源和目标不能重叠");
  const terms = parseBlockedTerms(
    blockedTerms ?? process.env.OBSIDIAN_BLOCKED_TERMS,
  );
  const notes = [],
    events = [],
    errors = [],
    desired = new Map(),
    desiredS3 = new Map(),
    index = new Map();
  const mediaHashCache = new Map();
  const fail = (key, e) => errors.push(key + " " + e.message);

  for (const group of groups)
    walk(
      root,
      group,
      (key) => {
        if (
          !key.endsWith(".md") ||
          /^readme(?:\.md)+$/i.test(path.basename(key))
        )
          return;
        try {
          const note = parseNote(fs.readFileSync(inside(root, key), "utf8"));
          if (!note) return events.push("跳过 " + key);
          const { data } = note;
          check(JSON.stringify(data) + "\n" + note.body, terms);
          const assets = new Map();
          const s3Assets = new Map();

          function resolveMedia(ref, opts = {}) {
            const rel = assetPath(ref, key),
              file = inside(root, rel);
            const realFile = fs.realpathSync(file);
            if (
              !realFile.startsWith(root + "/assets/") ||
              !fs.statSync(file).isFile()
            )
              throw Error("非法附件");
            const stat = fs.statSync(file);
            const ext = path.extname(file).toLowerCase();
            const isLogo = opts.kind === "logo";
            const needsLogoConvert = isLogo && LOGO_IMAGE_EXT.test(ext);
            const isHeic = !needsLogoConvert && HEIC_IMAGE_EXT.test(ext);
            const needsRasterSanitize =
              !needsLogoConvert &&
              SANITIZABLE_IMAGE_EXT.test(ext) &&
              (stat.size > autoOptimizeImageThresholdBytes ||
                hasExifOrXmpMetadata(realFile, ext));
            const needsImageConvert =
              needsLogoConvert || isHeic || needsRasterSanitize;
            const needsVideoOptimize =
              AUTO_OPTIMIZE_VIDEO_EXT.test(ext) &&
              stat.size > autoOptimizeVideoThresholdBytes;
            if (
              !needsVideoOptimize &&
              !needsImageConvert &&
              stat.size > effectiveMaxSyncedAssetBytes
            ) {
              throw Error(
                `附件超过体积上限（${formatMiB(stat.size)} > ${formatMiB(effectiveMaxSyncedAssetBytes)}）：${rel}`,
              );
            }
            const presetSalt = needsLogoConvert
              ? LOGO_OPTIMIZE_PRESET_VERSION
              : isHeic
                ? HEIC_OPTIMIZE_PRESET_VERSION
                : needsRasterSanitize
                  ? IMAGE_SANITIZE_PRESET_VERSION
                  : needsVideoOptimize
                    ? VIDEO_OPTIMIZE_PRESET_VERSION
                    : "";
            const cacheKey = realFile + (presetSalt ? "::" + presetSalt : "");
            let digest = mediaHashCache.get(cacheKey);
            if (!digest) {
              digest = hashFileHex(
                realFile,
                stat.size,
                presetSalt ? presetSalt + "\0" : "",
              ).slice(0, 20);
              mediaHashCache.set(cacheKey, digest);
            }
            const outExt = needsImageConvert ? ".webp" : ext;
            const filename = digest + outExt;
            if (s3Client) {
              const objectKey = s3Client.config.prefix
                ? `${s3Client.config.prefix}/${filename}`
                : filename;
              const publicUrl = s3Client.getPublicUrl(objectKey);
              s3Assets.set(objectKey, {
                kind: "s3-media",
                objectKey,
                rel,
                srcPath: realFile,
                size: stat.size,
                isHeic,
                needsLogoConvert,
                needsImageConvert,
                needsVideoOptimize,
              });
              return publicUrl;
            }
            const url = "/blog-assets/" + filename;
            assets.set("public" + url, {
              kind: "media",
              rel,
              srcPath: realFile,
              size: stat.size,
              atime: stat.atime,
              mtime: stat.mtime,
              mtimeMs: stat.mtimeMs,
              isHeic,
              needsLogoConvert,
              needsImageConvert,
              needsVideoOptimize,
            });
            return url;
          }

          rewriteFrontmatterMedia(data, resolveMedia);

          const body = note.body.replace(
            /!\[\[([^\]|]+)(?:\|([^\]]*))?\]\]|!\[([^\]]*)\]\((<[^>]+>|[^)]+)\)/g,
            (_, wiki, alt, md, ref) =>
              "![" + (alt || md || "") + "](" + resolveMedia(wiki || ref) + ")",
          );
          if (/!\[\[|!\[[^\]]*\]\[|<img\b/i.test(body))
            throw Error("不支持的图片引用");
          const name = path.basename(key, ".md"),
            slug = data.slug ?? name.replace(/\s+/g, "-");
          if (["posts", "trips"].includes(group)) {
            if (typeof slug !== "string" || !slugPattern.test(slug))
              throw Error("无效 slug");
            data.slug = slug;
            if (group === "posts")
              for (const alias of [name, slug, data.title, key.slice(0, -3)])
                index.set(alias, slug);
          }
          notes.push({ key, data, body, assets, s3Assets });
        } catch (e) {
          fail(key, e);
        }
      },
      fail,
    );

  for (const { key, data, body, assets, s3Assets } of notes) {
    try {
      const text = "---\n" + stringify(data) + "---\n" + links(body, index);
      check(text, terms);
      desired.set("src/content/" + key, Buffer.from(text));
      for (const [k, v] of assets) desired.set(k, v);
      for (const [k, v] of s3Assets) desiredS3.set(k, v);
    } catch (e) {
      fail(key, e);
    }
  }

  // Only these generated trees belong to sync. Validate all destinations before changing disk.
  const stale = [];
  for (const tree of [
    ...groups.map((g) => "src/content/" + g),
    "public/blog-assets",
  ]) {
    walk(
      out,
      tree,
      (key) => {
        if (
          !desired.has(key) &&
          (key.endsWith(".md") || key.startsWith("public/blog-assets/"))
        )
          stale.push(key);
      },
      (_, e) => {
        throw e;
      },
    );
  }

  const changes = [];
  const videoCapBytes = Math.min(
    DEFAULT_VIDEO_OPTIMIZE_TARGET_CAP_BYTES,
    effectiveMaxSyncedAssetBytes,
  );
  for (const [key, value] of desired) {
    const file = inside(out, key),
      exists = fs.existsSync(file);
    if (Buffer.isBuffer(value)) {
      if (exists && fs.readFileSync(file).equals(value)) {
        events.push("跳过 " + key);
        continue;
      }
      events.push((exists ? "更新 " : "新增 ") + key);
      changes.push({ key, file, value });
    } else if (value && value.kind === "media") {
      if (value.needsImageConvert) {
        if (exists) {
          const dstStat = fs.statSync(file);
          if (dstStat.size > 0 && dstStat.size <= effectiveMaxSyncedAssetBytes) {
            events.push(
              "跳过 " +
                key +
                (value.needsLogoConvert
                  ? "（已命中 Logo WebP 缓存）"
                  : "（已命中 WebP 转换缓存）"),
            );
            continue;
          }
        }
        const actionLabel = value.needsLogoConvert
          ? "Logo→128×128 WebP 压缩"
          : value.isHeic
            ? "HEIC→WebP 脱敏转换"
            : "图片→WebP 脱敏轻量化";
        if (dry) {
          events.push(
            (exists ? "更新 " : "新增 ") +
              key +
              `（需自动 ${actionLabel}，源 ${formatMiB(value.size)}）`,
          );
          continue;
        }
        events.push(
          (exists ? "更新 " : "新增 ") +
            key +
            `（自动 ${actionLabel}，源 ${formatMiB(value.size)}）`,
        );
        changes.push({
          key,
          file,
          value,
          imageConvert: true,
          logoConvert: Boolean(value.needsLogoConvert),
        });
      } else if (value.needsVideoOptimize) {
        if (exists) {
          const dstStat = fs.statSync(file);
          if (dstStat.size > 0 && dstStat.size <= effectiveMaxSyncedAssetBytes) {
            events.push("跳过 " + key + "（已命中轻量化缓存）");
            continue;
          }
        }
        if (dry) {
          events.push(
            (exists ? "更新 " : "新增 ") +
              key +
              `（需自动 Web 轻量化转码，源 ${formatMiB(value.size)}）`,
          );
          continue;
        }
        events.push(
          (exists ? "更新 " : "新增 ") +
            key +
            `（自动 Web 轻量化转码，源 ${formatMiB(value.size)}）`,
        );
        changes.push({ key, file, value, optimize: true });
      } else {
        if (exists) {
          const dstStat = fs.statSync(file);
          const sameSize = dstStat.size === value.size;
          const sameMtime = Math.abs(dstStat.mtimeMs - value.mtimeMs) < 1000;
          if (
            sameSize &&
            (sameMtime ||
              (value.size < LARGE_MEDIA_BYTES
                ? fs.readFileSync(file).equals(fs.readFileSync(value.srcPath))
                : true))
          ) {
            events.push("跳过 " + key);
            continue;
          }
        }
        events.push((exists ? "更新 " : "新增 ") + key);
        changes.push({ key, file, value, optimize: false });
      }
    }
  }

  // Stage any required HEIC conversions & video optimizations first; fail-closed before touching notes or pruning stale files.
  const stagedOptimized = [];
  if (!dry && errors.length === 0) {
    for (const change of changes) {
      if (change.imageConvert) {
        fs.mkdirSync(path.dirname(change.file), { recursive: true });
        const tmp = change.file + ".tmp.webp";
        try {
          if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
          if (change.logoConvert) {
            logoConverter(change.value.srcPath, tmp);
          } else {
            imageConverter(change.value.srcPath, tmp);
          }
          const outStat = fs.statSync(tmp);
          if (outStat.size <= 0 || outStat.size > effectiveMaxSyncedAssetBytes) {
            throw Error(
              `转换后体积超限（${formatMiB(outStat.size)} > ${formatMiB(effectiveMaxSyncedAssetBytes)}）`,
            );
          }
          change.stagedTmp = tmp;
          stagedOptimized.push(tmp);
        } catch (e) {
          if (fs.existsSync(tmp)) {
            try {
              fs.unlinkSync(tmp);
            } catch {}
          }
          fail(
            change.key,
            Error(
              (change.logoConvert
                ? "Logo"
                : change.value.isHeic
                  ? "HEIC"
                  : "图片") +
                " 转 WebP 失败：" +
                e.message,
            ),
          );
        }
        continue;
      }
      if (!change.optimize) continue;
      fs.mkdirSync(path.dirname(change.file), { recursive: true });
      const tmp = change.file + ".tmp.mp4";
      try {
        if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
        optimizeVideo(change.value.srcPath, tmp, videoCapBytes);
        const outStat = fs.statSync(tmp);
        if (outStat.size <= 0 || outStat.size > effectiveMaxSyncedAssetBytes) {
          throw Error(
            `转码后体积超限（${formatMiB(outStat.size)} > ${formatMiB(effectiveMaxSyncedAssetBytes)}）`,
          );
        }
        change.stagedTmp = tmp;
        stagedOptimized.push(tmp);
      } catch (e) {
        if (fs.existsSync(tmp)) {
          try {
            fs.unlinkSync(tmp);
          } catch {}
        }
        fail(change.key, Error("视频轻量化失败：" + e.message));
      }
    }
  }

  // S3/COS optional media upload phase: HEAD-check first, sanitize/optimize in OS temp dir, PUT only on cache miss.
  if (s3Client && errors.length === 0) {
    for (const [objectKey, item] of desiredS3) {
      let head;
      try {
        head = await s3Client.headObject(objectKey);
      } catch (e) {
        fail(objectKey, e);
        continue;
      }

      if (item.needsImageConvert || item.needsVideoOptimize) {
        if (
          head.exists &&
          head.contentLength !== null &&
          head.contentLength > 0 &&
          head.contentLength <= effectiveMaxSyncedAssetBytes
        ) {
          const cacheLabel = item.needsLogoConvert
            ? "已命中远端 Logo WebP 缓存"
            : item.needsImageConvert
              ? "已命中远端 WebP 脱敏缓存"
              : "已命中远端轻量化缓存";
          events.push(`跳过 S3 ${objectKey}（${cacheLabel}）`);
          continue;
        }
      } else if (head.exists && head.contentLength === item.size) {
        events.push(`跳过 S3 ${objectKey}（远端已存在且大小一致）`);
        continue;
      }

      const actionLabel = item.needsLogoConvert
        ? "Logo→128×128 WebP 压缩并上传"
        : item.needsImageConvert
          ? item.isHeic
            ? "HEIC→WebP 脱敏转换并上传"
            : "图片→WebP 脱敏轻量化并上传"
          : item.needsVideoOptimize
            ? "Web 轻量化转码并上传"
            : "直传对象存储";

      if (dry) {
        events.push(
          `${head.exists ? "更新 " : "新增 "}S3 ${objectKey}（需${actionLabel}，源 ${formatMiB(item.size)}）`,
        );
        continue;
      }

      if (item.needsImageConvert || item.needsVideoOptimize) {
        const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "boxi-s3-"));
        const tmpFile = path.join(
          workDir,
          item.needsImageConvert ? "sanitized.webp" : "optimized.mp4",
        );
        try {
          if (item.needsLogoConvert) {
            try {
              logoConverter(item.srcPath, tmpFile);
            } catch (e) {
              throw Error("Logo 转 WebP 失败：" + e.message);
            }
          } else if (item.needsImageConvert) {
            try {
              imageConverter(item.srcPath, tmpFile);
            } catch (e) {
              throw Error(
                (item.isHeic ? "HEIC" : "图片") + " 转 WebP 失败：" + e.message,
              );
            }
          } else {
            try {
              optimizeVideo(item.srcPath, tmpFile, videoCapBytes);
            } catch (e) {
              throw Error("视频轻量化失败：" + e.message);
            }
          }
          const outStat = fs.statSync(tmpFile);
          if (outStat.size <= 0 || outStat.size > effectiveMaxSyncedAssetBytes) {
            throw Error(
              `${item.needsImageConvert ? "转换" : "转码"}后体积超限（${formatMiB(outStat.size)} > ${formatMiB(effectiveMaxSyncedAssetBytes)}）`,
            );
          }
          await s3Client.putObjectFile(objectKey, tmpFile);
          events.push(
            `${head.exists ? "更新 " : "新增 "}S3 ${objectKey}（${actionLabel}，${formatMiB(outStat.size)}）`,
          );
        } catch (e) {
          fail(objectKey, e);
        } finally {
          fs.rmSync(workDir, { recursive: true, force: true });
        }
      } else {
        try {
          await s3Client.putObjectFile(objectKey, item.srcPath);
          events.push(
            `${head.exists ? "更新 " : "新增 "}S3 ${objectKey}（${actionLabel}，${formatMiB(item.size)}）`,
          );
        } catch (e) {
          fail(objectKey, e);
        }
      }
    }
  }

  if (errors.length) {
    for (const tmp of stagedOptimized) {
      if (fs.existsSync(tmp)) {
        try {
          fs.unlinkSync(tmp);
        } catch {}
      }
    }
    events.push("检测到错误，已暂停清理旧文章及附件");
    stale.length = 0;
    return { errors, events };
  }

  for (const key of stale) events.push("删除 " + key);
  if (!dry) {
    for (const change of changes) {
      const { file, value, stagedTmp } = change;
      fs.mkdirSync(path.dirname(file), { recursive: true });
      if (stagedTmp) {
        fs.renameSync(stagedTmp, file);
        continue;
      }
      const tmp = file + ".tmp";
      if (Buffer.isBuffer(value)) {
        fs.writeFileSync(tmp, value, { flag: "wx" });
      } else {
        fs.copyFileSync(value.srcPath, tmp, fs.constants.COPYFILE_EXCL);
        try {
          fs.utimesSync(tmp, value.atime, value.mtime);
        } catch {}
      }
      fs.renameSync(tmp, file);
    }
    for (const key of stale) fs.unlinkSync(inside(out, key));
  }
  return { errors, events };
}
