import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { parse, stringify } from "yaml";

const groups = ["pages", "posts", "trips", "projects", "takes"];
const hidden = (name) => /^[._]/.test(name);
const slugPattern = /^[\p{L}\p{N}_-]+$/u;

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
export function assetPath(ref, note) {
  const value = decodeURIComponent(ref.trim().replace(/^<|>$/g, "")).replace(
    /^\.\//,
    "",
  );
  const rel = value.startsWith("../")
    ? path.posix.join(path.posix.dirname(note), value)
    : value.includes("/")
      ? value
      : "assets/" + value;
  if (
    !rel.startsWith("assets/") ||
    !/^([.](png|jpe?g|gif|webp|avif))$/i.test(path.extname(rel)) ||
    rel.split("/").some(hidden)
  )
    throw Error("附件越界或格式不支持 " + ref);
  return rel;
}
export function sync({ source, dest, dry = false, blockedTerms }) {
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
    index = new Map();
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
          function image(ref) {
            const rel = assetPath(ref, key),
              file = inside(root, rel);
            if (
              !fs.realpathSync(file).startsWith(root + "/assets/") ||
              !fs.statSync(file).isFile()
            )
              throw Error("非法附件");
            const bytes = fs.readFileSync(file);
            const url =
              "/blog-assets/" +
              createHash("sha256").update(bytes).digest("hex").slice(0, 20) +
              path.extname(file).toLowerCase();
            assets.set("public" + url, bytes);
            return url;
          }
          if (data.cover)
            data.cover = image(data.cover.replace(/^!\[\[([^|\]]+).*$/, "$1"));
          const body = note.body.replace(
            /!\[\[([^\]|]+)(?:\|([^\]]*))?\]\]|!\[([^\]]*)\]\((<[^>]+>|[^)]+)\)/g,
            (_, wiki, alt, md, ref) =>
              "![" + (alt || md || "") + "](" + image(wiki || ref) + ")",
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
          notes.push({ key, data, body, assets });
        } catch (e) {
          fail(key, e);
        }
      },
      fail,
    );
  for (const { key, data, body, assets } of notes) {
    try {
      const text = "---\n" + stringify(data) + "---\n" + links(body, index);
      check(text, terms);
      desired.set("src/content/" + key, Buffer.from(text));
      for (const [k, v] of assets) desired.set(k, v);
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
  for (const [key, value] of desired) {
    const file = inside(out, key),
      exists = fs.existsSync(file);
    if (exists && fs.readFileSync(file).equals(value)) {
      events.push("跳过 " + key);
      continue;
    }
    events.push((exists ? "更新 " : "新增 ") + key);
    changes.push([file, value]);
  }
  if (errors.length) {
    events.push("检测到错误，已暂停清理旧文章及附件");
    stale.length = 0;
  }
  for (const key of stale) events.push("删除 " + key);
  if (!dry) {
    for (const [file, value] of changes) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = file + ".tmp";
      fs.writeFileSync(tmp, value, { flag: "wx" });
      fs.renameSync(tmp, file);
    }
    for (const key of stale) fs.unlinkSync(inside(out, key));
  }
  return { errors, events };
}
