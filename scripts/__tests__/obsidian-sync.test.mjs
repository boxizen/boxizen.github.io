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

test("清理过期同步图时绝不误删 public/images/studio 与 favicon", (t) => {
  const { note, write, run, dest } = fixture(t);
  fs.mkdirSync(dest + "/public/images/studio", { recursive: true });
  fs.writeFileSync(dest + "/public/images/studio/mono-portrait.webp", "studio");
  fs.writeFileSync(dest + "/public/favicon.ico", "ico");
  fs.writeFileSync(dest + "/public/favicon.svg", "<svg/>");

  write("assets/temp.png", "synced-img");
  note("hello", "![[temp.png]]");
  assert.deepEqual(run().errors, []);
  assert.equal(fs.readdirSync(dest + "/public/blog-assets").length, 1);

  // Unpublish post to trigger stale pruning
  note("hello", "", "publish: false");
  assert.deepEqual(run().errors, []);
  assert.deepEqual(fs.readdirSync(dest + "/public/blog-assets"), []);

  // Studio images and favicons must remain completely untouched
  assert.equal(
    fs.readFileSync(dest + "/public/images/studio/mono-portrait.webp", "utf8"),
    "studio",
  );
  assert.equal(fs.readFileSync(dest + "/public/favicon.ico", "utf8"), "ico");
  assert.equal(fs.readFileSync(dest + "/public/favicon.svg", "utf8"), "<svg/>");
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
