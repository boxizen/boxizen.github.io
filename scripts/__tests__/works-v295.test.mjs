import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import { sync } from "../lib/obsidian-sync.mjs";
import {
  MAX_WORK_META_LEN,
  MAX_WORK_SUMMARY_LEN,
  buildVideoGroups,
  formatFilmMeta,
  normalizeWorkCategory,
  parseWorksDeepLink,
  resolveLightboxOpen,
  stepLightboxInGroup,
  validateWorkItem,
} from "../../src/lib/works-logic.mjs";

function fixture(t) {
  const dir = fs.mkdtempSync(os.tmpdir() + "/boxi-works-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const source = dir + "/src";
  const dest = dir + "/out";
  fs.mkdirSync(source + "/pages", { recursive: true });
  fs.mkdirSync(source + "/assets/works", { recursive: true });
  fs.mkdirSync(dest, { recursive: true });
  function write(rel, content) {
    const full = source + "/" + rel;
    fs.mkdirSync(full.slice(0, full.lastIndexOf("/")), { recursive: true });
    fs.writeFileSync(full, content);
  }
  return {
    source,
    dest,
    write,
    run: (dry = false, opts = {}) =>
      sync({ source, dest, dry, s3: null, ...opts }),
  };
}

test("v2.9.5 category 归一化：film / guitar 保持，旧值 video 自动归一化为 guitar", () => {
  assert.equal(normalizeWorkCategory("film"), "film");
  assert.equal(normalizeWorkCategory("FILM"), "film");
  assert.equal(normalizeWorkCategory("guitar"), "guitar");
  assert.equal(normalizeWorkCategory("video"), "guitar");
  assert.equal(normalizeWorkCategory(" VIDEO "), "guitar");
  assert.equal(normalizeWorkCategory("music"), "music");

  const groups = buildVideoGroups([
    {
      id: "that-strange-dream",
      category: "film",
      title: "那个奇怪的梦",
      year: "2026",
      meta: "2026 · AI 叙事短片",
      duration: "03:32",
      summary: "用 AI 影像重构的一段梦境片段。",
      poster: "/blog-assets/dream.webp",
      video: "/blog-assets/dream.mp4",
    },
    {
      title: "Ebon Coast",
      category: "video", // legacy value
      year: "2022",
      subtitle: "吉他演奏",
      duration: "03:47",
      poster: "/blog-assets/ebon.webp",
      video: "/blog-assets/ebon.mp4",
    },
    {
      id: "time-capsule",
      category: "guitar",
      title: "Time Capsule",
      year: "2016",
      subtitle: "吉他演奏",
      duration: "02:11",
      poster: "/blog-assets/time.webp",
      video: "/blog-assets/time.mp4",
    },
  ]);

  assert.equal(groups.film.length, 1);
  assert.equal(groups.film[0].id, "that-strange-dream");
  assert.equal(groups.film[0].group, "film");
  assert.equal(groups.film[0].resolvedMeta, "2026 · AI 叙事短片 · 03:32");
  assert.equal(groups.film[0].resolvedSession, "SHORT FILM");

  assert.equal(groups.guitar.length, 2);
  assert.equal(groups.guitar[0].id, "ebon-coast");
  assert.equal(groups.guitar[0].group, "guitar");
  assert.equal(groups.guitar[1].id, "time-capsule");
  assert.equal(
    formatFilmMeta({ meta: "2026 · AI 叙事短片 · 03:32", duration: "03:32" }),
    "2026 · AI 叙事短片 · 03:32",
  );
});

test("v2.9.5 schema 与安全校验：拦截非法 id / category / summary / meta 注入与超长", () => {
  // Valid item passes
  assert.doesNotThrow(() =>
    validateWorkItem({
      id: "that-strange-dream",
      category: "film",
      meta: "2026 · AI 叙事短片",
      summary: "用 AI 影像重构的一段梦境片段，记录关于日常与潜意识的短暂回响。",
    }),
  );

  // Invalid category
  assert.throws(
    () => validateWorkItem({ category: "podcast" }),
    /作品分类不支持/,
  );

  // Prototype pollution & bad IDs
  for (const badId of ["__proto__", "constructor", "prototype", "../escape", "bad id!"]) {
    assert.throws(
      () => validateWorkItem({ id: badId, category: "film" }),
      /作品 id 格式不合法/,
    );
  }

  // Injection & over-length meta
  assert.throws(
    () => validateWorkItem({ category: "film", meta: "<script>alert(1)</script>" }),
    /meta 超长或包含不安全内容/,
  );
  assert.throws(
    () => validateWorkItem({ category: "film", meta: "javascript:alert(1)" }),
    /meta 超长或包含不安全内容/,
  );
  assert.throws(
    () => validateWorkItem({ category: "film", meta: "a".repeat(MAX_WORK_META_LEN + 1) }),
    /meta 超长或包含不安全内容/,
  );

  // Injection & over-length summary
  assert.throws(
    () => validateWorkItem({ category: "film", summary: "<img src=x onerror=alert(1)>" }),
    /summary 超长或包含不安全内容/,
  );
  assert.throws(
    () => validateWorkItem({ category: "film", summary: "data:text/html,evil" }),
    /summary 超长或包含不安全内容/,
  );
  assert.throws(
    () =>
      validateWorkItem({
        category: "film",
        summary: "字".repeat(MAX_WORK_SUMMARY_LEN + 1),
      }),
    /summary 超长或包含不安全内容/,
  );
});

test("v2.9.5 深链解析：支持 #v7-works:<group>:<id> 并向下兼容旧数字索引与 video 别名", () => {
  assert.deepEqual(parseWorksDeepLink("#v7-works:film:that-strange-dream"), {
    selector: "#v7-works",
    group: "film",
    id: "that-strange-dream",
    index: null,
  });
  assert.deepEqual(parseWorksDeepLink("#v7-works:guitar:ebon-coast"), {
    selector: "#v7-works",
    group: "guitar",
    id: "ebon-coast",
    index: null,
  });
  assert.deepEqual(parseWorksDeepLink("#v7-works:video:ebon-coast"), {
    selector: "#v7-works",
    group: "guitar",
    id: "ebon-coast",
    index: null,
  });
  assert.deepEqual(parseWorksDeepLink("#v7-works:2"), {
    selector: "#v7-works",
    group: null,
    id: null,
    index: 2,
  });
  assert.deepEqual(parseWorksDeepLink("#v7-works"), {
    selector: "#v7-works",
    group: null,
    id: null,
    index: null,
  });
  // Prototype / unsafe payloads degrade safely to plain #v7-works
  assert.deepEqual(parseWorksDeepLink("#v7-works:__proto__:evil"), {
    selector: "#v7-works",
    group: null,
    id: null,
    index: null,
  });
  assert.deepEqual(parseWorksDeepLink("#v7-works:film:<script>"), {
    selector: "#v7-works",
    group: null,
    id: null,
    index: null,
  });
  assert.equal(parseWorksDeepLink("#v7-profile"), null);
});

test("v2.9.5 灯箱分组严格隔离：单视频禁翻页且绝不跨 film/guitar 串台", () => {
  const groups = buildVideoGroups([
    {
      id: "that-strange-dream",
      category: "film",
      title: "那个奇怪的梦",
      year: "2026",
      duration: "03:32",
      video: "/blog-assets/dream.mp4",
    },
    {
      id: "ebon-coast",
      category: "guitar",
      title: "Ebon Coast",
      year: "2022",
      duration: "03:47",
      video: "/blog-assets/ebon.mp4",
    },
    {
      id: "slow-dancing",
      category: "guitar",
      title: "Slow Dancing",
      year: "2021",
      duration: "01:40",
      video: "/blog-assets/slow.mp4",
    },
    {
      id: "time-capsule",
      category: "guitar",
      title: "Time Capsule",
      year: "2016",
      duration: "02:11",
      video: "/blog-assets/time.mp4",
    },
  ]);

  // 1. Film group (single item): opens only film, stepping prev/next is strictly disabled (null)
  const openedFilm = resolveLightboxOpen(groups, {
    group: "film",
    id: "that-strange-dream",
  });
  assert.ok(openedFilm);
  assert.equal(openedFilm.group, "film");
  assert.equal(openedFilm.list.length, 1);
  assert.equal(openedFilm.item.id, "that-strange-dream");
  assert.equal(stepLightboxInGroup(groups, "film", 0, 1), null);
  assert.equal(stepLightboxInGroup(groups, "film", 0, -1), null);

  // 2. Cross-group ID mismatch is rejected (fail-closed)
  assert.equal(
    resolveLightboxOpen(groups, { group: "film", id: "ebon-coast" }),
    null,
  );
  assert.equal(
    resolveLightboxOpen(groups, { group: "guitar", id: "that-strange-dream" }),
    null,
  );

  // 3. Guitar group (3 items): wraps strictly within guitar, never enters film
  const openedGuitar = resolveLightboxOpen(groups, {
    group: "guitar",
    id: "time-capsule",
  });
  assert.ok(openedGuitar);
  assert.equal(openedGuitar.index, 2);
  const nextGuitar = stepLightboxInGroup(groups, "guitar", 2, 1);
  assert.ok(nextGuitar);
  assert.equal(nextGuitar.group, "guitar");
  assert.equal(nextGuitar.index, 0);
  assert.equal(nextGuitar.item.id, "ebon-coast");
  const prevGuitar = stepLightboxInGroup(groups, "guitar", 0, -1);
  assert.ok(prevGuitar);
  assert.equal(prevGuitar.item.id, "time-capsule");

  // 4. Prototype keys rejected
  assert.equal(
    resolveLightboxOpen(groups, { group: "__proto__", index: 0 }),
    null,
  );

  // 5. Legacy numeric open without group resolves to guitar
  const legacyOpen = resolveLightboxOpen(groups, { index: 1 });
  assert.ok(legacyOpen);
  assert.equal(legacyOpen.group, "guitar");
  assert.equal(legacyOpen.item.id, "slow-dancing");
});

test("v2.9.5 Obsidian 同步：支持 film/guitar 新字段、超大 PNG 自动转脱敏 WebP 并 fail-closed 拦截注入", async (t) => {
  const { write, run, dest } = fixture(t);
  // Large PNG (> 500 KB) triggers automatic WebP conversion
  const largePng = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(520 * 1024, 0x41),
  ]);
  write("assets/works/that-strange-dream-cover.png", largePng);
  write("assets/works/that-strange-dream.mp4", "compact-dream-mp4");
  write("assets/works/guitar-poster.webp", "clean-guitar-webp");
  write("assets/works/guitar.mp4", "compact-guitar-mp4");

  const validWorks = [
    "---",
    "publish: true",
    'title: "一些小作品"',
    "items:",
    '  - id: "that-strange-dream"',
    '    category: "film"',
    '    title: "那个奇怪的梦"',
    '    year: "2026"',
    '    meta: "2026 · AI 叙事短片"',
    '    duration: "03:32"',
    '    summary: "用 AI 影像重构的一段梦境片段，记录关于日常与潜意识的短暂回响。"',
    '    poster: "../assets/works/that-strange-dream-cover.png"',
    '    video: "../assets/works/that-strange-dream.mp4"',
    '  - id: "ebon-coast"',
    '    category: "guitar"',
    '    title: "Ebon Coast"',
    '    year: "2022"',
    '    duration: "03:47"',
    '    poster: "../assets/works/guitar-poster.webp"',
    '    video: "../assets/works/guitar.mp4"',
    "---",
    "作品配置。",
  ].join("\n");

  write("pages/works.md", validWorks);

  let imgConvertCount = 0;
  const mockConvertImage = (_src, dst) => {
    imgConvertCount += 1;
    fs.writeFileSync(dst, Buffer.from("RIFF0000WEBP-clean-0-exif"));
  };

  const first = await run(false, { convertImage: mockConvertImage });
  assert.deepEqual(first.errors, []);
  assert.equal(imgConvertCount, 1);

  const synced = fs.readFileSync(dest + "/src/content/pages/works.md", "utf8");
  assert.match(synced, /id:\s*"?that-strange-dream"?/);
  assert.match(synced, /category:\s*"?film"?/);
  assert.match(synced, /meta:\s*"?2026 · AI 叙事短片"?/);
  assert.match(synced, /poster:\s*\/blog-assets\/[a-f0-9]{20}\.webp/);
  assert.ok(!synced.includes("that-strange-dream-cover.png"));

  // Idempotent second run skips everything
  const second = await run(true, { convertImage: mockConvertImage });
  assert.deepEqual(second.errors, []);
  assert.ok(second.events.every((e) => e.startsWith("跳过 ")));
  assert.equal(imgConvertCount, 1);

  // Malicious summary fails closed and preserves last valid works.md
  write(
    "pages/works.md",
    validWorks.replace(
      "用 AI 影像重构的一段梦境片段，记录关于日常与潜意识的短暂回响。",
      "<script>alert(1)</script>",
    ),
  );
  const badRes = await run(false, { convertImage: mockConvertImage });
  assert.equal(badRes.errors.length, 1);
  assert.match(badRes.errors[0], /summary 超长或包含不安全内容/);
  assert.equal(
    fs.readFileSync(dest + "/src/content/pages/works.md", "utf8"),
    synced,
  );
});
