import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import { sync } from "../lib/obsidian-sync.mjs";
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
    run: (dry = false, opts = {}) => sync({ source, dest, dry, ...opts }),
    read: (name) =>
      fs.readFileSync(dest + "/src/content/posts/" + name + ".md", "utf8"),
  };
}
test("只有显式发布的文章参与双链解析", (t) => {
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
  assert.deepEqual(run().errors, []);
  assert.deepEqual(fs.readdirSync(dest + "/src/content/posts").sort(), [
    "a.md",
    "b.md",
  ]);
  assert.match(read("a"), /\[b\]\(\/posts\/hello\) secret 别名 draft/);
});
test("预演、图片去重、幂等和撤稿", (t) => {
  const { note, write, run, read, dest } = fixture(t);
  write("assets/p.png", "img");
  note(
    "a",
    "![[p.png]] ![[assets/p.png|图]] ![a](assets/p.png) ![b](../assets/p.png)",
    "publish: true\ncover: assets/p.png",
  );
  assert.equal(run(true).events.length, 2);
  assert.deepEqual(fs.readdirSync(dest), []);
  assert.deepEqual(run().errors, []);
  assert.equal(read("a").match(/\/blog-assets\/[a-f0-9]{20}\.png/g).length, 5);
  assert.ok(run().events.every((e) => e.startsWith("跳过")));
  note("a", "", "publish: false");
  assert.equal(run(true).events.filter((e) => e.startsWith("删除")).length, 2);
  assert.ok(read("a"));
  run();
  assert.deepEqual(fs.readdirSync(dest + "/public/blog-assets"), []);
  assert.throws(() => read("a"));
});
test("拒绝目录和文件链接、越界图片、私密路径", (t) => {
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
  assert.equal(run().errors.length, 9);
  assert.deepEqual(fs.readdirSync(dest), []);
});

test("安全错误保留上一次同步的文章和附件", (t) => {
  const { note, write, run, read, dest } = fixture(t);
  write("assets/map.png", "map");
  note("walk", "![[map.png]]");
  assert.deepEqual(run().errors, []);
  const original = read("walk");
  const assets = fs.readdirSync(dest + "/public/blog-assets");
  note("walk", "02\x20主题");
  for (const dry of [true, false]) {
    const result = run(dry);
    assert.equal(result.errors.length, 1);
    assert.ok(!result.events.some((event) => event.startsWith("删除 ")));
    assert.equal(read("walk"), original);
    assert.deepEqual(fs.readdirSync(dest + "/public/blog-assets"), assets);
  }
});

test("清理过期同步图时绝不误删 public/images/studio、favicon 与 CNAME", (t) => {
  const { note, write, run, dest } = fixture(t);
  fs.mkdirSync(dest + "/public/images/studio", { recursive: true });
  fs.writeFileSync(dest + "/public/images/studio/mono-portrait.webp", "studio");
  fs.writeFileSync(dest + "/public/favicon.ico", "ico");
  fs.writeFileSync(dest + "/public/favicon.svg", "<svg/>");
  fs.writeFileSync(dest + "/public/CNAME", "liziro.com\n");

  write("assets/temp.png", "synced-img");
  note("hello", "![[temp.png]]");
  assert.deepEqual(run().errors, []);
  assert.equal(fs.readdirSync(dest + "/public/blog-assets").length, 1);

  // Unpublish post to trigger stale pruning
  note("hello", "", "publish: false");
  assert.deepEqual(run().errors, []);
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

test("OBSIDIAN_BLOCKED_TERMS 命中 frontmatter 或正文时阻断同步并暂停清理", (t) => {
  const { note, write, run, read, dest } = fixture(t);
  const terms = "MockCity,MockCorp\nMockNick";

  // Seed one valid synced note + asset
  write("assets/ok.png", "ok");
  note("clean", "![[ok.png]]\n正常公开正文", "publish: true\ntitle: 公开记录");
  assert.deepEqual(run(false, { blockedTerms: terms }).errors, []);
  const original = read("clean");
  const assets = fs.readdirSync(dest + "/public/blog-assets");

  // Frontmatter hit (case-insensitive) + body hits
  note("fm-leak", "正文很干净", "publish: true\ntitle: 记录 mockcity 见闻");
  note("body-leak-1", "曾经在 MOCKCORP 写代码", "publish: true");
  note("body-leak-2", "和 mocknick 一起散步", "publish: true");
  // Also unpublish clean to confirm stale pruning is paused on any error
  note("clean", "", "publish: false");

  for (const dry of [true, false]) {
    const res = run(dry, { blockedTerms: terms });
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

test("draft 字段 fail-closed 严格拦截字符串与非 false 真值", (t) => {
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

  const res = run();
  assert.deepEqual(res.errors, []);
  assert.deepEqual(fs.readdirSync(dest + "/src/content/posts").sort(), [
    "ok-bool-false.md",
    "ok-null.md",
    "ok-omitted.md",
    "ok-str-false.md",
  ]);
});

test("pages/travel.md 正常同步 trips/groups 结构并受敏感词门禁保护", (t) => {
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

  const first = run(false, { blockedTerms: terms });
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
  const dry = run(true, { blockedTerms: terms });
  assert.deepEqual(dry.errors, []);
  assert.ok(dry.events.every((e) => e.startsWith("跳过 ")));

  // Blocked term in travel.md is intercepted and preserves last valid file
  write(
    "pages/travel.md",
    travelDoc.replace("世界地图足迹记录。", "包含 MockSecret 敏感词"),
  );
  const blocked = run(false, { blockedTerms: terms });
  assert.equal(blocked.errors.length, 1);
  assert.ok(blocked.errors[0].includes("命中敏感屏蔽词"));
  assert.equal(
    fs.readFileSync(dest + "/src/content/pages/travel.md", "utf8"),
    syncedTravel,
  );
});

test("pages/travel.md 保留 periodLabel 字段（如 2017年前）并正常同步", (t) => {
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
  const res = run(false);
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

test("Frontmatter 媒体（图片/视频/音频）同步重写、陈旧清理与越界路径拦截", (t) => {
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
  const first = run(false);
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
  const second = run(false);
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
  const pruned = run(false);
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
  const escaped = run(false);
  assert.equal(escaped.errors.length, 1);
  assert.match(escaped.errors[0], /附件越界或格式不支持/);
  // Previous valid synced files remain intact (fail-closed)
  assert.equal(fs.readdirSync(dest + "/public/blog-assets").length, 3);
});

test("超限大资源触发 fail-closed 体积门禁并保留上一次有效产物", (t) => {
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
  const ok = run(false, {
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
  const blockedImg = run(false, {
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
  const blockedVid = run(false, {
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
  const optOk = run(false, {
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

  const cachedRun = run(false, {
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

test("HEIC/HEIF 图片自动转换为脱敏 WebP、重写引用路径、支持缓存跳过与 dry-run 只读", (t) => {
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
  const dryRes = run(true, { convertHeic: mockConvert });
  assert.deepEqual(dryRes.errors, []);
  assert.equal(convertCalls, 0);
  assert.ok(dryRes.events.some((e) => e.includes("需自动 HEIC→WebP 脱敏转换")));
  assert.deepEqual(fs.readdirSync(dest), []);

  // 2. Real sync converts both .heic / .HEIC into .webp and rewrites frontmatter paths
  const first = run(false, { convertHeic: mockConvert });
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
  const second = run(false, { convertHeic: mockConvert });
  assert.deepEqual(second.errors, []);
  assert.equal(convertCalls, 2);
  assert.ok(second.events.some((e) => e.includes("已命中 WebP 转换缓存")));
});

test("含 EXIF/XMP 或超 500KB 的 WebP/JPEG 同步自动脱敏剥离元数据且不改源文件", (t) => {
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
  const dryRes = run(true, { convertImage: mockSanitize });
  assert.deepEqual(dryRes.errors, []);
  assert.equal(convertedSrcs.length, 0);
  assert.equal(
    dryRes.events.filter((e) => e.includes("需自动 图片→WebP 脱敏轻量化"))
      .length,
    3,
  );
  assert.deepEqual(fs.readdirSync(dest), []);

  // 2. Real sync sanitizes the 3 images (EXIF, XMP, >500KB), copies clean-small directly, preserves position
  const first = run(false, { convertImage: mockSanitize });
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
  const second = run(false, { convertImage: mockSanitize });
  assert.deepEqual(second.errors, []);
  assert.equal(convertedSrcs.length, 3);
  assert.ok(second.events.every((e) => e.startsWith("跳过 ")));
});

test("pages/travel.md 同步 12 国心愿清单（含 status/region/无 year 与 AQ 南极）并保持幂等", (t) => {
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
  const res = run(false);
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
  const dry = run(true);
  assert.deepEqual(dry.errors, []);
  assert.ok(dry.events.every((e) => e.startsWith("跳过 ")));
});

test("pages/team.md 同步 6 机器人组织架构配置并受敏感词门禁保护", (t) => {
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
  const first = run(false, { blockedTerms: terms });
  assert.deepEqual(first.errors, []);

  const synced = fs.readFileSync(dest + "/src/content/pages/team.md", "utf8");
  for (const name of ["Kino", "Milo", "Vega", "Koda", "Sora", "Vera"]) {
    assert.ok(synced.includes(name));
  }
  assert.match(synced, /defaultExpanded:\s*false/);
  assert.match(synced, /staleAfterMinutes:\s*30/);

  // Idempotent dry run
  const dry = run(true, { blockedTerms: terms });
  assert.deepEqual(dry.errors, []);
  assert.ok(dry.events.every((e) => e.startsWith("跳过 ")));

  // Blocked term in team.md fails closed and preserves last valid file
  write(
    "pages/team.md",
    teamDoc.replace("交互与视觉体验打磨", "泄露 MockSecretTeam 词"),
  );
  const blocked = run(false, { blockedTerms: terms });
  assert.equal(blocked.errors.length, 1);
  assert.ok(blocked.errors[0].includes("命中敏感屏蔽词"));
  assert.equal(
    fs.readFileSync(dest + "/src/content/pages/team.md", "utf8"),
    synced,
  );
});

test("pages/team.md 同步含 recentItems 的脱敏近期事项列表并受敏感词门禁保护", (t) => {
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
  const res = run(false, { blockedTerms: terms });
  assert.deepEqual(res.errors, []);

  const synced = fs.readFileSync(dest + "/src/content/pages/team.md", "utf8");
  assert.match(synced, /recentItems:/);
  assert.match(synced, /AI 团队 7×7 点阵状态架构/);
  assert.match(synced, /世界足迹与 12 国心愿地图/);
  assert.match(synced, /独立域名与海内外访问加速/);
  assert.match(synced, /statusLabel:\s*"?审核中"?/);

  // Idempotent dry-run
  const dry = run(true, { blockedTerms: terms });
  assert.deepEqual(dry.errors, []);
  assert.ok(dry.events.every((e) => e.startsWith("跳过 ")));

  // Blocked term inside recentItems title fails closed
  write(
    "pages/team.md",
    teamWithItems.replace("独立域名与海内外访问加速", "含 MockSecretItem 的事项"),
  );
  const blocked = run(false, { blockedTerms: terms });
  assert.equal(blocked.errors.length, 1);
  assert.ok(blocked.errors[0].includes("命中敏感屏蔽词"));
  assert.equal(
    fs.readFileSync(dest + "/src/content/pages/team.md", "utf8"),
    synced,
  );
});

test("pages/works.md 同步 projects（含 logo 压缩/缓存/dry-run 与危险协议拦截）与 upcoming", (t) => {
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
  const dryRes = run(true, { convertLogo: mockConvertLogo });
  assert.deepEqual(dryRes.errors, []);
  assert.equal(logoCalls, 0);
  assert.ok(dryRes.events.some((e) => e.includes("需自动 Logo→128×128 WebP 压缩")));
  assert.deepEqual(fs.readdirSync(dest), []);

  // 2. Real sync compresses logo to .webp, rewrites projects[].logo, preserves upcoming & original source
  const first = run(false, { convertLogo: mockConvertLogo });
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
  const second = run(false, { convertLogo: mockConvertLogo });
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
    const blocked = run(false, { convertLogo: mockConvertLogo });
    assert.equal(blocked.errors.length, 1);
    assert.match(blocked.errors[0], /项目链接协议不安全/);
    assert.equal(
      fs.readFileSync(dest + "/src/content/pages/works.md", "utf8"),
      syncedWorks,
    );
  }
});
