import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import {
  DEFAULT_S3_MAX_SYNCED_ASSET_BYTES,
  sync,
} from "../lib/obsidian-sync.mjs";
import {
  IMMUTABLE_CACHE_CONTROL,
  KNOWN_S3_ERROR_CODES,
  buildObjectUrl,
  contentTypeForPath,
  createS3MediaClient,
  extractSafeS3ErrorCode,
  resolveS3MediaConfig,
  signS3Request,
} from "../lib/s3-media.mjs";
function fixture(t) {
  const dir = fs.mkdtempSync(os.tmpdir() + "/blog-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const source = dir + "/src",
    dest = dir + "/out";
  for (const path of [source + "/posts", source + "/assets", dest])
    fs.mkdirSync(path, { recursive: true });
  function write(key, text) {
    fs.mkdirSync(source + "/" + key.slice(0, key.lastIndexOf("/") + 1), {
      recursive: true,
    });
    fs.writeFileSync(source + "/" + key, text);
  }
  const note = (name, text = "", meta = "publish: true") =>
    write("posts/" + name + ".md", "---\n" + meta + "\n---\n" + text);
  return {
    dir,
    source,
    dest,
    note,
    write,
    run: (dry = false, opts = {}) =>
      sync({ source, dest, dry, s3: null, ...opts }),
    read: (name) =>
      fs.readFileSync(dest + "/src/content/posts/" + name + ".md", "utf8"),
  };
}
test("只有显式发布的文章参与双链解析", async (t) => {
  const { note, write, run, read, dest } = fixture(t);
  note("a", "[[b]] [[dir/secret]] [[b|别名]] [[draft]]");
  note("b", "", "publish: true\nslug: hello");
  note("draft", "", "publish: true\ndraft: true");
  note("off", "", "publish: false");
  note("string", "", 'publish: "true"');
  note("missing", "", "title: hi");
  note("_templates/test");
  note(".hidden");
  note("README");
  write("README.md.md", "---\npublish: true\n---");
  assert.deepEqual((await run()).errors, []);
  assert.deepEqual(fs.readdirSync(dest + "/src/content/posts").sort(), [
    "a.md",
    "b.md",
  ]);
  assert.match(read("a"), /\[b\]\(\/posts\/hello\) secret 别名 draft/);
});
test("预演、图片去重、幂等和撤稿", async (t) => {
  const { note, write, run, read, dest } = fixture(t);
  write("assets/p.png", "img");
  note(
    "a",
    "![[p.png]] ![[assets/p.png|图]] ![a](assets/p.png) ![b](../assets/p.png)",
    "publish: true\ncover: assets/p.png",
  );
  assert.equal((await run(true)).events.length, 2);
  assert.deepEqual(fs.readdirSync(dest), []);
  assert.deepEqual((await run()).errors, []);
  assert.equal(read("a").match(/\/blog-assets\/[a-f0-9]{20}\.png/g).length, 5);
  assert.ok((await run()).events.every((e) => e.startsWith("跳过")));
  note("a", "", "publish: false");
  assert.equal(
    (await run(true)).events.filter((e) => e.startsWith("删除")).length,
    2,
  );
  assert.ok(read("a"));
  await run();
  assert.deepEqual(fs.readdirSync(dest + "/public/blog-assets"), []);
  assert.throws(() => read("a"));
});
test("拒绝目录和文件链接、越界图片、私密路径", async (t) => {
  const { note, source, dir, run, dest } = fixture(t);
  fs.writeFileSync(dir + "/outside.png", "secret");
  fs.symlinkSync(dir, source + "/trips");
  fs.symlinkSync(dir + "/outside.png", source + "/posts/x.md");
  fs.symlinkSync(dir + "/outside.png", source + "/assets/x.png");
  [
    "![[x.png]]",
    "![](../../outside.png)",
    "![[assets/../../outside.png]]",
    "/Users/me",
    "02\x20主题",
    "01 资产管理",
    "C:\\private",
  ].forEach((s, i) => note("bad" + i, s));
  assert.equal((await run()).errors.length, 9);
  assert.deepEqual(fs.readdirSync(dest), []);
});

test("安全错误保留上一次同步的文章和附件", async (t) => {
  const { note, write, run, read, dest } = fixture(t);
  write("assets/map.png", "map");
  note("walk", "![[map.png]]");
  assert.deepEqual((await run()).errors, []);
  const original = read("walk");
  const assets = fs.readdirSync(dest + "/public/blog-assets");
  note("walk", "02\x20主题");
  for (const dry of [true, false]) {
    const result = await run(dry);
    assert.equal(result.errors.length, 1);
    assert.ok(!result.events.some((event) => event.startsWith("删除 ")));
    assert.equal(read("walk"), original);
    assert.deepEqual(fs.readdirSync(dest + "/public/blog-assets"), assets);
  }
});

test("清理过期同步图时绝不误删 public/images/studio、favicon 与 CNAME", async (t) => {
  const { note, write, run, dest } = fixture(t);
  fs.mkdirSync(dest + "/public/images/studio", { recursive: true });
  fs.writeFileSync(dest + "/public/images/studio/mono-portrait.webp", "studio");
  fs.writeFileSync(dest + "/public/favicon.ico", "ico");
  fs.writeFileSync(dest + "/public/favicon.svg", "<svg/>");
  fs.writeFileSync(dest + "/public/CNAME", "liziro.com\n");

  write("assets/temp.png", "synced-img");
  note("hello", "![[temp.png]]");
  assert.deepEqual((await run()).errors, []);
  assert.equal(fs.readdirSync(dest + "/public/blog-assets").length, 1);

  // Unpublish post to trigger stale pruning
  note("hello", "", "publish: false");
  assert.deepEqual((await run()).errors, []);
  assert.deepEqual(fs.readdirSync(dest + "/public/blog-assets"), []);

  // Studio images, favicons, and CNAME must remain completely untouched
  assert.equal(
    fs.readFileSync(dest + "/public/images/studio/mono-portrait.webp", "utf8"),
    "studio",
  );
  assert.equal(fs.readFileSync(dest + "/public/favicon.ico", "utf8"), "ico");
  assert.equal(fs.readFileSync(dest + "/public/favicon.svg", "utf8"), "<svg/>");
  assert.equal(fs.readFileSync(dest + "/public/CNAME", "utf8"), "liziro.com\n");
});

test("OBSIDIAN_BLOCKED_TERMS 命中 frontmatter 或正文时阻断同步并暂停清理", async (t) => {
  const { note, write, run, read, dest } = fixture(t);
  const terms = "MockCity,MockCorp\nMockNick";

  // Seed one valid synced note + asset
  write("assets/ok.png", "ok");
  note("clean", "![[ok.png]]\n正常公开正文", "publish: true\ntitle: 公开记录");
  assert.deepEqual((await run(false, { blockedTerms: terms })).errors, []);
  const original = read("clean");
  const assets = fs.readdirSync(dest + "/public/blog-assets");

  // Frontmatter hit (case-insensitive) + body hits
  note("fm-leak", "正文很干净", "publish: true\ntitle: 记录 mockcity 见闻");
  note("body-leak-1", "曾经在 MOCKCORP 写代码", "publish: true");
  note("body-leak-2", "和 mocknick 一起散步", "publish: true");
  // Also unpublish clean to confirm stale pruning is paused on any error
  note("clean", "", "publish: false");

  for (const dry of [true, false]) {
    const res = await run(dry, { blockedTerms: terms });
    assert.equal(res.errors.length, 3);
    assert.ok(res.errors.every((e) => e.includes("命中敏感屏蔽词")));
    assert.ok(!res.events.some((e) => e.startsWith("删除 ")));
    assert.equal(read("clean"), original);
    assert.deepEqual(fs.readdirSync(dest + "/public/blog-assets"), assets);
    assert.ok(!fs.existsSync(dest + "/src/content/posts/fm-leak.md"));
    assert.ok(!fs.existsSync(dest + "/src/content/posts/body-leak-1.md"));
    assert.ok(!fs.existsSync(dest + "/src/content/posts/body-leak-2.md"));
  }
});

test("draft 字段 fail-closed 严格拦截字符串与非 false 真值", async (t) => {
  const { note, run, dest } = fixture(t);
  note("ok-omitted", "ok", "publish: true");
  note("ok-bool-false", "ok", "publish: true\ndraft: false");
  note("ok-str-false", "ok", 'publish: true\ndraft: "false"');
  note("ok-null", "ok", "publish: true\ndraft:");

  note("blocked-bool", "no", "publish: true\ndraft: true");
  note("blocked-str-true", "no", 'publish: true\ndraft: "true"');
  note("blocked-str-upper", "no", 'publish: true\ndraft: "TRUE"');
  note("blocked-str-yes", "no", 'publish: true\ndraft: "yes"');
  note("blocked-str-one", "no", 'publish: true\ndraft: "1"');
  note("blocked-num-one", "no", "publish: true\ndraft: 1");
  note("blocked-str-wip", "no", 'publish: true\ndraft: "wip"');

  const res = await run();
  assert.deepEqual(res.errors, []);
  assert.deepEqual(fs.readdirSync(dest + "/src/content/posts").sort(), [
    "ok-bool-false.md",
    "ok-null.md",
    "ok-omitted.md",
    "ok-str-false.md",
  ]);
});

test("pages/travel.md 正常同步 trips/groups 结构并受敏感词门禁保护", async (t) => {
  const { write, run, dest } = fixture(t);
  const terms = "MockSecret";
  const travelDoc = [
    "---",
    "publish: true",
    'title: "我的足迹"',
    "trips:",
    "  - year: 2025",
    '    countryCode: "SG"',
    '    country: "新加坡"',
    "    places:",
    '      - name: "新加坡"',
    "        coords: [103.8198, 1.3521]",
    "  - year: 2026",
    '    countryCode: "NZ"',
    '    country: "新西兰"',
    "    groups:",
    '      - region: "南岛"',
    "        places:",
    '          - name: "皇后镇"',
    "            coords: [168.6626, -45.0312]",
    "wishlist:",
    "  - year: 2027",
    '    month: "2027.10"',
    '    countryCode: "CH"',
    '    country: "瑞士"',
    '    note: "2027年10月计划行程"',
    "  - year: 2027",
    '    month: "2027.10"',
    '    countryCode: "FR"',
    '    country: "法国"',
    '    note: "2027年10月计划行程"',
    "---",
    "世界地图足迹记录。",
  ].join("\n");

  write("pages/about.md", "---\npublish: true\ntitle: Boxi\n---\n公开简介");
  write("pages/travel.md", travelDoc);

  const first = await run(false, { blockedTerms: terms });
  assert.deepEqual(first.errors, []);
  assert.deepEqual(fs.readdirSync(dest + "/src/content/pages").sort(), [
    "about.md",
    "travel.md",
  ]);
  const syncedTravel = fs.readFileSync(
    dest + "/src/content/pages/travel.md",
    "utf8",
  );
  assert.match(syncedTravel, /countryCode:\s*SG/);
  assert.match(syncedTravel, /region:\s*南岛/);
  assert.match(syncedTravel, /168\.6626/);
  assert.match(syncedTravel, /month:\s*"?2027\.10"?/);
  assert.match(syncedTravel, /countryCode:\s*CH/);
  assert.match(syncedTravel, /countryCode:\s*FR/);

  // Idempotent dry-run skips both pages
  const dry = await run(true, { blockedTerms: terms });
  assert.deepEqual(dry.errors, []);
  assert.ok(dry.events.every((e) => e.startsWith("跳过 ")));

  // Blocked term in travel.md is intercepted and preserves last valid file
  write(
    "pages/travel.md",
    travelDoc.replace("世界地图足迹记录。", "包含 MockSecret 敏感词"),
  );
  const blocked = await run(false, { blockedTerms: terms });
  assert.equal(blocked.errors.length, 1);
  assert.ok(blocked.errors[0].includes("命中敏感屏蔽词"));
  assert.equal(
    fs.readFileSync(dest + "/src/content/pages/travel.md", "utf8"),
    syncedTravel,
  );
});

test("pages/travel.md 保留 periodLabel 字段（如 2017年前）并正常同步", async (t) => {
  const { write, run, dest } = fixture(t);
  const travelDoc = [
    "---",
    "publish: true",
    'title: "我的足迹"',
    "trips:",
    "  - year: 2016",
    '    periodLabel: "2017年前"',
    '    countryCode: "CN"',
    '    country: "中国"',
    "    places:",
    '      - name: "深圳"',
    "        coords: [114.0579, 22.5431]",
    '      - name: "哈尔滨"',
    "        coords: [126.535, 45.8038]",
    "---",
    "早期足迹记录。",
  ].join("\n");

  write("pages/travel.md", travelDoc);
  const res = await run(false);
  assert.deepEqual(res.errors, []);
  const synced = fs.readFileSync(
    dest + "/src/content/pages/travel.md",
    "utf8",
  );
  assert.match(synced, /year:\s*2016/);
  assert.match(synced, /periodLabel:\s*"?2017年前"?/);
  assert.match(synced, /深圳/);
  assert.match(synced, /哈尔滨/);
});

test("Frontmatter 媒体（图片/视频/音频）同步重写、陈旧清理与越界路径拦截", async (t) => {
  const { write, dir, run, dest } = fixture(t);
  fs.writeFileSync(dir + "/secret.mp4", "private-video");
  write("assets/hero/cover.webp", "hero-webp-bytes");
  write("assets/gallery/shot.webp", "gallery-webp-bytes");
  write("assets/works/demo-poster.webp", "poster-webp-bytes");
  write("assets/works/demo.mp4", "mp4-video-bytes");
  write("assets/works/track.mp3", "mp3-audio-bytes");

  write(
    "pages/home.md",
    [
      "---",
      "publish: true",
      'title: "首页配置"',
      "heroSlides:",
      '  - image: "../assets/hero/cover.webp"',
      '    caption: "01 / LIGHT"',
      "---",
      "首页配置说明",
    ].join("\n"),
  );
  write(
    "pages/gallery.md",
    [
      "---",
      "publish: true",
      'title: "影像画册"',
      "photos:",
      '  - image: "../assets/gallery/shot.webp"',
      '    caption: "海边黄昏"',
      "---",
    ].join("\n"),
  );
  write(
    "pages/works.md",
    [
      "---",
      "publish: true",
      'title: "一些小作品"',
      "items:",
      '  - title: "Ebon Coast"',
      '    category: "video"',
      '    year: "2022"',
      '    duration: "03:47"',
      '    poster: "../assets/works/demo-poster.webp"',
      '    video: "../assets/works/demo.mp4"',
      '  - title: "Demo Audio"',
      '    category: "music"',
      '    year: "2025"',
      '    audio: "../assets/works/track.mp3"',
      "---",
    ].join("\n"),
  );

  // 1. Initial sync rewrites all frontmatter media paths into /blog-assets/
  const first = await run(false);
  assert.deepEqual(first.errors, []);
  const homeOut = fs.readFileSync(dest + "/src/content/pages/home.md", "utf8");
  const galleryOut = fs.readFileSync(
    dest + "/src/content/pages/gallery.md",
    "utf8",
  );
  const worksOut = fs.readFileSync(
    dest + "/src/content/pages/works.md",
    "utf8",
  );
  assert.match(homeOut, /image:\s*\/blog-assets\/[a-f0-9]{20}\.webp/);
  assert.match(galleryOut, /image:\s*\/blog-assets\/[a-f0-9]{20}\.webp/);
  assert.match(worksOut, /poster:\s*\/blog-assets\/[a-f0-9]{20}\.webp/);
  assert.match(worksOut, /video:\s*\/blog-assets\/[a-f0-9]{20}\.mp4/);
  assert.match(worksOut, /audio:\s*\/blog-assets\/[a-f0-9]{20}\.mp3/);
  assert.equal(fs.readdirSync(dest + "/public/blog-assets").length, 5);

  // 2. Second run is idempotent and skips all files
  const second = await run(false);
  assert.deepEqual(second.errors, []);
  assert.ok(second.events.every((e) => e.startsWith("跳过 ")));

  // 3. Removing an item from works.md prunes its stale mp4 & webp
  write(
    "pages/works.md",
    [
      "---",
      "publish: true",
      'title: "一些小作品"',
      "items:",
      '  - title: "Demo Audio"',
      '    category: "music"',
      '    year: "2025"',
      '    audio: "../assets/works/track.mp3"',
      "---",
    ].join("\n"),
  );
  const pruned = await run(false);
  assert.deepEqual(pruned.errors, []);
  assert.equal(
    pruned.events.filter((e) => e.startsWith("删除 public/blog-assets/")).length,
    2,
  );
  assert.equal(fs.readdirSync(dest + "/public/blog-assets").length, 3);

  // 4. Out-of-bounds traversal or unsupported extension is blocked fail-closed
  write(
    "pages/works.md",
    [
      "---",
      "publish: true",
      'title: "一些小作品"',
      "items:",
      '  - title: "Bad Escape"',
      '    category: "video"',
      '    video: "../../../secret.mp4"',
      "---",
    ].join("\n"),
  );
  const escaped = await run(false);
  assert.equal(escaped.errors.length, 1);
  assert.match(escaped.errors[0], /附件越界或格式不支持/);
  // Previous valid synced files remain intact (fail-closed)
  assert.equal(fs.readdirSync(dest + "/public/blog-assets").length, 3);
});

test("超限大资源触发 fail-closed 体积门禁并保留上一次有效产物", async (t) => {
  const { write, run, dest } = fixture(t);
  write("assets/works/ok-poster.webp", "small-poster");
  write(
    "pages/works.md",
    [
      "---",
      "publish: true",
      'title: "作品"',
      "items:",
      '  - title: "Small"',
      '    category: "video"',
      '    poster: "../assets/works/ok-poster.webp"',
      "---",
    ].join("\n"),
  );

  // Seed one valid synced page + asset under a tight 128-byte cap
  const ok = await run(false, {
    maxSyncedAssetBytes: 128,
    autoOptimizeVideoThresholdBytes: 64,
  });
  assert.deepEqual(ok.errors, []);
  const prevWorks = fs.readFileSync(dest + "/src/content/pages/works.md", "utf8");
  const prevAssets = fs.readdirSync(dest + "/public/blog-assets");

  // 1. Oversized non-video asset (> maxSyncedAssetBytes) fails closed and preserves old files
  write("assets/works/huge.webp", "x".repeat(256));
  write(
    "pages/works.md",
    [
      "---",
      "publish: true",
      'title: "作品"',
      "items:",
      '  - title: "Too Big"',
      '    category: "video"',
      '    poster: "../assets/works/huge.webp"',
      "---",
    ].join("\n"),
  );
  const blockedImg = await run(false, {
    maxSyncedAssetBytes: 128,
    autoOptimizeVideoThresholdBytes: 64,
  });
  assert.equal(blockedImg.errors.length, 1);
  assert.match(blockedImg.errors[0], /附件超过体积上限/);
  assert.equal(
    fs.readFileSync(dest + "/src/content/pages/works.md", "utf8"),
    prevWorks,
  );
  assert.deepEqual(fs.readdirSync(dest + "/public/blog-assets"), prevAssets);

  // 2. Oversized MP4 whose optimizer still outputs > maxSyncedAssetBytes fails closed and leaves no tmp file
  write("assets/works/master.mp4", "v".repeat(256));
  write(
    "pages/works.md",
    [
      "---",
      "publish: true",
      'title: "作品"',
      "items:",
      '  - title: "Big Video"',
      '    category: "video"',
      '    video: "../assets/works/master.mp4"',
      "---",
    ].join("\n"),
  );
  const blockedVid = await run(false, {
    maxSyncedAssetBytes: 128,
    autoOptimizeVideoThresholdBytes: 64,
    optimizeVideo: (_src, tmpDst) => {
      fs.writeFileSync(tmpDst, "still-too-large-".repeat(20));
    },
  });
  assert.equal(blockedVid.errors.length, 1);
  assert.match(blockedVid.errors[0], /转码后体积超限/);
  assert.equal(
    fs.readFileSync(dest + "/src/content/pages/works.md", "utf8"),
    prevWorks,
  );
  assert.deepEqual(fs.readdirSync(dest + "/public/blog-assets"), prevAssets);

  // 3. Oversized MP4 whose optimizer succeeds <= maxSyncedAssetBytes is synced & cached on second run
  let optimizeCalls = 0;
  const optOk = await run(false, {
    maxSyncedAssetBytes: 128,
    autoOptimizeVideoThresholdBytes: 64,
    optimizeVideo: (_src, tmpDst) => {
      optimizeCalls += 1;
      fs.writeFileSync(tmpDst, "compact-mp4-data");
    },
  });
  assert.deepEqual(optOk.errors, []);
  assert.equal(optimizeCalls, 1);
  assert.equal(fs.readdirSync(dest + "/public/blog-assets").length, 1);

  const cachedRun = await run(false, {
    maxSyncedAssetBytes: 128,
    autoOptimizeVideoThresholdBytes: 64,
    optimizeVideo: () => {
      optimizeCalls += 1;
    },
  });
  assert.deepEqual(cachedRun.errors, []);
  assert.equal(optimizeCalls, 1);
  assert.ok(cachedRun.events.some((e) => e.includes("已命中轻量化缓存")));
});

test("HEIC/HEIF 图片自动转换为脱敏 WebP、重写引用路径、支持缓存跳过与 dry-run 只读", async (t) => {
  const { write, run, dest } = fixture(t);
  write("assets/hero/photo.heic", "fake-heic-bytes-1");
  write("assets/gallery/shot.HEIC", "fake-heic-bytes-2");
  write(
    "pages/home.md",
    [
      "---",
      "publish: true",
      'title: "首页配置"',
      "heroSlides:",
      '  - image: "../assets/hero/photo.heic"',
      '    caption: "01 / SOUTH ISLAND"',
      "---",
    ].join("\n"),
  );
  write(
    "pages/gallery.md",
    [
      "---",
      "publish: true",
      'title: "影像画册"',
      "photos:",
      '  - image: "../assets/gallery/shot.HEIC"',
      '    caption: "新西兰实拍"',
      "---",
    ].join("\n"),
  );

  let convertCalls = 0;
  const mockConvert = (_src, dst) => {
    convertCalls += 1;
    fs.writeFileSync(dst, "RIFF-mock-webp-no-exif");
  };

  // 1. Dry-run never invokes converter or writes files
  const dryRes = await run(true, { convertHeic: mockConvert });
  assert.deepEqual(dryRes.errors, []);
  assert.equal(convertCalls, 0);
  assert.ok(dryRes.events.some((e) => e.includes("需自动 HEIC→WebP 脱敏转换")));
  assert.deepEqual(fs.readdirSync(dest), []);

  // 2. Real sync converts both .heic / .HEIC into .webp and rewrites frontmatter paths
  const first = await run(false, { convertHeic: mockConvert });
  assert.deepEqual(first.errors, []);
  assert.equal(convertCalls, 2);
  const homeOut = fs.readFileSync(dest + "/src/content/pages/home.md", "utf8");
  const galleryOut = fs.readFileSync(
    dest + "/src/content/pages/gallery.md",
    "utf8",
  );
  assert.match(homeOut, /image:\s*\/blog-assets\/[a-f0-9]{20}\.webp/);
  assert.match(galleryOut, /image:\s*\/blog-assets\/[a-f0-9]{20}\.webp/);
  assert.ok(!homeOut.includes(".heic"));
  assert.ok(!galleryOut.includes(".HEIC"));
  const syncedFiles = fs.readdirSync(dest + "/public/blog-assets");
  assert.equal(syncedFiles.length, 2);
  assert.ok(syncedFiles.every((f) => f.endsWith(".webp")));

  // 3. Second run hits WebP conversion cache without re-running converter
  const second = await run(false, { convertHeic: mockConvert });
  assert.deepEqual(second.errors, []);
  assert.equal(convertCalls, 2);
  assert.ok(second.events.some((e) => e.includes("已命中 WebP 转换缓存")));
});

test("含 EXIF/XMP 或超 500KB 的 WebP/JPEG 同步自动脱敏剥离元数据且不改源文件", async (t) => {
  const { write, source, run, dest } = fixture(t);

  function buildMockWebp(chunks) {
    const parts = [];
    for (const [fourcc, payload] of chunks) {
      const body = Buffer.from(payload);
      const header = Buffer.alloc(8);
      header.write(fourcc, 0, 4, "ascii");
      header.writeUInt32LE(body.length, 4);
      parts.push(header, body);
      if (body.length % 2 === 1) parts.push(Buffer.from([0]));
    }
    const content = Buffer.concat(parts);
    const riff = Buffer.alloc(12);
    riff.write("RIFF", 0, 4, "ascii");
    riff.writeUInt32LE(content.length + 4, 4);
    riff.write("WEBP", 8, 4, "ascii");
    return Buffer.concat([riff, content]);
  }

  const exifWebp = buildMockWebp([
    ["VP8 ", "img-payload"],
    ["EXIF", "GPS-SECRET-COORDS"],
  ]);
  const xmpWebp = buildMockWebp([
    ["VP8 ", "img-payload-2"],
    ["XMP ", "<x:xmpmeta>camera-meta</x:xmpmeta>"],
  ]);
  const cleanWebp = buildMockWebp([["VP8 ", "clean-small-webp"]]);
  const largeCleanWebp = buildMockWebp([["VP8 ", "a".repeat(520 * 1024)]]);

  write("assets/hero/with-exif.webp", exifWebp);
  write("assets/gallery/with-xmp.webp", xmpWebp);
  write("assets/gallery/clean-small.webp", cleanWebp);
  write("assets/gallery/large-clean.webp", largeCleanWebp);

  write(
    "pages/home.md",
    [
      "---",
      "publish: true",
      'title: "首页配置"',
      "heroSlides:",
      '  - image: "../assets/hero/with-exif.webp"',
      '    caption: "01 / SOUTH ISLAND"',
      '    position: "center 65%"',
      "---",
    ].join("\n"),
  );
  write(
    "pages/gallery.md",
    [
      "---",
      "publish: true",
      'title: "影像画册"',
      "photos:",
      '  - image: "../assets/gallery/with-xmp.webp"',
      '    caption: "带 XMP 的图"',
      '  - image: "../assets/gallery/clean-small.webp"',
      '    caption: "干净小图"',
      '  - image: "../assets/gallery/large-clean.webp"',
      '    caption: "超 500KB 干净图"',
      "---",
    ].join("\n"),
  );

  const convertedSrcs = [];
  const cleanOutput = buildMockWebp([["VP8 ", "sanitized-0-exif-webp"]]);
  const mockSanitize = (srcPath, dstPath) => {
    convertedSrcs.push(srcPath);
    fs.writeFileSync(dstPath, cleanOutput);
  };

  // 1. Dry-run detects all 3 needing sanitization without invoking converter or writing disk
  const dryRes = await run(true, { convertImage: mockSanitize });
  assert.deepEqual(dryRes.errors, []);
  assert.equal(convertedSrcs.length, 0);
  assert.equal(
    dryRes.events.filter((e) => e.includes("需自动 图片→WebP 脱敏轻量化"))
      .length,
    3,
  );
  assert.deepEqual(fs.readdirSync(dest), []);

  // 2. Real sync sanitizes the 3 images (EXIF, XMP, >500KB), copies clean-small directly, preserves position
  const first = await run(false, { convertImage: mockSanitize });
  assert.deepEqual(first.errors, []);
  assert.equal(convertedSrcs.length, 3);
  assert.ok(convertedSrcs.every((p) => !p.endsWith("clean-small.webp")));

  const homeOut = fs.readFileSync(dest + "/src/content/pages/home.md", "utf8");
  assert.match(homeOut, /position:\s*center 65%/);
  const heroMatch = homeOut.match(/\/blog-assets\/[a-f0-9]{20}\.webp/);
  assert.ok(heroMatch);
  const syncedHeroBuf = fs.readFileSync(dest + "/public" + heroMatch[0]);
  assert.ok(!syncedHeroBuf.includes(Buffer.from("EXIF")));
  assert.ok(!syncedHeroBuf.includes(Buffer.from("GPS-SECRET-COORDS")));

  // Original Obsidian source file must remain 100% unmodified
  assert.ok(
    fs.readFileSync(source + "/assets/hero/with-exif.webp").equals(exifWebp),
  );

  // 3. Second run hits WebP cache and skips all files with 0 extra conversions
  const second = await run(false, { convertImage: mockSanitize });
  assert.deepEqual(second.errors, []);
  assert.equal(convertedSrcs.length, 3);
  assert.ok(second.events.every((e) => e.startsWith("跳过 ")));
});

test("pages/travel.md 同步 12 国心愿清单（含 status/region/无 year 与 AQ 南极）并保持幂等", async (t) => {
  const { write, run, dest } = fixture(t);
  const travelDoc = [
    "---",
    "publish: true",
    'title: "我的足迹"',
    "trips:",
    "  - year: 2026",
    '    countryCode: "NZ"',
    '    country: "新西兰"',
    "    places:",
    '      - name: "皇后镇"',
    "        coords: [168.6626, -45.0312]",
    "wishlist:",
    '  - status: "scheduled"',
    '    region: "欧洲"',
    "    year: 2027",
    '    month: "2027.10"',
    '    countryCode: "CH"',
    '    country: "瑞士"',
    '    note: "2027年10月计划行程"',
    '  - status: "scheduled"',
    '    region: "欧洲"',
    "    year: 2027",
    '    month: "2027.10"',
    '    countryCode: "FR"',
    '    country: "法国"',
    '    note: "2027年10月计划行程"',
    '  - status: "wishlist"',
    '    region: "欧洲"',
    '    countryCode: "DE"',
    '    country: "德国"',
    '    note: "心愿目的地"',
    '  - status: "wishlist"',
    '    region: "欧洲"',
    '    countryCode: "FI"',
    '    country: "芬兰"',
    '    note: "心愿目的地"',
    '  - status: "wishlist"',
    '    region: "欧洲"',
    '    countryCode: "NO"',
    '    country: "挪威"',
    '    note: "心愿目的地"',
    '  - status: "wishlist"',
    '    region: "欧洲"',
    '    countryCode: "IS"',
    '    country: "冰岛"',
    '    note: "心愿目的地"',
    '  - status: "wishlist"',
    '    region: "北美"',
    '    countryCode: "US"',
    '    country: "美国"',
    '    note: "心愿目的地"',
    '  - status: "wishlist"',
    '    region: "北美"',
    '    countryCode: "CA"',
    '    country: "加拿大"',
    '    note: "心愿目的地"',
    '  - status: "wishlist"',
    '    region: "亚太"',
    '    countryCode: "VN"',
    '    country: "越南"',
    '    note: "心愿目的地"',
    '  - status: "wishlist"',
    '    region: "亚太"',
    '    countryCode: "MY"',
    '    country: "马来西亚"',
    '    note: "心愿目的地"',
    '  - status: "wishlist"',
    '    region: "亚太"',
    '    countryCode: "AU"',
    '    country: "澳大利亚"',
    '    note: "心愿目的地"',
    '  - status: "wishlist"',
    '    region: "极地"',
    '    countryCode: "AQ"',
    '    country: "南极"',
    '    note: "心愿目的地"',
    "---",
    "12 国心愿清单测试。",
  ].join("\n");

  write("pages/travel.md", travelDoc);
  const res = await run(false);
  assert.deepEqual(res.errors, []);

  const synced = fs.readFileSync(
    dest + "/src/content/pages/travel.md",
    "utf8",
  );
  for (const code of [
    "CH",
    "FR",
    "DE",
    "FI",
    "NO",
    "IS",
    "US",
    "CA",
    "VN",
    "MY",
    "AU",
    "AQ",
  ]) {
    assert.match(synced, new RegExp(`countryCode:\\s*"?${code}"?`));
  }
  assert.match(synced, /status:\s*"?scheduled"?/);
  assert.match(synced, /status:\s*"?wishlist"?/);
  assert.match(synced, /region:\s*"?极地"?/);
  assert.match(synced, /country:\s*"?南极"?/);
  assert.equal((synced.match(/status:\s*"?scheduled"?/g) || []).length, 2);
  assert.equal((synced.match(/status:\s*"?wishlist"?/g) || []).length, 10);

  // Second run is 100% idempotent
  const dry = await run(true);
  assert.deepEqual(dry.errors, []);
  assert.ok(dry.events.every((e) => e.startsWith("跳过 ")));
});

test("pages/team.md 同步 6 机器人组织架构配置并受敏感词门禁保护", async (t) => {
  const { write, run, dest } = fixture(t);
  const terms = "MockSecretTeam";
  const teamDoc = [
    "---",
    "publish: true",
    'title: "AI 团队"',
    "enabled: true",
    "defaultExpanded: false",
    "staleAfterMinutes: 30",
    'liveStatusUrl: ""',
    'recentUpdate: "交互与视觉体验打磨"',
    'updatedAt: "2026-12-28T19:00:00+08:00"',
    "lead:",
    '  id: "cto"',
    '  nickname: "Kino"',
    '  role: "总控统筹"',
    '  avatar: "kino"',
    '  status: "working"',
    '  activity: "节奏统筹"',
    "members:",
    '  - id: "ux"',
    '    nickname: "Milo"',
    '    role: "体验设计"',
    '    avatar: "milo"',
    '    status: "working"',
    '    activity: "交互细节打磨中"',
    '  - id: "arch"',
    '    nickname: "Vega"',
    '    role: "系统架构"',
    '    avatar: "vega"',
    '    status: "waiting"',
    '    activity: "架构方案待确认"',
    '  - id: "dev"',
    '    nickname: "Koda"',
    '    role: "工程实现"',
    '    avatar: "koda"',
    '    status: "idle"',
    '    activity: "前端模块构建"',
    '  - id: "doc"',
    '    nickname: "Sora"',
    '    role: "内容写作"',
    '    avatar: "sora"',
    '    status: "idle"',
    '    activity: "内容编排润色"',
    '  - id: "qa"',
    '    nickname: "Vera"',
    '    role: "独立验收"',
    '    avatar: "vera"',
    '    status: "idle"',
    '    activity: "全站回归质检"',
    "---",
    "AI 团队配置快照。",
  ].join("\n");

  write("pages/team.md", teamDoc);
  const first = await run(false, { blockedTerms: terms });
  assert.deepEqual(first.errors, []);

  const synced = fs.readFileSync(dest + "/src/content/pages/team.md", "utf8");
  for (const name of ["Kino", "Milo", "Vega", "Koda", "Sora", "Vera"]) {
    assert.ok(synced.includes(name));
  }
  assert.match(synced, /defaultExpanded:\s*false/);
  assert.match(synced, /staleAfterMinutes:\s*30/);

  // Idempotent dry run
  const dry = await run(true, { blockedTerms: terms });
  assert.deepEqual(dry.errors, []);
  assert.ok(dry.events.every((e) => e.startsWith("跳过 ")));

  // Blocked term in team.md fails closed and preserves last valid file
  write(
    "pages/team.md",
    teamDoc.replace("交互与视觉体验打磨", "泄露 MockSecretTeam 词"),
  );
  const blocked = await run(false, { blockedTerms: terms });
  assert.equal(blocked.errors.length, 1);
  assert.ok(blocked.errors[0].includes("命中敏感屏蔽词"));
  assert.equal(
    fs.readFileSync(dest + "/src/content/pages/team.md", "utf8"),
    synced,
  );
});

test("pages/team.md 同步含 recentItems 的脱敏近期事项列表并受敏感词门禁保护", async (t) => {
  const { write, run, dest } = fixture(t);
  const terms = "MockSecretItem";
  const teamWithItems = [
    "---",
    "publish: true",
    'title: "AI 团队"',
    "enabled: true",
    "defaultExpanded: false",
    "staleAfterMinutes: 30",
    'liveStatusUrl: ""',
    'recentUpdate: "AI 团队点阵状态架构已上线"',
    'updatedAt: "2026-12-28T20:45:00+08:00"',
    "recentItems:",
    '  - date: "12.28"',
    '    title: "AI 团队 7×7 点阵状态架构"',
    '    status: "done"',
    '    statusLabel: "已上线"',
    '    roles: ["cto", "ux", "dev", "qa"]',
    '  - date: "12.28"',
    '    title: "世界足迹与 12 国心愿地图"',
    '    status: "done"',
    '    statusLabel: "已上线"',
    '    roles: ["cto", "ux", "dev", "qa"]',
    '  - date: "12.28"',
    '    title: "独立域名与海内外访问加速"',
    '    status: "waiting"',
    '    statusLabel: "审核中"',
    '    roles: ["cto", "arch"]',
    "lead:",
    '  id: "cto"',
    '  nickname: "Kino"',
    '  role: "总控统筹"',
    '  avatar: "kino"',
    '  status: "working"',
    '  activity: "节奏统筹"',
    "members:",
    '  - id: "ux"',
    '    nickname: "Milo"',
    '    role: "体验设计"',
    '    avatar: "milo"',
    '    status: "working"',
    '    activity: "交互细节打磨中"',
    "---",
    "AI 团队近期事项同步测试。",
  ].join("\n");

  write("pages/team.md", teamWithItems);
  const res = await run(false, { blockedTerms: terms });
  assert.deepEqual(res.errors, []);

  const synced = fs.readFileSync(dest + "/src/content/pages/team.md", "utf8");
  assert.match(synced, /recentItems:/);
  assert.match(synced, /AI 团队 7×7 点阵状态架构/);
  assert.match(synced, /世界足迹与 12 国心愿地图/);
  assert.match(synced, /独立域名与海内外访问加速/);
  assert.match(synced, /statusLabel:\s*"?审核中"?/);

  // Idempotent dry-run
  const dry = await run(true, { blockedTerms: terms });
  assert.deepEqual(dry.errors, []);
  assert.ok(dry.events.every((e) => e.startsWith("跳过 ")));

  // Blocked term inside recentItems title fails closed
  write(
    "pages/team.md",
    teamWithItems.replace("独立域名与海内外访问加速", "含 MockSecretItem 的事项"),
  );
  const blocked = await run(false, { blockedTerms: terms });
  assert.equal(blocked.errors.length, 1);
  assert.ok(blocked.errors[0].includes("命中敏感屏蔽词"));
  assert.equal(
    fs.readFileSync(dest + "/src/content/pages/team.md", "utf8"),
    synced,
  );
});

test("pages/works.md 同步 projects（含 logo 压缩/缓存/dry-run 与危险协议拦截）与 upcoming", async (t) => {
  const { write, source, run, dest } = fixture(t);
  const rawLogoBytes = Buffer.from("fake-png-rgba-646x664-logo-bytes");
  write("assets/works/onepoint-icon.png", rawLogoBytes);
  write("assets/works/poster.webp", "clean-poster-webp");
  write("assets/works/clip.mp4", "clean-mp4");

  const validWorks = [
    "---",
    "publish: true",
    'title: "一些小作品"',
    "projects:",
    '  - id: "onepoint"',
    '    title: "OnePoint"',
    '    year: "2023"',
    '    meta: "MIT 开源"',
    '    summary: "基于 Electron 的跨平台桌面 AI 助手。"',
    '    logo: "../assets/works/onepoint-icon.png"',
    '    url: "https://github.com/onepointAI/onepoint"',
    '    linkLabel: "GitHub"',
    "upcoming:",
    '  - title: "独立小游戏"',
    '    summary: "轻量交互与玩法实验"',
    '    status: "筹备中"',
    '  - title: "AI 视频"',
    '    summary: "生成式影像与短片创作"',
    '    status: "筹备中"',
    "items:",
    '  - title: "Ebon Coast"',
    '    category: "video"',
    '    year: "2022"',
    '    poster: "../assets/works/poster.webp"',
    '    video: "../assets/works/clip.mp4"',
    "---",
    "作品页说明。",
  ].join("\n");

  write("pages/works.md", validWorks);

  let logoCalls = 0;
  const mockConvertLogo = (_src, dst) => {
    logoCalls += 1;
    fs.writeFileSync(dst, Buffer.from("RIFF-128x128-webp-no-exif"));
  };

  // 1. Dry-run never invokes logo converter or writes anything to disk
  const dryRes = await run(true, { convertLogo: mockConvertLogo });
  assert.deepEqual(dryRes.errors, []);
  assert.equal(logoCalls, 0);
  assert.ok(dryRes.events.some((e) => e.includes("需自动 Logo→128×128 WebP 压缩")));
  assert.deepEqual(fs.readdirSync(dest), []);

  // 2. Real sync compresses logo to .webp, rewrites projects[].logo, preserves upcoming & original source
  const first = await run(false, { convertLogo: mockConvertLogo });
  assert.deepEqual(first.errors, []);
  assert.equal(logoCalls, 1);

  const syncedWorks = fs.readFileSync(
    dest + "/src/content/pages/works.md",
    "utf8",
  );
  assert.match(syncedWorks, /logo:\s*\/blog-assets\/[a-f0-9]{20}\.webp/);
  assert.ok(!syncedWorks.includes("onepoint-icon.png"));
  assert.match(syncedWorks, /url:\s*https:\/\/github\.com\/onepointAI\/onepoint/);
  assert.match(syncedWorks, /独立小游戏/);
  assert.match(syncedWorks, /AI 视频/);
  assert.match(syncedWorks, /筹备中/);

  // Original Obsidian PNG remains untouched
  assert.ok(
    fs
      .readFileSync(source + "/assets/works/onepoint-icon.png")
      .equals(rawLogoBytes),
  );

  // 3. Second run hits Logo WebP cache with 0 extra conversions
  const second = await run(false, { convertLogo: mockConvertLogo });
  assert.deepEqual(second.errors, []);
  assert.equal(logoCalls, 1);
  assert.ok(second.events.some((e) => e.includes("已命中 Logo WebP 缓存")));

  // 4. Dangerous URL protocols (javascript:, data:, file:) are rejected fail-closed
  for (const badUrl of [
    "javascript:alert(1)",
    "  JAVASCRIPT:void(0)",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox(1)",
  ]) {
    write(
      "pages/works.md",
      validWorks.replace("https://github.com/onepointAI/onepoint", badUrl),
    );
    const blocked = await run(false, { convertLogo: mockConvertLogo });
    assert.equal(blocked.errors.length, 1);
    assert.match(blocked.errors[0], /项目链接协议不安全/);
    assert.equal(
      fs.readFileSync(dest + "/src/content/pages/works.md", "utf8"),
      syncedWorks,
    );
  }
});

function buildMockWebpBuffer(chunks) {
  const parts = [];
  for (const [fourcc, payload] of chunks) {
    const body = Buffer.from(payload);
    const header = Buffer.alloc(8);
    header.write(fourcc, 0, 4, "ascii");
    header.writeUInt32LE(body.length, 4);
    parts.push(header, body);
    if (body.length % 2 === 1) parts.push(Buffer.from([0]));
  }
  const content = Buffer.concat(parts);
  const riff = Buffer.alloc(12);
  riff.write("RIFF", 0, 4, "ascii");
  riff.writeUInt32LE(content.length + 4, 4);
  riff.write("WEBP", 8, 4, "ascii");
  return Buffer.concat([riff, content]);
}

async function startMockS3Server(
  t,
  { failPut = false, failPutAfter = null } = {},
) {
  const store = new Map();
  const requests = [];
  let putCount = 0;
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = Buffer.concat(chunks);
      requests.push({
        method: req.method,
        url: req.url,
        headers: { ...req.headers },
        body,
      });

      if (req.method === "HEAD") {
        const stored = store.get(req.url);
        if (!stored) {
          res.writeHead(404);
          res.end();
          return;
        }
        res.writeHead(200, {
          "content-length": String(stored.body.length),
          "content-type": stored.contentType,
          "cache-control": stored.cacheControl,
        });
        res.end();
        return;
      }

      if (req.method === "PUT") {
        putCount += 1;
        if (failPut || (failPutAfter !== null && putCount > failPutAfter)) {
          res.writeHead(500, { "content-type": "application/xml" });
          res.end("<Error><Code>InternalError</Code></Error>");
          return;
        }
        store.set(req.url, {
          body,
          contentType: req.headers["content-type"] || "",
          cacheControl: req.headers["cache-control"] || "",
        });
        res.writeHead(200, { etag: '"mock-etag"' });
        res.end();
        return;
      }

      res.writeHead(405);
      res.end();
    });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(
    () =>
      new Promise((resolve) => {
        server.close(() => resolve());
      }),
  );
  const { port } = server.address();
  return {
    endpoint: `http://127.0.0.1:${port}`,
    store,
    requests,
  };
}

test("s3-media SigV4 官方测试向量、HTTPS-only 公网域校验与虚拟主机/路径风格 URL", () => {
  // 1. Disabled when bucket unset
  assert.equal(resolveS3MediaConfig({}), null);
  assert.equal(resolveS3MediaConfig({ MEDIA_S3_BUCKET: "" }), null);

  // 2. Incomplete config fails with missing var names and never leaks secret
  const fakeSecret = "SUPER_SECRET_NEVER_PRINT_999";
  assert.throws(
    () =>
      resolveS3MediaConfig({
        MEDIA_S3_BUCKET: "demo-bucket",
        MEDIA_S3_SECRET_ACCESS_KEY: fakeSecret,
      }),
    (err) => {
      assert.match(err.message, /MEDIA_PUBLIC_BASE_URL/);
      assert.match(err.message, /MEDIA_S3_ENDPOINT/);
      assert.match(err.message, /MEDIA_S3_REGION/);
      assert.match(err.message, /MEDIA_S3_ACCESS_KEY_ID/);
      assert.ok(!err.message.includes(fakeSecret));
      return true;
    },
  );

  // 3. MEDIA_PUBLIC_BASE_URL strictly requires https:// and rejects userinfo credentials
  const validBase = {
    MEDIA_S3_ENDPOINT: "https://cos.ap-hongkong.myqcloud.com",
    MEDIA_S3_REGION: "ap-hongkong",
    MEDIA_S3_BUCKET: "liziro-media-1250000000",
    MEDIA_S3_ACCESS_KEY_ID: "AKID_DEMO",
    MEDIA_S3_SECRET_ACCESS_KEY: "SECRET_DEMO",
  };
  for (const badPublicUrl of [
    "http://media.liziro.com",
    "javascript:alert(1)",
    "data:text/html,hi",
    "file:///etc/passwd",
    "https://user:pass@media.liziro.com",
    "https://tokenOnly@media.liziro.com",
  ]) {
    assert.throws(
      () =>
        resolveS3MediaConfig({
          ...validBase,
          MEDIA_PUBLIC_BASE_URL: badPublicUrl,
        }),
      (err) => {
        assert.match(err.message, /MEDIA_PUBLIC_BASE_URL/);
        assert.ok(!err.message.includes("pass"));
        assert.ok(!err.message.includes("tokenOnly"));
        return true;
      },
      `Should reject MEDIA_PUBLIC_BASE_URL=${badPublicUrl}`,
    );
  }
  assert.throws(
    () =>
      resolveS3MediaConfig({
        ...validBase,
        MEDIA_PUBLIC_BASE_URL: "https://media.liziro.com",
        MEDIA_S3_ENDPOINT: "https://ak:sk_leak@cos.ap-hongkong.myqcloud.com",
      }),
    (err) => {
      assert.match(err.message, /MEDIA_S3_ENDPOINT/);
      assert.ok(!err.message.includes("sk_leak"));
      return true;
    },
  );

  // 3b. Direct createS3MediaClient({...}) must NOT bypass HTTPS-only & non-credential URL validation
  const directValidCfg = {
    bucket: "liziro-media-1250000000",
    endpoint: "https://cos.ap-hongkong.myqcloud.com",
    region: "ap-hongkong",
    accessKeyId: "AKID_DEMO",
    secretAccessKey: "SECRET_DEMO",
    publicBaseUrl: "https://media.liziro.com",
  };
  assert.doesNotThrow(() => createS3MediaClient(directValidCfg));
  for (const badDirect of [
    { ...directValidCfg, publicBaseUrl: "http://media.liziro.com" },
    { ...directValidCfg, publicBaseUrl: "javascript:alert(1)" },
    { ...directValidCfg, publicBaseUrl: "https://user:direct_pw@media.liziro.com" },
    { ...directValidCfg, endpoint: "https://user:direct_ep@cos.ap-hongkong.myqcloud.com" },
  ]) {
    assert.throws(
      () => createS3MediaClient(badDirect),
      (err) => {
        assert.match(err.message, /MEDIA_PUBLIC_BASE_URL|MEDIA_S3_ENDPOINT/);
        assert.ok(!err.message.includes("direct_pw"));
        assert.ok(!err.message.includes("direct_ep"));
        return true;
      },
    );
  }

  // 4. URL construction across Tencent COS ap-hongkong virtual-hosted, already-bucketed, and path-style
  const cosCfg = resolveS3MediaConfig({
    ...validBase,
    MEDIA_PUBLIC_BASE_URL: "https://media.liziro.com/",
    MEDIA_S3_ENDPOINT: "https://cos.ap-hongkong.myqcloud.com/",
  });
  assert.equal(cosCfg.publicBaseUrl, "https://media.liziro.com");
  assert.equal(
    buildObjectUrl(cosCfg, "blog-assets/abc.webp").href,
    "https://liziro-media-1250000000.cos.ap-hongkong.myqcloud.com/blog-assets/abc.webp",
  );

  const alreadyBucketedCfg = resolveS3MediaConfig({
    ...validBase,
    MEDIA_PUBLIC_BASE_URL: "https://media.liziro.com",
    MEDIA_S3_ENDPOINT:
      "https://liziro-media-1250000000.cos.ap-hongkong.myqcloud.com",
  });
  assert.equal(
    buildObjectUrl(alreadyBucketedCfg, "blog-assets/abc.webp").href,
    "https://liziro-media-1250000000.cos.ap-hongkong.myqcloud.com/blog-assets/abc.webp",
  );

  const pathStyleCfg = resolveS3MediaConfig({
    ...validBase,
    MEDIA_PUBLIC_BASE_URL: "https://media.liziro.com",
    MEDIA_S3_ENDPOINT: "http://127.0.0.1:9000",
    MEDIA_S3_REGION: "auto",
    MEDIA_S3_BUCKET: "r2-bucket",
    MEDIA_S3_FORCE_PATH_STYLE: "true",
  });
  assert.equal(
    buildObjectUrl(pathStyleCfg, "blog-assets/clip.mp4").href,
    "http://127.0.0.1:9000/r2-bucket/blog-assets/clip.mp4",
  );

  // 5. AWS Official SigV4 Test Vector #1: S3 GET Object
  const awsGet = signS3Request({
    method: "GET",
    url: "https://examplebucket.s3.amazonaws.com/test.txt",
    region: "us-east-1",
    service: "s3",
    accessKeyId: "AKIAIOSFODNN7EXAMPLE",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
    headers: {
      Range: "bytes=0-9",
    },
    now: new Date("2013-05-24T00:00:00.000Z"),
  });
  assert.equal(
    awsGet.signature,
    "f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41",
  );
  assert.equal(
    awsGet.headers.authorization,
    "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41",
  );

  // 6. AWS Official SigV4 Test Vector #2: S3 PUT Object (special character '$' RFC3986 encoding)
  const putBodyHash = createHash("sha256")
    .update("Welcome to Amazon S3.", "utf8")
    .digest("hex");
  const awsPut = signS3Request({
    method: "PUT",
    url: "https://examplebucket.s3.amazonaws.com/test$file.text",
    region: "us-east-1",
    service: "s3",
    accessKeyId: "AKIAIOSFODNN7EXAMPLE",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
    headers: {
      Date: "Fri, 24 May 2013 00:00:00 GMT",
      "x-amz-storage-class": "REDUCED_REDUNDANCY",
    },
    payloadHash: putBodyHash,
    now: new Date("2013-05-24T00:00:00.000Z"),
  });
  assert.equal(
    awsPut.signature,
    "98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd",
  );

  assert.equal(contentTypeForPath("demo.mp4"), "video/mp4");
  assert.equal(contentTypeForPath("shot.webp"), "image/webp");
  assert.equal(DEFAULT_S3_MAX_SYNCED_ASSET_BYTES, 200 * 1024 * 1024);
});

test("extractSafeS3ErrorCode 严格 18 项白名单且超长 XML Code 统一归为 UnknownS3Error", () => {
  assert.equal(KNOWN_S3_ERROR_CODES.size, 18);
  for (const code of KNOWN_S3_ERROR_CODES) {
    assert.equal(
      extractSafeS3ErrorCode(`<Error><Code>${code}</Code></Error>`),
      code,
    );
  }
  assert.equal(
    extractSafeS3ErrorCode("<Error><Code>CustomInternalLeak</Code></Error>"),
    "UnknownS3Error",
  );
  // Overly long <Code> (>64 chars) must also normalize to UnknownS3Error (P2 fix)
  const longCode = "A".repeat(120);
  assert.equal(
    extractSafeS3ErrorCode(`<Error><Code>${longCode}</Code></Error>`),
    "UnknownS3Error",
  );
  assert.equal(extractSafeS3ErrorCode("<Error><Message>no code</Message></Error>"), "");
  assert.equal(extractSafeS3ErrorCode(""), "");
});

test("S3/COS 端到端：全量媒体字段（含 projects[].logo 与 video/guitar/film）、脱敏转码、HEAD 缓存跳过与本地清理", async (t) => {
  const { write, run, dest } = fixture(t);
  const mockS3 = await startMockS3Server(t);

  // Keep studio asset, favicon, and CNAME to verify S3 cleanup never touches them
  fs.mkdirSync(dest + "/public/images/studio", { recursive: true });
  fs.writeFileSync(dest + "/public/images/studio/keep.webp", "studio-keep");
  fs.writeFileSync(dest + "/public/CNAME", "liziro.com\n");

  const exifWebp = buildMockWebpBuffer([
    ["VP8 ", "hero-raw"],
    ["EXIF", "GPS-SECRET-COORDS"],
  ]);
  const cleanSanitizedWebp = buildMockWebpBuffer([
    ["VP8 ", "sanitized-hero-0-exif"],
  ]);
  const rawLogoPng = Buffer.from("onepoint-rgba-logo-bytes");
  const compressedLogoWebp = buildMockWebpBuffer([["VP8 ", "logo-128-webp"]]);
  const rawBigVideo = Buffer.from("raw-unoptimized-master-mp4-".repeat(20));
  const optimizedVideo = Buffer.from("faststart-720p-h264-mp4");
  const largeFilmPosterPng = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(520 * 1024, 0x42),
  ]);
  const rawBigFilmVideo = Buffer.from("raw-4k-ai-short-film-master-mp4-".repeat(20));

  write("assets/hero/with-exif.webp", exifWebp);
  write("assets/gallery/shot.heic", "fake-heic-gallery-bytes");
  write("assets/works/onepoint-logo.png", rawLogoPng);
  write("assets/works/guitar-poster.webp", "guitar-poster-bytes");
  write("assets/works/guitar.mp4", rawBigVideo);
  write("assets/works/that-strange-dream-cover.png", largeFilmPosterPng);
  write("assets/works/that-strange-dream.mp4", rawBigFilmVideo);
  write("assets/post/pic.png", "small-png-bytes");

  write(
    "pages/home.md",
    [
      "---",
      "publish: true",
      'title: "首页"',
      "heroSlides:",
      '  - image: "../assets/hero/with-exif.webp"',
      '    caption: "01 / COS"',
      "---",
    ].join("\n"),
  );
  write(
    "pages/gallery.md",
    [
      "---",
      "publish: true",
      'title: "画册"',
      "photos:",
      '  - image: "../assets/gallery/shot.heic"',
      '    caption: "01 / NZ"',
      "---",
    ].join("\n"),
  );
  write(
    "pages/works.md",
    [
      "---",
      "publish: true",
      'title: "作品"',
      "projects:",
      '  - id: "onepoint"',
      '    title: "OnePoint"',
      '    logo: "../assets/works/onepoint-logo.png"',
      '    url: "https://github.com/onepointAI/onepoint"',
      "items:",
      '  - id: "that-strange-dream"',
      '    category: "film"',
      '    title: "那个奇怪的梦"',
      '    year: "2026"',
      '    meta: "2026 · AI 叙事短片"',
      '    duration: "03:32"',
      '    summary: "用 AI 影像重构的一段梦境片段。"',
      '    poster: "../assets/works/that-strange-dream-cover.png"',
      '    video: "../assets/works/that-strange-dream.mp4"',
      '  - id: "ebon-coast"',
      '    title: "Ebon Coast"',
      '    category: "guitar"',
      '    poster: "../assets/works/guitar-poster.webp"',
      '    video: "../assets/works/guitar.mp4"',
      "---",
    ].join("\n"),
  );
  write(
    "posts/hello.md",
    ["---", "publish: true", 'title: "Hi"', "---", "![图](../assets/post/pic.png)"].join(
      "\n",
    ),
  );

  let convertCalls = 0;
  const mockSanitize = (_src, dst) => {
    convertCalls += 1;
    fs.writeFileSync(dst, cleanSanitizedWebp);
  };
  let logoCalls = 0;
  const mockConvertLogo = (_src, dst) => {
    logoCalls += 1;
    fs.writeFileSync(dst, compressedLogoWebp);
  };
  let videoOptCalls = 0;
  const mockOptimizeVideo = (_src, dst) => {
    videoOptCalls += 1;
    fs.writeFileSync(dst, optimizedVideo);
  };
  const sharedOpts = {
    convertImage: mockSanitize,
    convertLogo: mockConvertLogo,
    optimizeVideo: mockOptimizeVideo,
    autoOptimizeVideoThresholdBytes: 100,
  };

  // Seed local mode first so public/blog-assets/ has pre-existing files to verify cleanup on switch
  const localSeed = await run(false, sharedOpts);
  assert.deepEqual(localSeed.errors, []);
  assert.equal(fs.readdirSync(dest + "/public/blog-assets").length, 8);
  assert.equal(convertCalls, 3);
  assert.equal(logoCalls, 1);
  assert.equal(videoOptCalls, 2);

  const s3Config = {
    MEDIA_PUBLIC_BASE_URL: "https://media.liziro.com",
    MEDIA_S3_ENDPOINT: mockS3.endpoint,
    MEDIA_S3_REGION: "ap-hongkong",
    MEDIA_S3_BUCKET: "liziro-test-1250000000",
    MEDIA_S3_PREFIX: "blog-assets",
    MEDIA_S3_ACCESS_KEY_ID: "AKID_TEST_KEY",
    MEDIA_S3_SECRET_ACCESS_KEY: "SECRET_TEST_KEY_SHOULD_NOT_LEAK",
    MEDIA_S3_FORCE_PATH_STYLE: "true",
  };

  // 1. dry-run in S3 mode: ONLY HEAD, zero PUT, zero converters, zero local deletion
  const dryRes = await run(true, { ...sharedOpts, s3: s3Config });
  assert.deepEqual(dryRes.errors, []);
  assert.equal(convertCalls, 3);
  assert.equal(logoCalls, 1);
  assert.equal(videoOptCalls, 2);
  assert.equal(
    mockS3.requests.filter((r) => r.method === "PUT").length,
    0,
  );
  assert.equal(
    mockS3.requests.filter((r) => r.method === "HEAD").length,
    8,
  );
  assert.equal(fs.readdirSync(dest + "/public/blog-assets").length, 8);
  assert.match(
    fs.readFileSync(dest + "/src/content/pages/home.md", "utf8"),
    /\/blog-assets\//,
  );

  // 2. First real S3 sync: HEAD(404) -> sanitize/convert/optimize in tmpdir -> PUT(200)
  mockS3.requests.length = 0;
  const firstS3 = await run(false, { ...sharedOpts, s3: s3Config });
  assert.deepEqual(firstS3.errors, []);
  assert.equal(convertCalls, 6);
  assert.equal(logoCalls, 2);
  assert.equal(videoOptCalls, 4);

  const headReqs = mockS3.requests.filter((r) => r.method === "HEAD");
  const putReqs = mockS3.requests.filter((r) => r.method === "PUT");
  assert.equal(headReqs.length, 8);
  assert.equal(putReqs.length, 8);

  for (const req of [...headReqs, ...putReqs]) {
    assert.match(
      req.headers.authorization,
      /^AWS4-HMAC-SHA256 Credential=AKID_TEST_KEY\/\d{8}\/ap-hongkong\/s3\/aws4_request, SignedHeaders=.*, Signature=[a-f0-9]{64}$/,
    );
    assert.match(req.headers["x-amz-date"], /^\d{8}T\d{6}Z$/);
    const expectedHash = createHash("sha256").update(req.body).digest("hex");
    assert.equal(req.headers["x-amz-content-sha256"], expectedHash);
  }

  for (const req of putReqs) {
    assert.equal(req.headers["cache-control"], IMMUTABLE_CACHE_CONTROL);
    if (req.url.endsWith(".webp")) {
      assert.equal(req.headers["content-type"], "image/webp");
      assert.ok(!req.body.includes(Buffer.from("EXIF")));
      assert.ok(!req.body.includes(Buffer.from("GPS-SECRET-COORDS")));
    } else if (req.url.endsWith(".mp4")) {
      assert.equal(req.headers["content-type"], "video/mp4");
      assert.ok(!req.body.equals(rawBigVideo));
      assert.ok(!req.body.equals(rawBigFilmVideo));
    } else if (req.url.endsWith(".png")) {
      assert.equal(req.headers["content-type"], "image/png");
    }
  }
  assert.ok(
    putReqs.some((r) => r.body.equals(compressedLogoWebp)),
    "Compressed 128x128 WebP logo must be uploaded via convertLogo",
  );
  assert.ok(
    putReqs.some((r) => r.body.equals(optimizedVideo)),
    "Faststart optimized video must be uploaded via optimizeVideo",
  );

  // Markdown paths across home / gallery / works (logo + film + guitar) / posts rewritten to https://media.liziro.com
  const homeMd = fs.readFileSync(dest + "/src/content/pages/home.md", "utf8");
  const galleryMd = fs.readFileSync(
    dest + "/src/content/pages/gallery.md",
    "utf8",
  );
  const worksMd = fs.readFileSync(dest + "/src/content/pages/works.md", "utf8");
  const postMd = fs.readFileSync(dest + "/src/content/posts/hello.md", "utf8");
  assert.match(
    homeMd,
    /image:\s*https:\/\/media\.liziro\.com\/blog-assets\/[a-f0-9]{20}\.webp/,
  );
  assert.match(
    galleryMd,
    /image:\s*https:\/\/media\.liziro\.com\/blog-assets\/[a-f0-9]{20}\.webp/,
  );
  assert.match(
    worksMd,
    /logo:\s*https:\/\/media\.liziro\.com\/blog-assets\/[a-f0-9]{20}\.webp/,
  );
  // Explicitly assert film item (that-strange-dream) poster (PNG->WebP) & video both rewritten to HTTPS COS URL
  assert.match(
    worksMd,
    /id:\s*"?that-strange-dream"?[\s\S]*?category:\s*"?film"?[\s\S]*?poster:\s*https:\/\/media\.liziro\.com\/blog-assets\/[a-f0-9]{20}\.webp[\s\S]*?video:\s*https:\/\/media\.liziro\.com\/blog-assets\/[a-f0-9]{20}\.mp4/,
  );
  assert.ok(!worksMd.includes("that-strange-dream-cover.png"));
  assert.equal(
    (
      worksMd.match(
        /poster:\s*https:\/\/media\.liziro\.com\/blog-assets\/[a-f0-9]{20}\.webp/g,
      ) || []
    ).length,
    2,
  );
  assert.equal(
    (
      worksMd.match(
        /video:\s*https:\/\/media\.liziro\.com\/blog-assets\/[a-f0-9]{20}\.mp4/g,
      ) || []
    ).length,
    2,
  );
  assert.match(
    postMd,
    /https:\/\/media\.liziro\.com\/blog-assets\/[a-f0-9]{20}\.png/,
  );

  // Local public/blog-assets/ automatically cleaned up; studio assets & CNAME untouched
  assert.deepEqual(fs.readdirSync(dest + "/public/blog-assets"), []);
  assert.equal(
    fs.readFileSync(dest + "/public/images/studio/keep.webp", "utf8"),
    "studio-keep",
  );
  assert.equal(fs.readFileSync(dest + "/public/CNAME", "utf8"), "liziro.com\n");

  // 3. Second S3 sync: HEAD(200) skips ALL PUTs & conversions
  mockS3.requests.length = 0;
  const secondS3 = await run(false, { ...sharedOpts, s3: s3Config });
  assert.deepEqual(secondS3.errors, []);
  assert.equal(convertCalls, 6);
  assert.equal(logoCalls, 2);
  assert.equal(videoOptCalls, 4);
  assert.equal(
    mockS3.requests.filter((r) => r.method === "HEAD").length,
    8,
  );
  assert.equal(
    mockS3.requests.filter((r) => r.method === "PUT").length,
    0,
  );
  assert.ok(secondS3.events.every((e) => e.startsWith("跳过")));
});

test("S3 部分上传失败或缺失配置时 fail-closed 回滚保留本地旧资产且日志零密钥泄露", async (t) => {
  const { write, run, dest } = fixture(t);
  write("assets/pic1.png", "local-img-1");
  write("assets/pic2.png", "local-img-2");
  write(
    "posts/keep.md",
    [
      "---",
      "publish: true",
      'title: "Keep"',
      "---",
      "![图1](../assets/pic1.png)\n![图2](../assets/pic2.png)",
    ].join("\n"),
  );

  const seed = await run(false);
  assert.deepEqual(seed.errors, []);
  const prevMd = fs.readFileSync(dest + "/src/content/posts/keep.md", "utf8");
  const prevAssets = fs.readdirSync(dest + "/public/blog-assets").sort();
  assert.equal(prevAssets.length, 2);

  const secretKey = "TOP_SECRET_COS_KEY_DO_NOT_LOG";

  // 1. Partial S3 config fails closed
  const badCfgRes = await run(false, {
    s3: {
      MEDIA_S3_BUCKET: "partial-bucket",
      MEDIA_S3_SECRET_ACCESS_KEY: secretKey,
    },
  });
  assert.equal(badCfgRes.errors.length, 1);
  assert.match(badCfgRes.errors[0], /S3 媒体上传配置不完整/);
  assert.ok(!badCfgRes.errors.join("\n").includes(secretKey));
  assert.equal(
    fs.readFileSync(dest + "/src/content/posts/keep.md", "utf8"),
    prevMd,
  );
  assert.deepEqual(
    fs.readdirSync(dest + "/public/blog-assets").sort(),
    prevAssets,
  );

  // 2. Partial upload failure (1st PUT succeeds, 2nd PUT returns 500) must fail-closed & keep ALL local files
  const partialFailS3 = await startMockS3Server(t, { failPutAfter: 1 });
  const failPutRes = await run(false, {
    s3: {
      MEDIA_PUBLIC_BASE_URL: "https://media.liziro.com",
      MEDIA_S3_ENDPOINT: partialFailS3.endpoint,
      MEDIA_S3_REGION: "ap-hongkong",
      MEDIA_S3_BUCKET: "fail-bucket",
      MEDIA_S3_ACCESS_KEY_ID: "AKID_FAIL_TEST",
      MEDIA_S3_SECRET_ACCESS_KEY: secretKey,
      MEDIA_S3_FORCE_PATH_STYLE: "true",
    },
  });
  assert.equal(failPutRes.errors.length, 1);
  assert.match(failPutRes.errors[0], /HTTP 500 InternalError/);
  assert.ok(!failPutRes.errors.join("\n").includes(secretKey));
  assert.ok(!failPutRes.errors.join("\n").includes("AKID_FAIL_TEST"));
  assert.ok(!failPutRes.events.some((e) => e.startsWith("删除 ")));
  assert.equal(
    fs.readFileSync(dest + "/src/content/posts/keep.md", "utf8"),
    prevMd,
  );
  assert.deepEqual(
    fs.readdirSync(dest + "/public/blog-assets").sort(),
    prevAssets,
  );
});

test("S3 HEAD/PUT 遇 301/303/307 重定向严禁跟随并 fail-closed 保留本地旧资产", async (t) => {
  const { write, run, dest } = fixture(t);
  write("assets/pic.png", "local-img-bytes");
  write(
    "posts/keep.md",
    ["---", "publish: true", 'title: "Keep"', "---", "![图](../assets/pic.png)"].join(
      "\n",
    ),
  );

  const seed = await run(false);
  assert.deepEqual(seed.errors, []);
  const prevMd = fs.readFileSync(dest + "/src/content/posts/keep.md", "utf8");
  const prevAssets = fs.readdirSync(dest + "/public/blog-assets");
  assert.equal(prevAssets.length, 1);

  const requests = [];
  let headStatus = 404;
  let putStatus = 303;
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      requests.push({ method: req.method, url: req.url });
      if (req.url === "/redirected-ok") {
        res.writeHead(200, { "content-type": "text/plain" });
        res.end("ok");
        return;
      }
      if (req.method === "HEAD") {
        if (headStatus >= 300 && headStatus < 400) {
          res.writeHead(headStatus, { location: "/redirected-ok" });
          res.end();
          return;
        }
        res.writeHead(headStatus);
        res.end();
        return;
      }
      if (req.method === "PUT") {
        res.writeHead(putStatus, { location: "/redirected-ok" });
        res.end();
        return;
      }
      res.writeHead(405);
      res.end();
    });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(
    () =>
      new Promise((resolve) => {
        server.close(() => resolve());
      }),
  );
  const { port } = server.address();

  const s3Cfg = {
    MEDIA_PUBLIC_BASE_URL: "https://media.liziro.com",
    MEDIA_S3_ENDPOINT: `http://127.0.0.1:${port}`,
    MEDIA_S3_REGION: "ap-hongkong",
    MEDIA_S3_BUCKET: "redirect-bucket",
    MEDIA_S3_ACCESS_KEY_ID: "AKID_REDIRECT_TEST",
    MEDIA_S3_SECRET_ACCESS_KEY: "SECRET_REDIRECT_TEST",
    MEDIA_S3_FORCE_PATH_STYLE: "true",
  };

  // 1. PUT 303 -> /redirected-ok (GET 200) must NOT be followed
  putStatus = 303;
  const put303 = await run(false, { s3: s3Cfg });
  assert.equal(put303.errors.length, 1);
  assert.match(put303.errors[0], /HTTP 303/);
  assert.match(put303.errors[0], /MEDIA_S3_ENDPOINT/);
  assert.match(put303.errors[0], /MEDIA_S3_REGION/);
  assert.ok(!requests.some((r) => r.url === "/redirected-ok"));
  assert.ok(!put303.events.some((e) => e.startsWith("删除 ")));
  assert.equal(fs.readFileSync(dest + "/src/content/posts/keep.md", "utf8"), prevMd);
  assert.deepEqual(fs.readdirSync(dest + "/public/blog-assets"), prevAssets);

  // 2. PUT 307 redirect must also fail closed without following
  requests.length = 0;
  putStatus = 307;
  const put307 = await run(false, { s3: s3Cfg });
  assert.equal(put307.errors.length, 1);
  assert.match(put307.errors[0], /HTTP 307/);
  assert.ok(!requests.some((r) => r.url === "/redirected-ok"));
  assert.deepEqual(fs.readdirSync(dest + "/public/blog-assets"), prevAssets);

  // 3. HEAD 301 redirect must also fail closed without following
  requests.length = 0;
  headStatus = 301;
  const head301 = await run(false, { s3: s3Cfg });
  assert.equal(head301.errors.length, 1);
  assert.match(head301.errors[0], /HTTP 301/);
  assert.match(head301.errors[0], /MEDIA_S3_ENDPOINT/);
  assert.ok(!requests.some((r) => r.url === "/redirected-ok"));
  assert.deepEqual(fs.readdirSync(dest + "/public/blog-assets"), prevAssets);
});

test("短密钥（<4字符）、Authorization 头、64-hex 签名与超长 XML Code 彻底脱敏", async (t) => {
  const { write, run, dest } = fixture(t);
  write("assets/pic.png", "cred-guard-img");
  write(
    "posts/keep.md",
    ["---", "publish: true", 'title: "Keep"', "---", "![图](../assets/pic.png)"].join(
      "\n",
    ),
  );

  const seed = await run(false);
  assert.deepEqual(seed.errors, []);
  const prevAssets = fs.readdirSync(dest + "/public/blog-assets");

  const shortAk = "k9";
  const shortSk = "s7x";
  const shortCredCfg = {
    MEDIA_PUBLIC_BASE_URL: "https://media.liziro.com",
    MEDIA_S3_ENDPOINT: "http://127.0.0.1:9",
    MEDIA_S3_REGION: "ap-hongkong",
    MEDIA_S3_BUCKET: "short-cred-bucket",
    MEDIA_S3_ACCESS_KEY_ID: shortAk,
    MEDIA_S3_SECRET_ACCESS_KEY: shortSk,
    MEDIA_S3_FORCE_PATH_STYLE: "true",
  };

  // 1. Network error echoing short credentials + full Authorization header must be redacted
  const netErrRes = await run(false, {
    s3: shortCredCfg,
    fetchImpl: async (_url, init) => {
      if (init?.method === "HEAD") return new Response(null, { status: 404 });
      throw new Error(
        `socket error with key=${shortAk} secret=${shortSk} Authorization: ${init?.headers?.authorization}`,
      );
    },
  });
  assert.equal(netErrRes.errors.length, 1);
  assert.match(netErrRes.errors[0], /NetworkError/);
  const netErrText = [...netErrRes.errors, ...netErrRes.events].join("\n");
  assert.ok(!netErrText.includes(shortAk));
  assert.ok(!netErrText.includes(shortSk));
  assert.ok(!netErrText.includes("AWS4-HMAC-SHA256"));
  assert.deepEqual(fs.readdirSync(dest + "/public/blog-assets"), prevAssets);

  // 2. HTTP 403 XML <Code> embedding short credential or overly long (>64 chars) code -> UnknownS3Error
  const longBadCode = `BadKey_${shortAk}_${shortSk}_${"X".repeat(90)}`;
  const httpErrRes = await run(false, {
    s3: shortCredCfg,
    fetchImpl: async (_url, init) => {
      if (init?.method === "HEAD") return new Response(null, { status: 404 });
      return new Response(
        `<Error><Code>${longBadCode}</Code><Message>secret ${shortSk}</Message></Error>`,
        { status: 403, headers: { "content-type": "application/xml" } },
      );
    },
  });
  assert.equal(httpErrRes.errors.length, 1);
  assert.match(httpErrRes.errors[0], /HTTP 403 UnknownS3Error/);
  const httpErrText = [...httpErrRes.errors, ...httpErrRes.events].join("\n");
  assert.ok(!httpErrText.includes(shortAk));
  assert.ok(!httpErrText.includes(shortSk));
  assert.ok(!httpErrText.includes("BadKey_"));
  assert.deepEqual(fs.readdirSync(dest + "/public/blog-assets"), prevAssets);

  // 3. 403 XML <Code> and network error echoing current 64-hex SigV4 signature -> 0 echo
  const sigCfg = {
    MEDIA_PUBLIC_BASE_URL: "https://media.liziro.com",
    MEDIA_S3_ENDPOINT: "http://127.0.0.1:9",
    MEDIA_S3_REGION: "ap-hongkong",
    MEDIA_S3_BUCKET: "sig-echo-bucket",
    MEDIA_S3_ACCESS_KEY_ID: "AKID_SIG_TEST",
    MEDIA_S3_SECRET_ACCESS_KEY: "SECRET_SIG_TEST",
    MEDIA_S3_FORCE_PATH_STYLE: "true",
  };

  let echoedSig1 = "";
  const xmlSigRes = await run(false, {
    s3: sigCfg,
    fetchImpl: async (_url, init) => {
      if (init?.method === "HEAD") return new Response(null, { status: 404 });
      const m = /Signature=([a-f0-9]{64})/i.exec(
        init?.headers?.authorization || "",
      );
      assert.ok(m, "PUT request must carry 64-hex SigV4 signature");
      echoedSig1 = m[1];
      return new Response(
        `<Error><Code>${echoedSig1}</Code><Message>bad sig</Message></Error>`,
        { status: 403, headers: { "content-type": "application/xml" } },
      );
    },
  });
  assert.equal(xmlSigRes.errors.length, 1);
  assert.match(xmlSigRes.errors[0], /HTTP 403 UnknownS3Error/);
  assert.ok(![...xmlSigRes.errors, ...xmlSigRes.events].join("\n").includes(echoedSig1));

  let echoedSig2 = "";
  const netSigRes = await run(false, {
    s3: sigCfg,
    fetchImpl: async (_url, init) => {
      if (init?.method === "HEAD") return new Response(null, { status: 404 });
      const m = /Signature=([a-f0-9]{64})/i.exec(
        init?.headers?.authorization || "",
      );
      assert.ok(m, "PUT request must carry 64-hex SigV4 signature");
      echoedSig2 = m[1];
      throw new Error(`custom proxy failure signature: ${echoedSig2}`);
    },
  });
  assert.equal(netSigRes.errors.length, 1);
  assert.match(netSigRes.errors[0], /NetworkError/);
  const netOut = [...netSigRes.errors, ...netSigRes.events].join("\n");
  assert.ok(!netOut.includes(echoedSig2));
  assert.ok(!netOut.includes("custom proxy failure"));
  assert.deepEqual(fs.readdirSync(dest + "/public/blog-assets"), prevAssets);
});
