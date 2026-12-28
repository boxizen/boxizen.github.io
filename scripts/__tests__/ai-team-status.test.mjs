import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  assertSanitizedJson,
  buildSanitizedSnapshot,
  computeSnapshotFingerprint,
  pushSnapshotToGist,
  runStatusSync,
  shouldPushGist,
  validateGistId,
} from "../lib/ai-team-status.mjs";
import {
  applyLivePayload,
  isAllowedLiveResponseUrl,
  isAllowedLiveStatusUrl,
  pickMiniTrioAvatars,
} from "../../src/lib/ai-team-logic.mjs";

const NOW = Date.parse("2026-12-28T19:10:00+08:00");

test("第 1 层 Fail-Closed：未配置 AI_TEAM_ALLOWED_CHATS 强制拒绝采集", async () => {
  for (const empty of [undefined, "", "   ", " , \n "]) {
    assert.throws(
      () => buildSanitizedSnapshot({ items: [], works: [], allowedChats: empty }),
      /AI_TEAM_ALLOWED_CHATS/,
    );
    await assert.rejects(
      () =>
        runStatusSync({
          allowedChats: empty,
          collectFn: () => {
            throw Error("SHOULD_NOT_CALL_COLLECT");
          },
        }),
      /AI_TEAM_ALLOWED_CHATS/,
    );
  }
});

test("第 1+2 层隔离：混合工作群/Home群/Byte镜像/CFO 与白名单群时严格只采白名单并 100% 映射脱敏短语", () => {
  const allowedChat = "MockSpace | Alpha";
  const secretRawTitle = "机密需求 /Users/mock/repo https://internal.example.com/pr/42";

  const items = [
    // Allowed chat: UX working, Arch waiting, Dev recently done
    {
      uid: "item-1",
      title: secretRawTitle,
      status: "in_progress",
      chat: { id: "c1", kind: "group", title: allowedChat },
      owner: { botId: "b-cto", name: "CTO · 工作总控" },
      assignee: { kind: "bot", botId: "b-ux", name: "UX · 产品设计" },
      lastActivityAt: NOW - 3 * 60_000,
    },
    {
      uid: "item-2",
      title: "另一个原始标题：内部方案评审",
      status: "needs_you",
      chat: { id: "c1", kind: "group", title: allowedChat },
      owner: { botId: "b-arch", name: "bot:Arch · 技术架构" },
      assignee: { kind: "owner", name: "Owner" },
      lastActivityAt: NOW - 5 * 60_000,
    },
    {
      uid: "item-3",
      title: "刚完成的原始标题",
      status: "done",
      chat: { id: "c1", kind: "group", title: allowedChat },
      owner: { botId: "b-dev", name: "Dev · 编码实现" },
      closedAt: NOW - 8 * 60_000,
    },
    // Excluded: Work group (must be completely dropped!)
    {
      uid: "work-item-1",
      title: "工作群敏感需求",
      status: "in_progress",
      chat: { id: "c-work", kind: "group", title: "Work | Internal" },
      owner: { botId: "b-qa", name: "QA · 验收评审" },
      assignee: { kind: "bot", botId: "b-qa", name: "QA · 验收评审" },
      lastActivityAt: NOW - 1 * 60_000,
    },
    // Excluded: Home chat (must be dropped!)
    {
      uid: "home-item-1",
      title: "Home 私聊",
      status: "in_progress",
      chat: { id: "c-home", kind: "direct", title: "Home" },
      owner: { botId: "b-doc", name: "Doc · 文档写作" },
      lastActivityAt: NOW - 1 * 60_000,
    },
    // Excluded: Byte-* mirror bot & CFO even if chat matched
    {
      uid: "byte-item-1",
      title: "Byte 镜像任务",
      status: "in_progress",
      chat: { id: "c1", kind: "group", title: allowedChat },
      owner: { botId: "b-byte-qa", name: "Byte-QA 质检" },
      assignee: { kind: "bot", botId: "b-byte-qa", name: "Byte-QA 质检" },
      lastActivityAt: NOW - 1 * 60_000,
    },
    {
      uid: "cfo-item-1",
      title: "财务计划",
      status: "in_progress",
      chat: { id: "c1", kind: "group", title: allowedChat },
      owner: { botId: "b-cfo", name: "CFO · 财务" },
      lastActivityAt: NOW - 1 * 60_000,
    },
  ];

  const works = [
    {
      id: "w-1",
      title: "secret-worktree-path /Users/mock/project",
      state: "running",
      role: "dev",
      source: { source: "chat", title: "Work | Internal" },
      startedAt: NOW - 2 * 60_000,
    },
  ];

  const { snapshot, jsonText } = buildSanitizedSnapshot({
    items,
    works,
    allowedChats: allowedChat,
    blockedTerms: "MockSecretCorp,MockSecretNick",
    now: NOW,
  });

  // Verify exact schema v1 & derived statuses
  assert.equal(snapshot.schemaVersion, 1);
  assert.equal(snapshot.staleAfterMinutes, 30);
  assert.equal(snapshot.lead.id, "cto");
  assert.equal(snapshot.lead.status, "working");
  assert.equal(snapshot.lead.activity, "节奏统筹");

  const byId = Object.fromEntries(snapshot.members.map((m) => [m.id, m]));
  assert.equal(byId.ux.status, "working");
  assert.equal(byId.ux.activity, "交互细节打磨中");
  assert.equal(byId.arch.status, "waiting");
  assert.equal(byId.arch.activity, "架构方案待确认");
  // Dev, Doc, QA had only excluded work-group/home/done records -> strictly idle!
  assert.equal(byId.dev.status, "idle");
  assert.equal(byId.doc.status, "idle");
  assert.equal(byId.qa.status, "idle");

  assert.equal(snapshot.activeCount, 2);
  assert.equal(snapshot.headline, "交互细节打磨中");
  assert.equal(snapshot.recentUpdate, "交互与视觉体验打磨");

  // Verify ZERO raw title, URL, path, chat title, or bot ID leakage
  for (const forbidden of [
    allowedChat,
    "Work | Internal",
    "Home",
    "机密需求",
    "/Users/",
    "https://",
    "internal.example.com",
    "b-cto",
    "b-ux",
    "Byte",
    "CFO",
    "个人项目",
  ]) {
    assert.ok(
      !jsonText.includes(forbidden),
      `Output JSON must not contain ${forbidden}`,
    );
  }
  assert.ok(Buffer.byteLength(jsonText, "utf8") < 2048);
});

test("第 3 层隐私阻断词门禁：命中 OBSIDIAN_BLOCKED_TERMS、路径、群名或内置规则时 fail-closed 中止", () => {
  const validJson = JSON.stringify({
    schemaVersion: 1,
    updatedAt: "2026-12-28T11:10:00.000Z",
    staleAfterMinutes: 30,
    activeCount: 1,
    headline: "交互细节打磨中",
    recentUpdate: "交互与视觉体验打磨",
  });

  // Clean passes
  assert.doesNotThrow(() =>
    assertSanitizedJson(validJson, {
      blockedTerms: "MockBlockedA,MockBlockedB",
      allowedChats: ["MockChatAlpha"],
    }),
  );

  // Blocked term hit
  assert.throws(
    () =>
      assertSanitizedJson(validJson.replace("交互细节打磨中", "MockBlockedA"), {
        blockedTerms: "MockBlockedA",
      }),
    /命中敏感屏蔽词/,
  );

  // Built-in path / URL / defensive label / chat name hits
  for (const badPayload of [
    validJson.replace("交互细节打磨中", "/Users/mock/code"),
    validJson.replace("交互细节打磨中", "https://example.com"),
    validJson.replace("交互细节打磨中", "个人项目更新"),
    validJson.replace("交互细节打磨中", "MockChatAlpha"),
  ]) {
    assert.throws(() =>
      assertSanitizedJson(badPayload, { allowedChats: ["MockChatAlpha"] }),
    );
  }
});

test("第 4 层 Gist 推送：拒绝 3xx 重定向、校验 ID、绝不回显 token、未变化跳过推送", async (t) => {
  const secretToken = "ghp_SUPER_SECRET_TOKEN_999888777";
  const validGistId = "0123456789abcdef0123456789abcdef";

  // Invalid Gist ID rejected
  assert.throws(() => validateGistId("not-hex!"), /格式非法/);
  assert.throws(() => validateGistId("abc123"), /格式非法/);

  // 3xx redirect strictly rejected with manual redirect mode and zero token leak
  let capturedOpts = null;
  await assert.rejects(
    () =>
      pushSnapshotToGist({
        gistId: validGistId,
        token: secretToken,
        jsonText: "{}\n",
        fetchFn: async (_url, opts) => {
          capturedOpts = opts;
          return { status: 302, ok: false, type: "basic" };
        },
      }),
    (err) => {
      assert.match(err.message, /GIST_REDIRECT_BLOCKED/);
      assert.ok(!err.message.includes(secretToken));
      return true;
    },
  );
  assert.equal(capturedOpts.redirect, "manual");
  assert.equal(capturedOpts.method, "PATCH");

  // 401/network errors never leak token
  await assert.rejects(
    () =>
      pushSnapshotToGist({
        gistId: validGistId,
        token: secretToken,
        jsonText: "{}\n",
        fetchFn: async () => ({ status: 401, ok: false, type: "basic" }),
      }),
    (err) => {
      assert.match(err.message, /GIST_HTTP_401/);
      assert.ok(!err.message.includes(secretToken));
      return true;
    },
  );

  await assert.rejects(
    () =>
      pushSnapshotToGist({
        gistId: validGistId,
        token: secretToken,
        jsonText: "{}\n",
        fetchFn: async () => {
          throw Error(`connect failed with ${secretToken}`);
        },
      }),
    (err) => {
      assert.match(err.message, /GIST_NETWORK_ERROR/);
      assert.ok(!err.message.includes(secretToken));
      return true;
    },
  );

  // Diff fingerprint + 25 min heartbeat skip logic
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ai-team-sync-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const outPath = path.join(dir, "ai-team-status.json");
  const stateFile = path.join(dir, "state.json");

  let pushCalls = 0;
  const mockFetch = async () => {
    pushCalls += 1;
    return { status: 200, ok: true, type: "basic" };
  };
  const collectSame = () => ({
    items: [
      {
        uid: "u1",
        status: "in_progress",
        chat: { title: "MockSpace | Alpha" },
        owner: { name: "CTO · 工作总控" },
        assignee: { kind: "bot", name: "UX · 产品设计" },
        lastActivityAt: NOW - 60_000,
      },
    ],
    works: [],
  });

  // 1st run pushes (initial)
  const r1 = await runStatusSync({
    allowedChats: "MockSpace | Alpha",
    gistId: validGistId,
    gistToken: secretToken,
    outPath,
    stateFile,
    now: NOW,
    collectFn: collectSame,
    fetchFn: mockFetch,
  });
  assert.equal(r1.pushedGist, true);
  assert.equal(r1.pushReason, "initial");
  assert.equal(r1.wroteLocal, true);
  assert.equal(pushCalls, 1);
  assert.ok(fs.existsSync(outPath));

  // 2nd run 10 min later with identical state skips push
  const r2 = await runStatusSync({
    allowedChats: "MockSpace | Alpha",
    gistId: validGistId,
    gistToken: secretToken,
    outPath,
    stateFile,
    now: NOW + 10 * 60_000,
    collectFn: collectSame,
    fetchFn: mockFetch,
  });
  assert.equal(r2.pushedGist, false);
  assert.equal(r2.pushReason, "unchanged_within_heartbeat");
  assert.equal(pushCalls, 1);
  assert.equal(r2.fingerprint, computeSnapshotFingerprint(r1.snapshot));

  // 3rd run 26 min later triggers heartbeat push
  const r3 = await runStatusSync({
    allowedChats: "MockSpace | Alpha",
    gistId: validGistId,
    gistToken: secretToken,
    outPath,
    stateFile,
    now: NOW + 26 * 60_000,
    collectFn: collectSame,
    fetchFn: mockFetch,
  });
  assert.equal(r3.pushedGist, true);
  assert.equal(r3.pushReason, "heartbeat");
  assert.equal(pushCalls, 2);

  // Verify shouldPushGist directly on status change
  const changedDecision = shouldPushGist({
    fingerprint: "new-fp",
    prevState: { fingerprint: "old-fp", pushedAt: NOW },
    now: NOW + 60_000,
  });
  assert.equal(changedDecision.shouldPush, true);
  assert.equal(changedDecision.reason, "changed");
});

test("前端 URL 白名单校验、实时更新合并与超过 30 分钟自动降级待机态", () => {
  // Allowed URLs
  assert.equal(isAllowedLiveStatusUrl("/data/ai-team-status.json"), true);
  assert.equal(
    isAllowedLiveStatusUrl(
      "https://gist.githubusercontent.com/boxizen/0123456789abcdef/raw/ai-team-status.json",
    ),
    true,
  );
  // Blocked URLs
  for (const bad of [
    "",
    "   ",
    "//evil.com/status.json",
    "http://gist.githubusercontent.com/u/id/raw/x.json",
    "https://evil.example.com/status.json",
    "javascript:alert(1)",
    "/data/a b.json",
  ]) {
    assert.equal(isAllowedLiveStatusUrl(bad), false, `Should reject: ${bad}`);
  }

  const baseConfig = {
    staleAfterMinutes: 30,
    recentUpdate: "交互与视觉体验打磨",
    lead: {
      id: "cto",
      nickname: "Kino",
      role: "总控统筹",
      avatar: "kino",
      status: "working",
      activity: "节奏统筹",
    },
    members: [
      { id: "ux", nickname: "Milo", role: "体验设计", avatar: "milo", status: "working", activity: "交互细节打磨中" },
      { id: "arch", nickname: "Vega", role: "系统架构", avatar: "vega", status: "waiting", activity: "架构方案待确认" },
      { id: "dev", nickname: "Koda", role: "工程实现", avatar: "koda", status: "idle", activity: "前端模块构建" },
      { id: "doc", nickname: "Sora", role: "内容写作", avatar: "sora", status: "idle", activity: "内容编排润色" },
      { id: "qa", nickname: "Vera", role: "独立验收", avatar: "vera", status: "idle", activity: "全站回归质检" },
    ],
  };

  // Fresh live payload switches Koda to working & Vera to waiting
  const fresh = applyLivePayload(
    baseConfig,
    {
      schemaVersion: 1,
      updatedAt: new Date(NOW - 2 * 60_000).toISOString(),
      staleAfterMinutes: 30,
      headline: "前端模块构建",
      recentUpdate: "前端模块构建与优化",
      lead: { id: "cto", status: "working", activity: "节奏统筹" },
      members: [
        { id: "ux", status: "idle", activity: "体验细节更新" },
        { id: "arch", status: "idle", activity: "工程链路优化" },
        { id: "dev", status: "working", activity: "前端模块构建" },
        { id: "doc", status: "idle", activity: "内容编排润色" },
        { id: "qa", status: "waiting", activity: "验收结论待确认" },
      ],
    },
    NOW,
  );
  assert.equal(fresh.isStale, false);
  assert.equal(fresh.isAllIdle, false);
  assert.equal(fresh.barMode, "working");
  assert.equal(fresh.barCountText, "2 位协作中");
  assert.equal(fresh.barSubText, "前端模块构建");
  assert.equal(fresh.syncMetaText, "2 分钟前同步");
  assert.deepEqual(fresh.trioAvatars, ["kino", "koda", "vera"]);

  // Stale payload (> 30 min) gracefully degrades all roles to idle standby
  const stale = applyLivePayload(
    baseConfig,
    {
      schemaVersion: 1,
      updatedAt: new Date(NOW - 3 * 60 * 60_000).toISOString(),
      staleAfterMinutes: 30,
      headline: "前端模块构建",
      recentUpdate: "工程链路优化",
      lead: { id: "cto", status: "working", activity: "节奏统筹" },
      members: [
        { id: "ux", status: "working", activity: "交互细节打磨中" },
        { id: "arch", status: "waiting", activity: "架构方案待确认" },
      ],
    },
    NOW,
  );
  assert.equal(stale.isStale, true);
  assert.equal(stale.isAllIdle, true);
  assert.equal(stale.barMode, "idle");
  assert.equal(stale.barCountText, "待命中");
  assert.equal(stale.barSubText, "上次同步 3 小时前");
  assert.equal(stale.syncMetaText, "待机快照 · 3 小时前");
  assert.equal(stale.lead.status, "idle");
  assert.ok(stale.members.every((m) => m.status === "idle"));
  assert.deepEqual(
    pickMiniTrioAvatars(stale.lead, stale.members),
    ["kino", "milo", "vega"],
  );

  // Invalid schemaVersion returns null (preserve SSR)
  assert.equal(
    applyLivePayload(baseConfig, { schemaVersion: 99, updatedAt: new Date(NOW).toISOString() }, NOW),
    null,
  );
});

test("P0 回归：白名单群内排除角色（Byte-UX / B-UX / CFO / COO / 非白名单显式角色）搭配 _queriedRole 必须严格丢弃且绝不回退", () => {
  const allowedChat = "MockSpace | Alpha";
  const items = [
    {
      uid: "p0-1",
      status: "in_progress",
      chat: { title: allowedChat },
      assignee: { kind: "bot", botName: "Byte-UX" },
      _queriedRole: "ux",
      lastActivityAt: NOW - 60_000,
    },
    {
      uid: "p0-2",
      status: "in_progress",
      chat: { title: allowedChat },
      assignee: { kind: "bot", name: "B-UX · 镜像" },
      _queriedRole: "ux",
      lastActivityAt: NOW - 60_000,
    },
    {
      uid: "p0-3",
      status: "needs_you",
      chat: { title: allowedChat },
      owner: { botName: "COO · 运营" },
      _queriedRole: "arch",
      lastActivityAt: NOW - 60_000,
    },
    {
      uid: "p0-4",
      status: "in_progress",
      chat: { title: allowedChat },
      botName: "RandomExternalBot",
      _queriedRole: "dev",
      lastActivityAt: NOW - 60_000,
    },
  ];
  const works = [
    {
      id: "p0-w1",
      state: "running",
      role: "CFO",
      _queriedRole: "ux",
      source: { title: allowedChat },
      startedAt: NOW - 60_000,
    },
    {
      id: "p0-w2",
      state: "running",
      botName: "Byte-Dev",
      _queriedRole: "dev",
      source: { title: allowedChat },
      startedAt: NOW - 60_000,
    },
    {
      id: "p0-w3",
      state: "running",
      role: "UnknownRole",
      _queriedRole: "qa",
      source: { title: allowedChat },
      startedAt: NOW - 60_000,
    },
  ];

  const { snapshot } = buildSanitizedSnapshot({
    items,
    works,
    allowedChats: allowedChat,
    now: NOW,
  });

  assert.equal(snapshot.activeCount, 0);
  assert.equal(snapshot.lead.status, "idle");
  assert.ok(snapshot.members.every((m) => m.status === "idle"));
  assert.equal(snapshot.headline, "待机快照");
});

test("P0 严格精确白名单回归：External-Dev 与 UnknownRole-UX 分别位于 assignee.botName / owner.name / work.role（带 _queriedRole: qa）共 6 例全部丢弃", () => {
  const allowedChat = "MockSpace | Alpha";
  const cases = [
    {
      label: "External-Dev in assignee.botName",
      items: [
        {
          uid: "ext-1",
          status: "in_progress",
          chat: { title: allowedChat },
          assignee: { kind: "bot", botName: "External-Dev" },
          _queriedRole: "qa",
          lastActivityAt: NOW - 30_000,
        },
      ],
      works: [],
    },
    {
      label: "External-Dev in owner.name",
      items: [
        {
          uid: "ext-2",
          status: "in_progress",
          chat: { title: allowedChat },
          owner: { name: "External-Dev" },
          _queriedRole: "qa",
          lastActivityAt: NOW - 30_000,
        },
      ],
      works: [],
    },
    {
      label: "External-Dev in work.role",
      items: [],
      works: [
        {
          id: "ext-3",
          state: "running",
          role: "External-Dev",
          _queriedRole: "qa",
          source: { title: allowedChat },
          startedAt: NOW - 30_000,
        },
      ],
    },
    {
      label: "UnknownRole-UX in assignee.botName",
      items: [
        {
          uid: "unk-1",
          status: "in_progress",
          chat: { title: allowedChat },
          assignee: { kind: "bot", botName: "UnknownRole-UX" },
          _queriedRole: "qa",
          lastActivityAt: NOW - 30_000,
        },
      ],
      works: [],
    },
    {
      label: "UnknownRole-UX in owner.name",
      items: [
        {
          uid: "unk-2",
          status: "needs_you",
          chat: { title: allowedChat },
          owner: { name: "UnknownRole-UX" },
          _queriedRole: "qa",
          lastActivityAt: NOW - 30_000,
        },
      ],
      works: [],
    },
    {
      label: "UnknownRole-UX in work.role",
      items: [],
      works: [
        {
          id: "unk-3",
          state: "running",
          role: "UnknownRole-UX",
          _queriedRole: "qa",
          source: { title: allowedChat },
          startedAt: NOW - 30_000,
        },
      ],
    },
  ];

  for (const c of cases) {
    const { snapshot } = buildSanitizedSnapshot({
      items: c.items,
      works: c.works,
      allowedChats: allowedChat,
      now: NOW,
    });
    assert.equal(snapshot.activeCount, 0, `${c.label}: activeCount must be 0`);
    assert.equal(snapshot.lead.status, "idle", `${c.label}: lead must be idle`);
    assert.ok(
      snapshot.members.every((m) => m.status === "idle"),
      `${c.label}: all members must be idle`,
    );
    assert.equal(
      snapshot.headline,
      "待机快照",
      `${c.label}: headline must remain 待机快照`,
    );
    assert.equal(
      snapshot.recentUpdate,
      "体验细节更新",
      `${c.label}: recentUpdate must remain unchanged`,
    );
  }
});

test("P1/P2 回归：响应 URL 跨源白名单拦截与原型链属性名（constructor / __proto__ / toString）安全防御", () => {
  // P1 response URL whitelist
  assert.equal(
    isAllowedLiveResponseUrl(
      "https://boxizen.github.io/data/ai-team-status.json",
      "https://boxizen.github.io",
    ),
    true,
  );
  assert.equal(
    isAllowedLiveResponseUrl(
      "https://gist.githubusercontent.com/boxizen/0123456789abcdef/raw/ai-team-status.json",
      "https://boxizen.github.io",
    ),
    true,
  );
  assert.equal(
    isAllowedLiveResponseUrl(
      "https://evil.example.com/status.json",
      "https://boxizen.github.io",
    ),
    false,
  );

  // P2 prototype-chain keys in status / avatar / id are safely rejected/ignored
  const baseConfig = {
    staleAfterMinutes: 30,
    recentUpdate: "交互与视觉体验打磨",
    lead: {
      id: "cto",
      nickname: "Kino",
      role: "总控统筹",
      avatar: "kino",
      status: "working",
      activity: "节奏统筹",
    },
    members: [
      { id: "ux", nickname: "Milo", role: "体验设计", avatar: "milo", status: "working", activity: "交互细节打磨中" },
      { id: "arch", nickname: "Vega", role: "系统架构", avatar: "vega", status: "waiting", activity: "架构方案待确认" },
      { id: "dev", nickname: "Koda", role: "工程实现", avatar: "koda", status: "idle", activity: "前端模块构建" },
      { id: "doc", nickname: "Sora", role: "内容写作", avatar: "sora", status: "idle", activity: "内容编排润色" },
      { id: "qa", nickname: "Vera", role: "独立验收", avatar: "vera", status: "idle", activity: "全站回归质检" },
    ],
  };

  const maliciousPayload = JSON.parse(
    JSON.stringify({
      schemaVersion: 1,
      updatedAt: new Date(NOW - 60_000).toISOString(),
      staleAfterMinutes: 30,
      lead: { id: "cto", status: "constructor", activity: "测试" },
      members: [
        { id: "ux", status: "__proto__", activity: "测试" },
        { id: "arch", status: "toString", activity: "测试" },
        { id: "__proto__", status: "working", activity: "注入" },
        { id: "constructor", status: "working", activity: "注入" },
      ],
    }),
  );

  const merged = applyLivePayload(baseConfig, maliciousPayload, NOW);
  assert.equal(merged.lead.status, "idle");
  assert.ok(merged.members.every((m) => m.status === "idle"));
  assert.equal(merged.isAllIdle, true);

  const trio = pickMiniTrioAvatars(
    { avatar: "constructor", status: "working" },
    [
      { avatar: "__proto__", status: "working" },
      { avatar: "toString", status: "working" },
    ],
  );
  assert.deepEqual(trio, ["kino", "milo", "vega"]);
});
