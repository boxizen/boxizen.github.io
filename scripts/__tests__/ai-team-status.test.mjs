import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  assertSanitizedJson,
  buildSanitizedSnapshot,
  collectRawFromOrca,
  computeSnapshotFingerprint,
  detectRoleId,
  extractRecentItems,
  pushSnapshotToGist,
  resolveBlockedTermsFromEnv,
  runStatusSync,
  sanitizePublicItemTitle,
  shouldPushGist,
  validateGistId,
} from "../lib/ai-team-status.mjs";
import {
  applyLivePayload,
  isAllowedLiveResponseUrl,
  isAllowedLiveStatusUrl,
  pickMiniTrioAvatars,
  sanitizeRecentItems,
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

  // Diff fingerprint + 20 min heartbeat skip logic (10 min safety margin vs 30 min stale threshold)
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

  // 2nd run 19 min later with identical state still skips push
  const r2 = await runStatusSync({
    allowedChats: "MockSpace | Alpha",
    gistId: validGistId,
    gistToken: secretToken,
    outPath,
    stateFile,
    now: NOW + 19 * 60_000,
    collectFn: collectSame,
    fetchFn: mockFetch,
  });
  assert.equal(r2.pushedGist, false);
  assert.equal(r2.pushReason, "unchanged_within_heartbeat");
  assert.equal(pushCalls, 1);
  assert.equal(r2.fingerprint, computeSnapshotFingerprint(r1.snapshot));

  // 3rd run 20 min later triggers heartbeat push (full 10 min safety margin before 30 min stale)
  const r3 = await runStatusSync({
    allowedChats: "MockSpace | Alpha",
    gistId: validGistId,
    gistToken: secretToken,
    outPath,
    stateFile,
    now: NOW + 20 * 60_000,
    collectFn: collectSame,
    fetchFn: mockFetch,
  });
  assert.equal(r3.pushedGist, true);
  assert.equal(r3.pushReason, "heartbeat");
  assert.equal(pushCalls, 2);

  // Direct shouldPushGist boundary checks: 19 min skip vs 20 min heartbeat
  assert.deepEqual(
    shouldPushGist({
      fingerprint: "same-fp",
      prevState: { fingerprint: "same-fp", pushedAt: NOW },
      now: NOW + 19 * 60_000,
    }),
    { shouldPush: false, reason: "unchanged_within_heartbeat" },
  );
  assert.deepEqual(
    shouldPushGist({
      fingerprint: "same-fp",
      prevState: { fingerprint: "same-fp", pushedAt: NOW },
      now: NOW + 20 * 60_000,
    }),
    { shouldPush: true, reason: "heartbeat" },
  );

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

  // Stale payload (> 30 min, e.g. 31 min) gracefully degrades all roles to idle standby
  const stale31 = applyLivePayload(
    baseConfig,
    {
      schemaVersion: 1,
      updatedAt: new Date(NOW - 31 * 60_000).toISOString(),
      staleAfterMinutes: 30,
      headline: "前端模块构建",
      recentUpdate: "工程链路优化",
      lead: { id: "cto", status: "working", activity: "节奏统筹" },
      members: [{ id: "ux", status: "working", activity: "交互细节打磨中" }],
    },
    NOW,
  );
  assert.equal(stale31.isStale, true);
  assert.equal(stale31.isAllIdle, true);
  assert.equal(stale31.barMode, "idle");
  assert.equal(stale31.barCountText, "待命中");
  assert.equal(stale31.barSubText, "上次同步 31 分钟前");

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
  // P1 response URL whitelist (custom domain liziro.com & Gist Raw URL)
  assert.equal(
    isAllowedLiveResponseUrl(
      "https://liziro.com/data/ai-team-status.json",
      "https://liziro.com",
    ),
    true,
  );
  assert.equal(
    isAllowedLiveResponseUrl(
      "https://gist.githubusercontent.com/boxizen/ee3328b178a8ef31c5a1989ca36e25ae/raw/ai-team-status.json",
      "https://liziro.com",
    ),
    true,
  );
  assert.equal(
    isAllowedLiveResponseUrl(
      "https://evil.example.com/status.json",
      "https://liziro.com",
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

test("v2.9.1 脱敏 recentItems 提取：剥离内部前缀/后缀、映射 MM.DD 与状态、关联精确白名单 roles 并限 3 条", () => {
  const allowedChat = "MockSpace | Alpha";
  const items = [
    {
      uid: "r-1",
      title: "个人主页 v2.9.1：AI 团队点阵联动说明（UX 设计）",
      status: "in_progress",
      chat: { title: allowedChat },
      owner: { name: "CTO · 工作总控" },
      assignee: { kind: "bot", name: "UX · 产品设计" },
      lastActivityAt: Date.parse("2026-12-28T19:05:00+08:00"),
    },
    {
      uid: "r-2",
      title: "个人项目：独立域名与海内外访问加速 - 技术方案",
      status: "needs_you",
      chat: { title: allowedChat },
      owner: { name: "CTO · 工作总控" },
      assignee: { kind: "bot", name: "Arch · 技术架构" },
      lastActivityAt: Date.parse("2026-12-27T23:30:00+08:00"),
    },
    {
      uid: "r-3",
      title: "v2.8：世界足迹与 12 国心愿地图",
      status: "done",
      chat: { title: allowedChat },
      owner: { name: "CTO · 工作总控" },
      assignee: { kind: "bot", name: "Dev · 编码实现" },
      roles: ["cto", "ux", "dev", "qa"],
      closedAt: Date.parse("2026-12-26T18:00:00+08:00"),
    },
    {
      uid: "r-4",
      title: "更早的一条事项（应被 3 条上限截断）",
      status: "waiting",
      chat: { title: allowedChat },
      owner: { name: "Doc · 文档写作" },
      lastActivityAt: Date.parse("2026-12-20T10:00:00+08:00"),
    },
  ];

  const { snapshot, jsonText } = buildSanitizedSnapshot({
    items,
    works: [],
    allowedChats: allowedChat,
    blockedTerms: "MockSecretCorp",
    now: NOW,
  });

  assert.equal(snapshot.recentItems.length, 3);
  assert.deepEqual(snapshot.recentItems[0], {
    date: "12.28",
    title: "AI 团队点阵联动说明",
    status: "working",
    statusLabel: "推进中",
    roles: ["cto", "ux"],
  });
  assert.deepEqual(snapshot.recentItems[1], {
    date: "12.27",
    title: "独立域名与海内外访问加速",
    status: "waiting",
    statusLabel: "待确认",
    roles: ["cto", "arch"],
  });
  assert.deepEqual(snapshot.recentItems[2], {
    date: "12.26",
    title: "世界足迹与 12 国心愿地图",
    status: "done",
    statusLabel: "已上线",
    roles: ["cto", "ux", "dev", "qa"],
  });
  assert.ok(!jsonText.includes("个人项目"));
  assert.ok(!jsonText.includes("UX 设计"));
  assert.ok(!jsonText.includes("更早的一条事项"));

  // waiting status maps to 等待中 & pure prefix title falls back safely
  const { snapshot: waitSnap } = buildSanitizedSnapshot({
    items: [
      {
        uid: "r-wait",
        title: "个人主页 v2.9",
        status: "waiting",
        chat: { title: allowedChat },
        owner: { name: "Doc · 文档写作" },
        lastActivityAt: Date.parse("2026-12-28T01:15:00+08:00"),
      },
    ],
    works: [],
    allowedChats: allowedChat,
    blockedTerms: "MockSecretCorp",
    now: NOW,
  });
  assert.equal(waitSnap.recentItems.length, 1);
  assert.equal(waitSnap.recentItems[0].status, "waiting");
  assert.equal(waitSnap.recentItems[0].statusLabel, "等待中");
  assert.equal(waitSnap.recentItems[0].title, "内容编排润色");
  assert.equal(waitSnap.recentItems[0].date, "12.28");

  // Fingerprint changes when recentItems changes
  const fp1 = computeSnapshotFingerprint(snapshot);
  const fp2 = computeSnapshotFingerprint({
    ...snapshot,
    recentItems: snapshot.recentItems.slice(0, 2),
  });
  assert.notEqual(fp1, fp2);
});

test("v2.9.1 P0 双层 Fail-Closed：未配置阻断词严格禁止动态事项提取，且结构化敏感模式（邮箱/密钥/B-Dev/路径/URL/手机号）整条丢弃", () => {
  const allowedChat = "MockSpace | Alpha";
  const blocked = "MockSecretCorp,MockRealCity";

  // 1. Empty / unconfigured privacy blocklist -> strictly fail-closed (null / [])
  for (const emptyBlocklist of [undefined, null, "", "   ", " , \n "]) {
    assert.equal(
      sanitizePublicItemTitle("AI 团队 7×7 点阵状态架构", emptyBlocklist, {
        allowedChats: [allowedChat],
      }),
      null,
      `Empty blocklist must return null for sanitizePublicItemTitle`,
    );
    assert.deepEqual(
      extractRecentItems({
        items: [
          {
            uid: "no-block-1",
            title: "私人敏感内容与普通标题",
            status: "in_progress",
            chat: { title: allowedChat },
            owner: { name: "CTO · 工作总控" },
            lastActivityAt: NOW - 10_000,
          },
        ],
        allowedChats: allowedChat,
        blockedTerms: emptyBlocklist,
        now: NOW,
      }),
      [],
      `Empty blocklist must emit empty recentItems`,
    );
    const { snapshot: emptySnap, recentItemsEnabled } = buildSanitizedSnapshot({
      items: [
        {
          uid: "no-block-2",
          title: "未配阻断词时的原始标题绝不能透传",
          status: "in_progress",
          chat: { title: allowedChat },
          owner: { name: "CTO · 工作总控" },
          lastActivityAt: NOW - 10_000,
        },
      ],
      works: [],
      allowedChats: allowedChat,
      blockedTerms: emptyBlocklist,
      now: NOW,
    });
    assert.equal(recentItemsEnabled, false);
    assert.deepEqual(emptySnap.recentItems, []);
  }

  // 2. Direct sanitizePublicItemTitle adversarial cases with non-empty blocklist
  for (const dirty of [
    "abc@a.com 页面优化",
    "联系 user.name+1@sub.example.org 处理",
    "sk-abcdefghijklmnop 页面优化",
    "pk_live_1234567890abcd 优化",
    "github_pat_11ABCDEF1234567890 同步",
    "xoxb-1234567890-abcdef 推送",
    "glpat-abcdef1234567890 配置",
    "高熵串 Ab12Cd34Ef56Gh78Ij90 处理",
    "十六进制哈希 0123456789abcdef0123456789abcdef 排查",
    "B-Dev 页面优化",
    "B-Dev页面优化",
    "优化B-UX样式",
    "Byte-UX 方案",
    "Byte-QA 协同设计",
    "CFO 财务同步",
    "CFO预算审批",
    "COO 行程",
    "COO排期同步",
    "财务管家季度总结",
    "生活总管日程整理",
    "镜像团队联动测试",
    "/Users/foo/a.md",
    "读取 ~/Desktop/secret.txt",
    "检查 /etc/hosts 配置",
    "https://a.com/x",
    "访问 www.internal-site.example.com/docs",
    "MockSecretCorp 内部迁移",
    "前往 mockrealcity 出差",
    "排查 /Users/someone/repo 故障",
    "工作 | 季度规划",
    "更新晋升材料",
    "拉取 git@github.com:org/private.git 仓库",
    "刷新 ghp_1234567890abcdef token",
    "回拨 13812345678 确认",
    "核对 11010119900101123X 资料",
    `来自 ${allowedChat} 的私密记录`,
  ]) {
    assert.equal(
      sanitizePublicItemTitle(dirty, blocked, { allowedChats: [allowedChat] }),
      null,
      `Should drop sensitive title: ${dirty}`,
    );
  }

  // 3. Overlong safe title truncated to <= 28 chars when blocklist is configured
  const longClean = sanitizePublicItemTitle(
    "个人主页 v2.9.1：这是一段非常长的公开功能标题用于验证超过二十八字安全截断逻辑",
    blocked,
  );
  assert.ok(longClean && Array.from(longClean).length <= 28);

  const items = [
    {
      uid: "bad-email",
      title: "abc@a.com 页面优化",
      status: "in_progress",
      chat: { title: allowedChat },
      owner: { name: "CTO · 工作总控" },
      lastActivityAt: NOW - 5_000,
    },
    {
      uid: "bad-sk",
      title: "sk-abcdefghijklmnop 页面优化",
      status: "in_progress",
      chat: { title: allowedChat },
      owner: { name: "CTO · 工作总控" },
      lastActivityAt: NOW - 6_000,
    },
    {
      uid: "bad-bdev",
      title: "B-Dev 页面优化",
      status: "in_progress",
      chat: { title: allowedChat },
      owner: { name: "CTO · 工作总控" },
      lastActivityAt: NOW - 7_000,
    },
    {
      uid: "bad-bdev-cjk",
      title: "B-Dev页面优化",
      status: "in_progress",
      chat: { title: allowedChat },
      owner: { name: "CTO · 工作总控" },
      lastActivityAt: NOW - 8_000,
    },
    {
      uid: "bad-blocked",
      title: "MockSecretCorp 数据看板优化",
      status: "in_progress",
      chat: { title: allowedChat },
      owner: { name: "CTO · 工作总控" },
      lastActivityAt: NOW - 10_000,
    },
    {
      uid: "bad-summary",
      title: "看起来很干净的标题",
      summary: "但详情里泄露了 https://secret.internal/doc",
      status: "in_progress",
      chat: { title: allowedChat },
      owner: { name: "CTO · 工作总控" },
      lastActivityAt: NOW - 20_000,
    },
    {
      uid: "bad-work-group",
      title: "干净标题但在工作群",
      status: "in_progress",
      chat: { title: "Work | Internal" },
      owner: { name: "CTO · 工作总控" },
      lastActivityAt: NOW - 30_000,
    },
    {
      uid: "bad-token",
      title: "同步 github token 密钥",
      status: "done",
      chat: { title: allowedChat },
      owner: { name: "Dev · 编码实现" },
      closedAt: NOW - 40_000,
    },
    {
      uid: "bad-role",
      title: "干净标题但含 Byte-QA 角色",
      status: "in_progress",
      chat: { title: allowedChat },
      owner: { name: "CTO · 工作总控" },
      roles: ["cto", "Byte-QA"],
      lastActivityAt: NOW - 50_000,
    },
    {
      uid: "good-1",
      title: "个人主页 v2.9.1：影像画册暗房细节微调",
      status: "done",
      chat: { title: allowedChat },
      owner: { name: "CTO · 工作总控" },
      assignee: { kind: "bot", name: "UX · 产品设计" },
      closedAt: NOW - 60_000,
    },
  ];

  const { snapshot, jsonText, recentItemsEnabled } = buildSanitizedSnapshot({
    items,
    works: [],
    allowedChats: allowedChat,
    blockedTerms: blocked,
    now: NOW,
  });

  assert.equal(recentItemsEnabled, true);
  assert.equal(snapshot.recentItems.length, 1);
  assert.equal(snapshot.recentItems[0].title, "影像画册暗房细节微调");
  assert.deepEqual(snapshot.recentItems[0].roles, ["cto", "ux"]);
  for (const leaked of [
    "abc@a.com",
    "sk-abcdefghijklmnop",
    "B-Dev",
    "MockSecretCorp",
    "看起来很干净的标题",
    "干净标题但在工作群",
    "token",
    "Byte-QA",
  ]) {
    assert.ok(!jsonText.includes(leaked), `Must not leak ${leaked}`);
  }
});

test("v2.9.1 前端 recentItems 解析：拦截非法 status、超长截断、原型链键（constructor/__proto__）并限 3 条", () => {
  const polluted = JSON.parse(
    JSON.stringify([
      {
        date: "12.28",
        title: "非法状态应被忽略",
        status: "constructor",
        roles: ["cto"],
      },
      {
        date: "__proto__",
        title: "非法日期应被忽略",
        status: "done",
        roles: ["cto"],
      },
      {
        date: "12.28",
        title: "constructor",
        status: "done",
        roles: ["cto"],
      },
      {
        date: "12.28",
        title: "这是一条非常非常非常非常非常非常非常非常非常非常超过三十二字的公开事项标题验证",
        status: "working",
        statusLabel: "推进中超长标签会被截断到八字内",
        roles: ["cto", "__proto__", "constructor", "Byte-QA", "ux", "cto"],
      },
      {
        date: "12.27",
        title: "第二条合法事项",
        status: "waiting",
        roles: ["arch"],
      },
      {
        date: "12.26",
        title: "第三条合法事项",
        status: "done",
        statusLabel: "已上线",
        roles: ["dev", "qa"],
      },
      {
        date: "12.25",
        title: "第四条应被截断丢弃",
        status: "done",
        roles: ["doc"],
      },
    ]),
  );

  const sanitized = sanitizeRecentItems(polluted, 3);
  assert.equal(sanitized.length, 3);
  assert.equal(Array.from(sanitized[0].title).length, 36);
  assert.equal(Array.from(sanitized[0].statusLabel).length, 8);
  assert.deepEqual(sanitized[0].roles, ["cto", "ux"]);
  assert.deepEqual(sanitized[1], {
    date: "12.27",
    title: "第二条合法事项",
    status: "waiting",
    statusLabel: "待确认",
    roles: ["arch"],
  });
  assert.deepEqual(sanitized[2], {
    date: "12.26",
    title: "第三条合法事项",
    status: "done",
    statusLabel: "已上线",
    roles: ["dev", "qa"],
  });

  // applyLivePayload merges valid recentItems & falls back to baseConfig when incoming has none valid
  const baseConfig = {
    staleAfterMinutes: 30,
    recentUpdate: "交互与视觉体验打磨",
    recentItems: [
      {
        date: "12.28",
        title: "配置快照兜底事项",
        status: "done",
        statusLabel: "已上线",
        roles: ["cto"],
      },
    ],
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
    ],
  };

  const mergedValid = applyLivePayload(
    baseConfig,
    {
      schemaVersion: 1,
      updatedAt: new Date(NOW - 2 * 60_000).toISOString(),
      recentItems: polluted,
      lead: { id: "cto", status: "working", activity: "节奏统筹" },
      members: [{ id: "ux", status: "working", activity: "交互细节打磨中" }],
    },
    NOW,
  );
  assert.equal(mergedValid.recentItems.length, 3);
  assert.equal(mergedValid.recentItems[1].title, "第二条合法事项");
  assert.equal(mergedValid.syncSourceText, "10 分钟定时同步 · 2 分钟前");

  const mergedFallback = applyLivePayload(
    baseConfig,
    {
      schemaVersion: 1,
      updatedAt: new Date(NOW - 2 * 60_000).toISOString(),
      recentItems: [{ date: "bad", title: "x", status: "__proto__" }],
      lead: { id: "cto", status: "working", activity: "节奏统筹" },
      members: [],
    },
    NOW,
  );
  assert.equal(mergedFallback.recentItems.length, 1);
  assert.equal(mergedFallback.recentItems[0].title, "配置快照兜底事项");
});

test("v2.9.3 PMO · 工作统筹精确映射为 cto（Kino）且严格拒绝 Byte-PMO / B-PMO / CFO / COO / External-PMO / 原型链键", () => {
  const allowedChat = "MockSpace | Alpha";

  // 1. Direct identity mapping for single/double-space PMO & legacy CTO
  for (const validLead of [
    "PMO  · 工作统筹",
    "PMO · 工作统筹",
    "bot:PMO · 工作统筹",
    "bot:PMO  · 工作统筹",
    "PMO",
    "bot:PMO",
    "CTO · 工作总控",
    "CTO  · 工作总控",
    "bot:CTO · 工作总控",
  ]) {
    assert.equal(
      detectRoleId(validLead),
      "cto",
      `Expected ${validLead} to map to cto`,
    );
  }

  // 2. Excluded / non-whitelist PMO-like and prototype-chain identities 100% rejected
  for (const rejected of [
    "Byte-PMO",
    "Byte-PMO · 工作统筹",
    "B-PMO",
    "B-PMO · 镜像",
    "CFO",
    "CFO · 财务管家",
    "COO",
    "COO · 生活总管",
    "External-PMO",
    "UnknownRole-UX",
    "constructor",
    "__proto__",
    "toString",
  ]) {
    assert.equal(
      detectRoleId(rejected),
      null,
      `Expected ${rejected} to be rejected`,
    );
  }

  // 3. Snapshot extraction with PMO double-space owner/assignee works and rejected roles with _queriedRole are dropped
  const { snapshot } = buildSanitizedSnapshot({
    items: [
      {
        uid: "pmo-ok",
        title: "个人主页 v2.9.3：实时状态链路升级（PMO 统筹）",
        status: "in_progress",
        chat: { title: allowedChat },
        owner: { name: "PMO  · 工作统筹" },
        assignee: { kind: "bot", name: "bot:PMO · 工作统筹" },
        lastActivityAt: NOW - 60_000,
      },
      {
        uid: "pmo-bad-1",
        title: "镜像任务绝不可采",
        status: "in_progress",
        chat: { title: allowedChat },
        assignee: { kind: "bot", name: "Byte-PMO" },
        _queriedRole: "cto",
        lastActivityAt: NOW - 30_000,
      },
      {
        uid: "pmo-bad-2",
        title: "B 镜像任务绝不可采",
        status: "in_progress",
        chat: { title: allowedChat },
        owner: { name: "B-PMO" },
        _queriedRole: "cto",
        lastActivityAt: NOW - 30_000,
      },
      {
        uid: "pmo-bad-3",
        title: "外部角色绝不可采",
        status: "in_progress",
        chat: { title: allowedChat },
        owner: { name: "External-PMO" },
        _queriedRole: "ux",
        lastActivityAt: NOW - 30_000,
      },
      {
        uid: "pmo-bad-4",
        title: "原型链键绝不可采",
        status: "in_progress",
        chat: { title: allowedChat },
        owner: { name: "constructor" },
        _queriedRole: "dev",
        lastActivityAt: NOW - 30_000,
      },
      {
        uid: "pmo-bad-5",
        title: "CFO 绝不可采",
        status: "in_progress",
        chat: { title: allowedChat },
        owner: { name: "CFO · 财务管家" },
        _queriedRole: "arch",
        lastActivityAt: NOW - 30_000,
      },
    ],
    works: [
      {
        id: "w-bad-proto",
        state: "running",
        role: "__proto__",
        _queriedRole: "qa",
        source: { title: allowedChat },
        startedAt: NOW - 30_000,
      },
    ],
    allowedChats: allowedChat,
    blockedTerms: "MockSecretCorp",
    now: NOW,
  });

  assert.equal(snapshot.lead.id, "cto");
  assert.equal(snapshot.lead.status, "working");
  assert.equal(snapshot.activeCount, 1);
  assert.ok(snapshot.members.every((m) => m.status === "idle"));
  assert.equal(snapshot.recentItems.length, 1);
  assert.equal(snapshot.recentItems[0].title, "实时状态链路升级");
  assert.deepEqual(snapshot.recentItems[0].roles, ["cto"]);

  // 4. collectRawFromOrca dynamically matches PMO  · 工作统筹 and NEVER queries Byte-*/B-*/CFO/COO
  const queriedBotIds = [];
  const fakeExec = (_cmd, args) => {
    if (args[0] === "bot" && args[1] === "list") {
      return JSON.stringify({
        ok: true,
        result: {
          bots: [
            { id: "id-pmo", name: "PMO  · 工作统筹" },
            { id: "id-ux", name: "UX · 产品设计" },
            { id: "id-arch", name: "Arch · 技术架构" },
            { id: "id-dev", name: "Dev · 编码实现" },
            { id: "id-doc", name: "Doc · 文档写作" },
            { id: "id-qa", name: "QA · 验收评审" },
            { id: "id-cfo", name: "CFO · 财务管家" },
            { id: "id-coo", name: "COO · 生活总管" },
            { id: "id-byte-pmo", name: "Byte-PMO · 工作统筹" },
            { id: "id-b-dev", name: "B-Dev · 编码实现" },
          ],
        },
      });
    }
    const botIdx = args.indexOf("--bot");
    if (botIdx >= 0) queriedBotIds.push(args[botIdx + 1]);
    return JSON.stringify({ ok: true, result: { items: [] } });
  };
  collectRawFromOrca({ execFileSyncFn: fakeExec });
  assert.deepEqual(
    [...new Set(queriedBotIds)].sort(),
    ["id-arch", "id-dev", "id-doc", "id-pmo", "id-qa", "id-ux"],
  );
});

test("v2.9.3 金融与个人资产隐私 Fail-Closed 拦截：含金额/持仓/余额/薪酬/账号整条丢弃，纯工具类标题可安全通过", () => {
  const allowedChat = "MockAssetsChat";
  const blocked = "MockSecretCorp,MockRealCity";

  // Financial / amount / asset privacy titles must ALL be dropped (null)
  const financialSensitiveTitles = [
    "定投 5000 元计划",
    "配置 30万元 稳健理财",
    "目标 1.5 亿复盘",
    "年度预算 50万 拆解",
    "转入 12.5万rmb",
    "海外账户入金 1000 USD",
    "订阅费 200$ 核对",
    "报销 500块",
    "新增 ¥8,888 储蓄",
    "买入 $1,200.50 指数",
    "汇款 €500 结算",
    "调整基金持仓比例",
    "更新每月净值明细",
    "核对主卡账户余额",
    "12月工资条核对",
    "年度薪酬与绩效复盘",
    "年终奖分配方案",
    "房贷提前还款测算",
    "家庭负债清点",
    "绑定新银行卡",
    "更新身份证扫描件",
    "导出券商账号交易流水",
  ];

  for (const dirty of financialSensitiveTitles) {
    assert.equal(
      sanitizePublicItemTitle(dirty, blocked, { allowedChats: [allowedChat] }),
      null,
      `Financial sensitive title must be dropped: ${dirty}`,
    );
  }

  // Clean public tool / engineering titles pass safely under non-empty blocklist
  assert.equal(
    sanitizePublicItemTitle("个人财务看板", blocked, {
      allowedChats: [allowedChat],
    }),
    "个人财务看板",
  );
  assert.equal(
    sanitizePublicItemTitle("世界足迹与 12 国心愿地图", blocked, {
      allowedChats: [allowedChat],
    }),
    "世界足迹与 12 国心愿地图",
  );

  // Full snapshot check: 0 sensitive items enter recentItems, clean tool title passes
  const items = [
    ...financialSensitiveTitles.map((title, idx) => ({
      uid: `fin-${idx}`,
      title,
      status: "in_progress",
      chat: { title: allowedChat },
      owner: { name: "PMO  · 工作统筹" },
      lastActivityAt: NOW - (idx + 1) * 1000,
    })),
    {
      uid: "fin-clean-tool",
      title: "个人财务看板",
      status: "in_progress",
      chat: { title: allowedChat },
      owner: { name: "PMO  · 工作统筹" },
      assignee: { kind: "bot", name: "Dev · 编码实现" },
      lastActivityAt: NOW - 60_000,
    },
  ];

  const { snapshot, jsonText } = buildSanitizedSnapshot({
    items,
    works: [],
    allowedChats: allowedChat,
    blockedTerms: blocked,
    now: NOW,
  });

  assert.equal(snapshot.recentItems.length, 1);
  assert.equal(snapshot.recentItems[0].title, "个人财务看板");
  assert.deepEqual(snapshot.recentItems[0].roles, ["cto", "dev"]);
  for (const leaked of [
    "5000",
    "30万",
    "持仓",
    "净值明细",
    "账户余额",
    "工资",
    "薪酬",
    "年终奖",
    "房贷",
    "负债",
    "银行卡",
    "身份证",
    "券商账号",
  ]) {
    assert.ok(!jsonText.includes(leaked), `Must not leak ${leaked}`);
  }
});

test("v2.9.3 OBSIDIAN_BLOCKED_TERMS 自动复用生效，未配置时严格 Fail-Closed，且 launchd 模板合规", () => {
  // 1. OBSIDIAN_BLOCKED_TERMS in localEnv works without needing PRIVACY_BLOCKLIST
  const resolvedLocal = resolveBlockedTermsFromEnv(
    {},
    { OBSIDIAN_BLOCKED_TERMS: "MockSecretCorp, MockRealCity" },
  );
  assert.deepEqual(resolvedLocal, ["MockSecretCorp", "MockRealCity"]);

  // Empty process.env does not shadow localEnv; both sources merge cleanly
  const resolvedMerged = resolveBlockedTermsFromEnv(
    { OBSIDIAN_BLOCKED_TERMS: "   ", PRIVACY_BLOCKLIST: "ExtraTerm" },
    { OBSIDIAN_BLOCKED_TERMS: "MockSecretCorp" },
  );
  assert.deepEqual(resolvedMerged, ["MockSecretCorp", "ExtraTerm"]);

  // Neither configured -> empty -> strictly fail-closed
  const resolvedEmpty = resolveBlockedTermsFromEnv({}, {});
  assert.deepEqual(resolvedEmpty, []);

  const { snapshot: failClosedSnap, recentItemsEnabled } = buildSanitizedSnapshot(
    {
      items: [
        {
          uid: "fc-1",
          title: "个人财务看板",
          status: "in_progress",
          chat: { title: "MockAssetsChat" },
          owner: { name: "PMO  · 工作统筹" },
          lastActivityAt: NOW - 10_000,
        },
      ],
      works: [],
      allowedChats: "MockAssetsChat",
      blockedTerms: resolvedEmpty,
      now: NOW,
    },
  );
  assert.equal(recentItemsEnabled, false);
  assert.deepEqual(failClosedSnap.recentItems, []);

  // 2. Verify launchd plist template & setup doc compliance (StartInterval 600, PATH, Logs, zero real home path)
  const plistPath = path.resolve(
    path.dirname(new URL(import.meta.url).pathname),
    "../launchd/com.boxi.ai-team-sync.plist.example",
  );
  const plistText = fs.readFileSync(plistPath, "utf8");
  assert.match(plistText, /<key>StartInterval<\/key>\s*<integer>600<\/integer>/);
  assert.ok(plistText.includes("/opt/homebrew/bin"));
  assert.ok(plistText.includes("/Applications/Orca.app/Contents/Resources/bin"));
  assert.ok(plistText.includes("Library/Logs/ai-team-sync.log"));
  assert.ok(plistText.includes("Library/Logs/ai-team-sync.err.log"));
  assert.ok(!/\/Users\//i.test(plistText));
});

test("v2.9.3 智能截断：覆盖 3 个真实样例、不劈裂英文词、不留未闭合书名号/括号与悬挂连接符", () => {
  const blocked = "MockSecretCorp";

  // 1. Real sample 1: strip "开启个人主页 " prefix -> full 23-char Gist title intact
  assert.equal(
    sanitizePublicItemTitle(
      "开启个人主页 AI 团队 10 分钟本机 Gist 实时同步",
      blocked,
    ),
    "AI 团队 10 分钟本机 Gist 实时同步",
  );

  // 2. Real sample 2: full 25-char title with closed 《...》 intact under 28-char cap
  assert.equal(
    sanitizePublicItemTitle(
      "AI 叙事短片《儿子三岁那年，我反复做的一个噩梦》",
      blocked,
    ),
    "AI 叙事短片《儿子三岁那年，我反复做的一个噩梦》",
  );

  // 3. Real sample 3: clean cut at top-level clause separator "、" inside [10..28]
  assert.equal(
    sanitizePublicItemTitle(
      "个人主页 v2.9.2：01 工作履历与 AI 团队平行重构、04 消除足迹空白与补充 OnePoint/小游戏/AI 视频",
      blocked,
    ),
    "01 工作履历与 AI 团队平行重构",
  );

  // 4. Never split contiguous ASCII word/number tokens & strip trailing dangling connectors
  const noHalfAscii = sanitizePublicItemTitle(
    "实时同步静态站点状态到云端镜像服务并接入 GitHubGist 自动化流水线",
    blocked,
  );
  assert.equal(noHalfAscii, "实时同步静态站点状态到云端镜像服务并接入");
  assert.ok(!noHalfAscii.endsWith("GitHubG"));

  // 5. Hard cap <= 28 chars: closing bracket past index 27 must NOT push output to 29 chars
  const twentyNineWithBookMark = "这是一段用于测试精准卡位保留闭合书名号的《完整片名八个字》";
  assert.equal(Array.from(twentyNineWithBookMark).length, 29);
  const cappedBookMark = sanitizePublicItemTitle(twentyNineWithBookMark, blocked);
  assert.equal(cappedBookMark, "这是一段用于测试精准卡位保留闭合书名号的");
  assert.ok(Array.from(cappedBookMark).length <= 28);
  assert.ok(!/[《（(「【]/.test(cappedBookMark));

  // QA regression: 25 x "测" + "（测试）" (29 chars) must stay <= 28 and have zero unclosed brackets
  const qa25PlusParen = `${"测".repeat(25)}（测试）`;
  assert.equal(Array.from(qa25PlusParen).length, 29);
  const qaCapped = sanitizePublicItemTitle(qa25PlusParen, blocked);
  assert.equal(qaCapped, "测".repeat(25));
  assert.ok(Array.from(qaCapped).length <= 28);
  assert.ok(!/[《（(「【]/.test(qaCapped));

  // Preserving closing bracket is allowed only when total length stays strictly <= 28
  const exactTwentyEightBookMark = "这是一段用于测试卡位保留闭合书名号的《完整片名八个字》";
  assert.equal(Array.from(exactTwentyEightBookMark).length, 27);
  assert.equal(
    sanitizePublicItemTitle(exactTwentyEightBookMark, blocked),
    exactTwentyEightBookMark,
  );

  // 6. Unclosed bracket/book-title mark in both long AND short (<= 28) titles must be cleaned
  assert.equal(
    sanitizePublicItemTitle(
      "站点交互升级与《一段非常非常非常非常非常非常长的未闭合书名号标题》",
      blocked,
    ),
    "站点交互升级",
  );
  assert.equal(
    sanitizePublicItemTitle(
      "视觉排版重构与（包含大量超长补充说明文字导致无法在上限内闭合的括号内容）",
      blocked,
    ),
    "视觉排版重构",
  );
  assert.equal(
    sanitizePublicItemTitle("AI 叙事短片《未闭合短标题", blocked),
    "AI 叙事短片",
  );
  assert.equal(
    sanitizePublicItemTitle("站点交互升级与（未闭合说明", blocked),
    "站点交互升级",
  );

  // 7. Frontend sanitizeRecentItems allows >= 36-char titles without truncation
  const title36 = "这是一段长度恰好三十六字符的公开事项标题用于验证前端放行上限边界零截断版";
  assert.equal(Array.from(title36).length, 36);
  const feItems = sanitizeRecentItems(
    [{ date: "12.29", title: title36, status: "working", roles: ["cto"] }],
    3,
  );
  assert.equal(feItems.length, 1);
  assert.equal(feItems[0].title, title36);
});
