// 2026-11-27 日历统一映射裁定 · E + M + S 真实适配层隔离集成验证（§15）
// 启动真实隔离 Mariposa + Superposition + Estomago 三进程（全部临时目录+独立端口+测试凭据），
// 验证跨仓真实 HTTP 链：来源元数据透传、月/日聚合、退出来源 400、完整桶直读、Plan DDL/终态、
// 匿名隐藏星占位与只读防误计数、特殊日期按月查询与深链、独立日记按作者读取。
import { test, before, after } from 'node:test';
import { verifyNativeDiaryBatch, verifyNativeModelList } from '../helpers/diary-native-provider.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { assembleTestTools, makeDb, makeFixtureToolsResident, tempRoot, writeApprovedIdentity, readyRuntimePatch } from '../helpers.ts';
import { DatabaseSync } from 'node:sqlite';
import { Readable } from 'node:stream';
import { RotationReviewService } from '../../apps/host/src/context/rotation-review.ts';
import { HoldCheckpointService } from '../../apps/host/src/memory/hold-checkpoint.ts';
import { WindowTrajectoryService } from '../../apps/host/src/runtime/window-trajectory.ts';
import { freezeWindowTools } from '../../apps/host/src/runtime/tool-discovery.ts';
import { auditAndBackfillOriginTriggers } from '../../scripts/backfill-origin-trigger.ts';
import { Host } from '../../apps/host/src/app-context.ts';
import { buildConfig } from '../../apps/host/src/config/schema.ts';
import { MariposaClient } from '../../apps/host/src/integrations/mariposa/client.ts';
import { WishstarClient } from '../../apps/host/src/integrations/wishstar/client.ts';
import { WindowBootstrapMachine } from '../../apps/host/src/runtime/window-bootstrap.ts';
import { OpenRouterRunner } from '../../apps/host/src/runtime/runner-openrouter.ts';
import { HeartbeatCards, type HeartbeatSource } from '../../apps/host/src/modules/heartbeat/service.ts';
import { windowCoverage, windowDiaryIds } from '../../apps/host/src/memory-surfacing/window-coverage.ts';

import { HeartbeatRuntime, heartbeatBusinessDate } from '../../apps/host/src/modules/heartbeat/runtime.ts';
import { PartnerActivity } from '../../apps/host/src/modules/partner-activity/service.ts';
import { activitySources } from '../../apps/host/src/modules/partner-activity/sources.ts';
import { MessageService } from '../../apps/host/src/messages/service.ts';
import { EventService } from '../../apps/host/src/events/service.ts';

const MARIPOSA_DIR = path.resolve(import.meta.dirname, '../../../mariposa');
const SUPERPOSITION_DIR = path.resolve(import.meta.dirname, '../../../superposition');
const MARIPOSA_PY = path.join(MARIPOSA_DIR, '.venv/bin/python');
const SUPERPOSITION_PY = path.join(SUPERPOSITION_DIR, '.venv/bin/python');
const CAN_RUN_CROSS_REPO = fs.existsSync(MARIPOSA_PY) && fs.existsSync(SUPERPOSITION_PY);

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') { srv.close(); reject(new Error('no port')); return; }
      const p = addr.port;
      srv.close(() => resolve(p));
    });
    srv.on('error', reject);
  });
}

async function waitHealth(url: string, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

const M_TOKEN = 'mariposa_cross_test_token_1234567890abcdef';
const S_QS_TOKEN = 'superposition_qs_test_token_1234567890abcd';
const S_JM_TOKEN = 'superposition_jm_test_token_1234567890abcd';
const S_RO_TOKEN = 'superposition_ro_test_token_1234567890abcd';

let mProc: ChildProcess | null = null;
let sProc: ChildProcess | null = null;
let host: Host | undefined;
let eRoot = '';
let mRoot = '';
let sRoot = '';
let mBase = '';
let sBase = '';
let eBase = '';
let cookie = '';

before(async () => {
  if (!CAN_RUN_CROSS_REPO) return;
  eRoot = tempRoot('est-cross-e-');
  mRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'est-cross-m-'));
  sRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'est-cross-s-'));
  const [mPort, sPort] = await Promise.all([freePort(), freePort()]);
  mBase = `http://127.0.0.1:${mPort}`;
  sBase = `http://127.0.0.1:${sPort}`;

  // 1. Seed isolated Mariposa formal DB with estomago_builtin token using latest allowlist
  const seedScript = `
import json, hashlib, sys
sys.path.insert(0, ${JSON.stringify(path.join(MARIPOSA_DIR, 'backend'))})
sys.path.insert(0, ${JSON.stringify(path.join(MARIPOSA_DIR, 'scripts'))})
from mariposa import schema, db, identity
from update_estomago_builtin_allowlist import ALLOWLIST
schema.migrate()
schema.migrate_runtime()
identity.service.seed({'qiaosheng': 'qs_web_unused_token_12345678901234567890', 'jiaming': 'jm_unused_token_1234567890123456789012'})
h = hashlib.sha256(${JSON.stringify(M_TOKEN)}.encode()).hexdigest()
with db.formal() as conn:
    conn.execute("BEGIN IMMEDIATE")
    conn.execute("INSERT INTO client_bindings(binding_id, token_hash, principal_id, entry_source, capabilities_allowlist, created_at) VALUES('bdg_cross', ?, 'jiaming', 'estomago_builtin', ?, datetime('now'))", (h, json.dumps(ALLOWLIST)))
    conn.execute("COMMIT")
`;
  await new Promise<void>((resolve, reject) => {
    const p = spawn(MARIPOSA_PY, ['-c', seedScript], {
      cwd: MARIPOSA_DIR,
      env: { ...process.env, MARIPOSA_ROOT: mRoot, MARIPOSA_ALLOW_CREATE: '1', MARIPOSA_SEMANTIC_PROVIDER: 'disabled' },
      stdio: 'pipe',
    });
    let err = '';
    p.stderr.on('data', (d) => { err += String(d); });
    p.on('exit', (code) => code === 0 ? resolve() : reject(new Error(`M seed failed (${code}): ${err}`)));
  });

  // 2. Start isolated Mariposa uvicorn
  mProc = spawn(MARIPOSA_PY, ['-m', 'uvicorn', 'mariposa.app:app', '--host', '127.0.0.1', '--port', String(mPort), '--log-level', 'error'], {
    cwd: MARIPOSA_DIR,
    env: {
      ...process.env,
      PYTHONPATH: path.join(MARIPOSA_DIR, 'backend'),
      MARIPOSA_ROOT: mRoot,
      MARIPOSA_ALLOW_CREATE: '1',
      MARIPOSA_SEMANTIC_PROVIDER: 'disabled',
      // This bounded file exercises both providers and independent native diary fixtures
      // back-to-back against one local service/principal.
      MARIPOSA_GATE_RATE_WRITE_PER_MIN: '240',
      MARIPOSA_GATE_RATE_READ_PER_MIN: '600',
    },
    stdio: 'ignore',
  });

  // 3. Start isolated Superposition uvicorn
  const sDbPath = path.join(sRoot, 'superposition.db');
  sProc = spawn(SUPERPOSITION_PY, ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', String(sPort), '--log-level', 'error'], {
    cwd: SUPERPOSITION_DIR,
    env: {
      ...process.env,
      SUPERPOSITION_DB_PATH: sDbPath,
      SUPERPOSITION_TEST_INSTANCE: '1',
      SUPERPOSITION_TOKEN_QIAOSHENG: S_QS_TOKEN,
      SUPERPOSITION_TOKEN_JIAMING: S_JM_TOKEN,
      SUPERPOSITION_TOKEN_SERVICE_READONLY: S_RO_TOKEN,
    },
    stdio: 'ignore',
  });

  await Promise.all([waitHealth(`${mBase}/health`), waitHealth(`${sBase}/api/health`)]);

  // 4. Start isolated Estomago Host wired to real M & S
  process.env.ESTOMAGO_HOME = eRoot;
  process.env.ESTOMAGO_TEST_MODE = '1';
  process.env.CROSS_M_TOKEN = M_TOKEN;
  process.env.CROSS_S_QS_TOKEN = S_QS_TOKEN;
  process.env.CROSS_S_JM_TOKEN = S_JM_TOKEN;
  process.env.CROSS_S_RO_TOKEN = S_RO_TOKEN;
  writeApprovedIdentity(eRoot);

  const config = buildConfig({
    deployment: { port: 0 },
    ...readyRuntimePatch(),
    runtime: { ...readyRuntimePatch().runtime, provider: 'mock' },
    integrations: {
      mariposa: { base_url: mBase, credential_ref: 'CROSS_M_TOKEN', archive_credential_ref: null, contract_version: null },
      superposition: { base_url: sBase, credential_ref: null, archive_credential_ref: null, contract_version: null },
      siren: { base_url: null, credential_ref: null, archive_credential_ref: null, contract_version: null },
      zashidele: { base_url: null, credential_ref: null, archive_credential_ref: null, contract_version: null },
    },
    wishstar: {
      enabled: true,
      base_url: sBase,
      web_url: sBase,
      readonly_token_env: 'CROSS_S_RO_TOKEN',
      jiaming_token_env: 'CROSS_S_JM_TOKEN',
      qiaosheng_token_env: 'CROSS_S_QS_TOKEN',
      upcoming_days: 3,
    },
  });
  host = await Host.create({ stateRoot: eRoot, config, logDir: null, bind: '127.0.0.1', port: 0 });
  await host.start();
  eBase = `http://127.0.0.1:${host.port}`;
  const authToken = fs.readFileSync(path.join(eRoot, 'config/auth.token'), 'utf8').trim();
  const loginRes = await fetch(`${eBase}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: eBase },
    body: JSON.stringify({ token: authToken }),
  });
  assert.equal(loginRes.status, 200);
  cookie = loginRes.headers.get('set-cookie')!.split(';')[0]!;
});

after(async () => {
  await host?.stop();
  for (const proc of [mProc, sProc]) {
    if (proc && !proc.killed) {
      proc.kill('SIGTERM');
      await new Promise((r) => setTimeout(r, 250));
      if (!proc.killed) proc.kill('SIGKILL');
    }
  }
  for (const dir of [eRoot, mRoot, sRoot]) {
    if (dir && fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('较早的星回应提醒从正本原动作经旧窗口工具合同精确读取', {skip:!CAN_RUN_CROSS_REPO}, async t=>{
  const {db,root}=makeDb();t.after(()=>{db.close();fs.rmSync(root,{recursive:true,force:true});});
  const owner=async(path:string,body:object,key:string)=>{
    const out=await fetch(sBase+path,{method:'POST',headers:{Authorization:'Bearer '+S_QS_TOKEN,'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify(body)});
    assert.ok(out.ok,await out.clone().text());return out.json() as Promise<any>;
  };
  const star=await owner('/api/stars',{content:'合成提醒定位',visibility:'visible'},'exact-star');
  const ids:string[]=[];
  for(let i=0;i<13;i++) ids.push((await owner('/api/stars/'+star.id+'/responses',{type:'text',text:'合成独立回复 '+i},'exact-star-reply-'+i)).id);
  const ws=new WishstarClient({enabled:true,base_url:sBase,web_url:sBase,readonly_token_env:'CROSS_S_RO_TOKEN',jiaming_token_env:'CROSS_S_JM_TOKEN',qiaosheng_token_env:'CROSS_S_QS_TOKEN',upcoming_days:3});
  db.prepare("UPDATE partner_activity_start SET started_at='2000-01-01'").run();
  t.mock.timers.enable({apis:['Date'],now:Date.now()+301000});
  const feed=new PartnerActivity(db,activitySources(db,{stars:ws}));
  const rows=(await feed.read('jiaming')).rows.filter(r=>r.open?.arguments.star_id===star.id && typeof r.open.arguments.response_id==='string');
  assert.equal(rows.length,13);assert.equal(new Set(rows.map(r=>r.href)).size,13);
  const old=rows.find(r=>r.open?.arguments.response_id===ids[0])!;
  const opened=await feed.open('jiaming',old.receipt);
  assert.deepEqual(opened?.open?.arguments,{what:'shared',star_id:star.id,response_id:ids[0]});
  const {tools,registry}=assembleTestTools({db,wishstar:ws});
  const roomId='star-exact-room',windowId='star-exact-old-window';
  db.prepare("INSERT INTO conversations(id,created_at) VALUES(?,datetime('now'))").run(roomId);
  db.prepare("INSERT INTO windows(id,conversation_id,status,created_at,updated_at) VALUES(?,?,'ACTIVE','now','now')").run(windowId,roomId);
  const historic=registry.currentCatalog().map(spec=>{
    if(spec.function.name!=='wishstar_read') return spec;
    const {response_id:_,...properties}=spec.function.parameters.properties as Record<string,unknown>;
    const {dependencies:__,...params}=spec.function.parameters;
    return {...spec,function:{...spec.function,description:'读取共享星。',parameters:{...params,properties}}};
  });
  freezeWindowTools(db,windowId,historic,'deferred');
  const ctx={roomId,windowId,turnId:null,requestId:'exact-star-request',toolCallId:'exact-star-tool',activeReviewId:null,purpose:'chat' as const,seenSequence:0,seenMessages:[]};
  const def=await tools.execute('tool_define',{name:'wishstar_read'},ctx);
  assert.ok(def.ok&&JSON.stringify(def.output).includes('response_id'));
  const read=await tools.execute('tool_invoke',{name:'wishstar_read',arguments:opened!.open!.arguments},ctx);
  assert.ok(read.ok,JSON.stringify(read.output));
  assert.deepEqual({id:read.output.response.id,text:read.output.response.text},{id:ids[0],text:'合成独立回复 0'});
  assert.equal(read.output.responses,undefined);
});

test('E+M+S 真实适配层全链路：日历聚合、来源过滤、完整桶/计划操作、隐藏星匿名占位与独立日记', { skip: !CAN_RUN_CROSS_REPO }, async () => {
  const mChat = new MariposaClient({ baseUrl: mBase, credentialEnv: 'CROSS_M_TOKEN' }).withOriginTrigger('chat');
  const mHb = new MariposaClient({ baseUrl: mBase, credentialEnv: 'CROSS_M_TOKEN' }).withOriginTrigger('heartbeat');
  const ws = new WishstarClient({
    enabled: true, base_url: sBase, web_url: sBase,
    readonly_token_env: 'CROSS_S_RO_TOKEN', jiaming_token_env: 'CROSS_S_JM_TOKEN', qiaosheng_token_env: 'CROSS_S_QS_TOKEN', upcoming_days: 3,
  });

  // 1. M 写入：普通记忆、日记、含 plan_due_at 的计划桶、心跳记忆
  const memNormal = await mChat.memoryHold({
    operationId: 'cross-op-mem-1',
    holdPayload: {
      original_title: '秋日看银杏', text: '11月20日去看银杏', categories: ['daily'],
      creation_mode: 'retrospective', memory_date: '2026-11-20',
      occurred_start: '2026-11-19', occurred_end: '2026-11-21',
    },
  });
  assert.equal(memNormal.ok, true);
  const normalMemId = memNormal.receipt!.memory_id;

  const memDiary = await mChat.diaryWrite('create', {
    original_title: 'char的一篇日记', text: '今天的日记正文',
  }, 'cross-op-diary-1');
  assert.ok(memDiary.ok);

  const memPlan = await mChat.memoryHold({
    operationId: 'cross-op-plan-1',
    holdPayload: {
      original_title: '月底去海边', text: '28号去海边看日落', categories: ['plan'],
      creation_mode: 'contemporaneous', memory_date: '2026-11-20', plan_due_at: '2026-11-28',
    },
  });
  assert.equal(memPlan.ok, true);
  const planId = memPlan.receipt!.plan_ids![0]!;

  const memHb = await mHb.memoryHold({
    operationId: 'cross-op-hb-1',
    holdPayload: {
      original_title: '心跳记忆应排除', text: '心跳轮记录', categories: ['daily'],
      creation_mode: 'retrospective', memory_date: '2026-11-20',
    },
  });
  assert.equal(memHb.ok, true);

  // 2. S 写入：char在 chat 写隐藏星 + 心跳写隐藏星 + 宿主用户写私人星 + 新增 custom 特殊日期
  const todaySh = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date());
  const todayMonth = todaySh.slice(0, 7);
  const sChatHid = await ws.forward('POST', '/api/stars', { content: '绝密星星正文', visibility: 'hidden' }, 'cross-star-1', undefined, 'chat');
  assert.equal(sChatHid.status, 200);
  const hiddenStarId = String(sChatHid.body.id);

  const sHbHid = await ws.forward('POST', '/api/stars', { content: '心跳隐藏星排除', visibility: 'hidden' }, 'cross-star-2', undefined, 'heartbeat');
  assert.equal(sHbHid.status, 200);

  const sQsMine = await fetch(`${sBase}/api/stars`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${S_QS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ content: '宿主用户自己的星', visibility: 'hidden' }),
  });
  assert.equal(sQsMine.status, 200);
  const mineStarId = String((await sQsMine.json() as { id: string }).id);

  const sSpec = await fetch(`${sBase}/api/special-dates`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${S_QS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '联合验收日', month: 11, day: 20, year: 2026, type: 'custom' }),
  });
  assert.equal(sSpec.status, 200);
  const sSpec2 = await fetch(`${sBase}/api/special-dates`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${S_QS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '联合验收日之二', month: 11, day: 20, year: 2026, type: 'custom' }),
  });
  assert.equal(sSpec2.status, 200);

  // 3. E 月概要 + 日列表验证
  const getJson = async (p: string, expected = 200) => {
    const r = await fetch(`${eBase}${p}`, { headers: { Cookie: cookie } });
    assert.equal(r.status, expected, `${p} expected ${expected} got ${r.status}`);
    return r.json() as Promise<Record<string, unknown>>;
  };

  const monthNov = await getJson('/api/v1/calendar/month?month=2026-11');
  const writtenDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' })
    .format(new Date(memNormal.receipt!.commit_observed_at));
  assert.deepEqual(monthNov.jiaming_events, [{date:'2026-11-20',confirmed:1,unverified:0}]);
  const sceneModule = new URL('../../apps/web/src/home/grove/calendar-entries.js', import.meta.url);
  const {readEstomagoMonth} = await import(sceneModule.href);
  const eventScene = await readEstomagoMonth('2026-11',getJson);
  assert.equal(eventScene.counts.get('2026-11-20'),1);
  assert.deepEqual(eventScene.spans, [{memory_id:normalMemId,anchor:'2026-11-20',
    start:'2026-11-19',end:'2026-11-21',origin_group:'normal'}]);
  const writingScene = await readEstomagoMonth(writtenDay.slice(0,7),getJson);
  assert.ok(writingScene.writtenDays.has(writtenDay), 'diary/star decoration still uses the writing day');
  assert.deepEqual(monthNov.order, ['special_dates', 'memory', 'diary', 'plans', 'stars']);
  const statusMap = monthNov.source_status as Record<string, string>;
  assert.equal(statusMap.special_dates, 'ready');
  assert.equal(statusMap.memory, 'ready');
  assert.equal(statusMap.diary, 'ready');
  assert.equal(statusMap.plans, 'ready');
  assert.equal(statusMap.stars, 'ready');

  const daysNov = monthNov.days as Array<{ date: string; counts: Record<string, number>; unbound_memories?: number }>;
  const d20 = daysNov.find((d) => d.date === '2026-11-20')!;
  assert.equal(d20.counts.memory, 1, '仅普通记忆，排除日记/计划桶/心跳');
  assert.equal(d20.counts.special_dates, 2);
  // P1-7：特殊日期支持 limit=1 分页与 origin_group=unverified 返回空集
  const spPage1 = await getJson('/api/v1/calendar/day/items?date=2026-11-20&source=special_dates&limit=1');
  assert.equal((spPage1.items as unknown[]).length, 1);
  assert.equal(spPage1.has_more, true);
  assert.ok(typeof spPage1.next_cursor === 'string' && spPage1.next_cursor.length > 0);
  const spPage2 = await getJson(`/api/v1/calendar/day/items?date=2026-11-20&source=special_dates&limit=1&cursor=${encodeURIComponent(String(spPage1.next_cursor))}`);
  assert.equal((spPage2.items as unknown[]).length, 1);
  assert.equal(spPage2.has_more, false);
  const spUnv = await getJson('/api/v1/calendar/day/items?date=2026-11-20&source=special_dates&origin_group=unverified');
  assert.deepEqual(spUnv.items, []);
  const d28 = daysNov.find((d) => d.date === '2026-11-28')!;
  assert.equal(d28.counts.plans, 1);

  // 退出来源 chat/reminders 必须明确返回 400 SOURCE_NOT_IN_CALENDAR
  const retiredChat = await getJson('/api/v1/calendar/day/items?date=2026-11-20&source=chat', 400);
  assert.equal((retiredChat.error as { code: string }).code, 'SOURCE_NOT_IN_CALENDAR');

  // 4. E 完整记忆桶直读
  const bucket = await getJson(`/api/v1/calendar/memory/${encodeURIComponent(normalMemId)}`);
  assert.equal(bucket.memory_id, normalMemId);
  assert.equal((bucket.sections as { memory: { text: string } }).memory.text, '11月20日去看银杏');

  // 5. P1-5：显式传 due_at: null 必须返回 400 DUE_AT_REQUIRED 且不推高计划版本
  const nullDueRes = await fetch(`${eBase}/api/v1/calendar/plans/${encodeURIComponent(planId)}/update`, {
    method: 'POST',
    headers: { Cookie: cookie, Origin: eBase, 'Content-Type': 'application/json' },
    body: JSON.stringify({ expected_version: 1, due_at: null }),
  });
  assert.equal(nullDueRes.status, 400);
  const nullDueBody = await nullDueRes.json() as { error: { code: string } };
  assert.equal(nullDueBody.error.code, 'DUE_AT_REQUIRED');
  const planStillV1 = await getJson(`/api/v1/calendar/plans/${encodeURIComponent(planId)}`);
  assert.equal(planStillV1.version, 1);

  // 5b. E Plan 完成 → 取消 → 仍留在 2026-11-28
  const compRes = await fetch(`${eBase}/api/v1/calendar/plans/${encodeURIComponent(planId)}/complete`, {
    method: 'POST',
    headers: { Cookie: cookie, Origin: eBase, 'Content-Type': 'application/json' },
    body: JSON.stringify({ expected_version: 1 }),
  });
  assert.equal(compRes.status, 200);
  const planDet = await getJson(`/api/v1/calendar/plans/${encodeURIComponent(planId)}`);
  assert.equal(planDet.state, 'done');
  assert.equal(planDet.deadline_date, '2026-11-28');
  assert.ok(planDet.completed_at);

  const plans28 = await getJson('/api/v1/calendar/day/items?date=2026-11-28&source=plans');
  assert.equal((plans28.items as unknown[]).length, 1);

  // 二轮复审 P1-4：经 E HTTP 传兼容别名 date_end 必须真实透传至 M 并改期（绝不假装 200 忽略）
  const aliasMoveRes = await fetch(`${eBase}/api/v1/calendar/plans/${encodeURIComponent(planId)}/update`, {
    method: 'POST',
    headers: { Cookie: cookie, Origin: eBase, 'Content-Type': 'application/json' },
    body: JSON.stringify({ expected_version: 2, date_end: '2026-11-29' }),
  });
  assert.equal(aliasMoveRes.status, 200);
  const planMoved = await getJson(`/api/v1/calendar/plans/${encodeURIComponent(planId)}`);
  assert.equal(planMoved.deadline_date, '2026-11-29');
  assert.equal(planMoved.due_at, '2026-11-29');

  // 6. E 星星日列表（今天）：隐藏星只回匿名数量 1（排除心跳星），绝不泄露 hiddenStarId / 绝密正文；宿主用户私人星可读且点击才计 view
  const starsToday = await getJson(`/api/v1/calendar/day/items?date=${todaySh}&source=stars`);
  const starsJson = JSON.stringify(starsToday);
  assert.ok(!starsJson.includes(hiddenStarId), '不得泄露对方隐藏星 ID');
  assert.ok(!starsJson.includes('绝密星星正文'), '不得泄露对方隐藏星正文');
  assert.deepEqual(starsToday.hidden_written, { count: 1, display_text: '这颗星星当前不可见哦' });
  // Source pages are ordered by stable star_id; another valid shared star may
  // precede this private readable target.
  assert.ok((starsToday.items as Array<{ target: { id: string } }>).some(item=>item.target.id===mineStarId));

  const starMineDetail = await getJson(`/api/v1/calendar/stars/mine/${encodeURIComponent(mineStarId)}`);
  assert.equal(starMineDetail.content, '宿主用户自己的星');
  void todayMonth;

  // 7. E 独立日记入口按作者可读
  const diaryJm = await getJson('/api/v1/calendar/diary?author=jiaming');
  assert.equal((diaryJm.items as Array<{ memory_id: string }>)[0]!.memory_id, memDiary.result.memory_id);
  const diaryFull = await getJson(`/api/v1/calendar/diary/${encodeURIComponent(memDiary.result.memory_id)}`);
  assert.equal(diaryFull.text, '今天的日记正文');
  assert.equal(diaryFull.author, 'jiaming');
});

test('双作者日记：owner HTTP 与模型工具均写入 M，幂等编辑保留作者，双方互选 pin 并进入真实开窗', { skip: !CAN_RUN_CROSS_REPO }, async t => {
  const diaryAsset = await fetch(`${eBase}/home/diary-notebook.js`, { headers: { Cookie: cookie }, redirect: 'manual' });
  assert.equal(diaryAsset.status, 200, '浏览器模块必须由真实 HTTP 白名单服务');
  assert.match(diaryAsset.headers.get('content-type') ?? '', /javascript/);
  assert.match(await diaryAsset.text(), /export function createDiaryNotebook/);
  const { db, root } = makeDb();
  t.after(() => { db.close(); fs.rmSync(root, { recursive: true, force: true }); });
  const m = new MariposaClient({ baseUrl: mBase, credentialEnv: 'CROSS_M_TOKEN' });
  const { tools, registry } = assembleTestTools({ db, mariposa: m, reviews: new RotationReviewService(db), checkpoint: new HoldCheckpointService(db) });
  const roomId = 'diary-cross-room', windowId = 'diary-cross-window';
  db.prepare("INSERT INTO conversations(id,created_at) VALUES(?,datetime('now'))").run(roomId);
  db.prepare("INSERT INTO windows(id,conversation_id,status,created_at,updated_at) VALUES(?,?,'ACTIVE','now','now')").run(windowId, roomId);
  freezeWindowTools(db, windowId, registry.currentCatalog(), 'deferred', { diary_read: 'C', diary_write: 'C', diary_pin: 'C' });
  const ctx = { roomId, windowId, turnId: null, requestId: 'diary-cross-request', toolCallId: 'diary-call', activeReviewId: null, purpose: 'chat' as const, seenSequence: 0, seenMessages: [] };
  const call = async (name: string, args: Record<string, unknown>) => {
    if (!name.startsWith('diary_')) return tools.execute('tool_invoke', { name, arguments: args }, ctx);
    const definition = await tools.execute('tool_define', { name }, ctx);
    assert.ok(definition.ok, JSON.stringify(definition.output));
    assert.equal(typeof definition.output.definition_id, 'string');
    return tools.execute('tool_invoke', { name, definition_id: definition.output.definition_id, arguments: args }, ctx);
  };
  const owner = async (method: string, suffix: string, payload: Record<string, unknown>, key: string, status = 200, origin = eBase) => {
    const response = await fetch(`${eBase}/api/v1/calendar/diary${suffix}`, { method,
      headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json', 'Idempotency-Key': key }, body: JSON.stringify(payload) });
    const result = await response.json() as Record<string, any>;
    assert.equal(response.status, status, JSON.stringify(result));
    return result;
  };
  const input = { original_title: '宿主用户写的日记', text: '今天回忆昨天，写入日期是今天。', mood: '轻松又想笑', our_words: [{ speaker: 'qiaosheng', text: '没有绑定聊天原文的摘录' }] };
  const q = await owner('POST', '', input, 'cross-diary-owner-create');
  assert.equal(q.author, 'qiaosheng');
  assert.equal(q.mood, '轻松又想笑');
  assert.equal(q.pinned, false);
  assert.equal(q.our_words[0].text, input.our_words[0].text);
  const replay = await owner('POST', '', input, 'cross-diary-owner-create');
  assert.equal(replay.memory_id, q.memory_id);
  await owner('POST', '', { ...input, authored_by: 'jiaming' }, 'cross-diary-spoof', 400);
  await owner('POST', '', { ...input, memory_date: '2020-01-01' }, 'cross-diary-backdate', 400);
  const disguised = await call('diary_write', { action: 'create', ...input, author: 'qiaosheng', idempotency_key: 'cross-model-spoof' });
  assert.equal(disguised.ok, false);
  const forbidden = await call('memory.diary.owner.create', { ...input, idempotency_key: 'cross-owner-cap' });
  assert.equal(forbidden.ok, false);

  // 未读默认行为 + 极简 JSON 投影：模型 list 默认只给宿主用户新未读日记的标题与日期，不泄露 excerpt
  const unreadBefore = await call('diary_read', { action: 'list' });
  assert.ok(unreadBefore.ok, JSON.stringify(unreadBefore.output));
  const unreadItems = unreadBefore.output.items as Array<Record<string, unknown>>;
  assert.equal(unreadItems.length, 1);
  assert.equal(unreadItems[0]!.memory_id, q.memory_id);
  assert.equal(unreadItems[0]!.excerpt, undefined, '列表不得提前泄露正文摘要');
  assert.equal(unreadBefore.output.pin_summary, undefined, '列表不得夹带冗余 pin_summary');

  // 点进单篇：只返回必要内容（正文、心情、我们的话 + id/version），自动标记已读
  const detail = await call('diary_read', { action: 'get', memory_id: q.memory_id });
  assert.ok(detail.ok, JSON.stringify(detail.output));
  assert.equal(detail.output.text, input.text);
  assert.equal(detail.output.mood, '轻松又想笑');
  assert.equal(detail.output.pin_summary, undefined);
  assert.equal(detail.output.original_title, undefined);
  assert.deepEqual((detail.output.our_words as Array<Record<string, unknown>>).map(word => Object.keys(word).sort()),
    [['speaker', 'text', 'word_id']]);
  const unreadAfter = await call('diary_read', { action: 'list' });
  assert.equal((unreadAfter.output.items as unknown[]).length, 0, '读完后默认未读列表清空');

  const text = '合成日记'.repeat(1600) + '__LONG_DIARY_END__';
  const words = [{ speaker: 'jiaming', text: '长句😀'.repeat(1000) + '__LONG_WORD_END__' },
    ...Array.from({ length: 40 }, (_, i) => ({ speaker: 'jiaming', text: `同组第${i}句` + '话'.repeat(100) }))];
  const j = await call('diary_write', { action: 'create', original_title: 'char写的日记', text, mood: '沉静思念', our_words: words, idempotency_key: 'cross-diary-char-create' });
  assert.ok(j.ok, JSON.stringify(j.output));
  assert.equal(j.output.author, 'jiaming');
  assert.equal(j.output.mood, '沉静思念');
  // 查自己写的(author=jiaming)因写完即已读，默认仍给标题日期列表（不返回空）
  const ownList = await call('diary_read', { action: 'list', author: 'jiaming' });
  assert.ok(ownList.ok);
  assert.equal((ownList.output.items as Array<{ memory_id: string }>)[0]!.memory_id, j.output.memory_id);

  // 写了日记同步日历显示（按上海写入日）
  const calDayRes = await fetch(`${eBase}/api/v1/calendar/day/items?date=${encodeURIComponent(String(q.written_date))}&source=diary`, { headers: { Cookie: cookie } });
  assert.equal(calDayRes.status, 200);
  const calDay = await calDayRes.json() as { items: Array<{ memory_id: string; mood?: string }> };
  assert.ok(calDay.items.some(item => item.memory_id === q.memory_id && item.mood === '轻松又想笑'));
  assert.ok(calDay.items.some(item => item.memory_id === j.output.memory_id && item.mood === '沉静思念'));

  const forbiddenEdit = await call('diary_write', { action: 'update', memory_id: q.memory_id, expected_version: q.version,
    text: 'char无权修订这篇日记', idempotency_key: 'cross-diary-char-edit-forbidden' });
  assert.equal(forbiddenEdit.ok, false);
  assert.equal(forbiddenEdit.output.error_code, 'OWNER_MISMATCH');
  const edited = await call('diary_write', { action: 'update', memory_id: j.output.memory_id, expected_version: j.output.version,
    original_title: 'char编辑自己的日记', idempotency_key: 'cross-diary-char-edit' });
  assert.ok(edited.ok);
  assert.equal(edited.output.author, 'jiaming');
  assert.equal(edited.output.created_at, undefined);
  assert.equal(edited.output.written_date, j.output.written_date);
  const qEdited = await owner('PATCH', '/' + q.memory_id, { expected_version: q.version, text: '宿主用户修改自己的日记' }, 'cross-diary-owner-self-edit');
  assert.equal(qEdited.created_at, q.created_at);
  const verified = await owner('POST', '/operation', { action: 'update' }, 'cross-diary-owner-self-edit');
  assert.equal(verified.version, qEdited.version);
  const unauthorized = await owner('PATCH', '/' + j.output.memory_id, { expected_version: edited.output.version, original_title: '不允许更改' }, 'cross-diary-owner-edit', 403);
  assert.equal(unauthorized.error.code, 'OWNER_MISMATCH');
  await owner('PATCH', '/' + j.output.memory_id, { expected_version: 2, text: '不应写入' }, 'cross-diary-bad-origin', 403, 'https://untrusted.invalid');
  const stale = await owner('PATCH', '/' + q.memory_id, { expected_version: q.version, text: '不能覆盖新版本' }, 'cross-diary-stale', 409);
  assert.equal(stale.error.detail.diary_operation_status, 'not_committed');
  const charPin = await call('diary_pin', { memory_id: q.memory_id, pinned: true, idempotency_key: 'cross-diary-char-pin' });
  assert.ok(charPin.ok, JSON.stringify(charPin.output));
  const ownerPin = await owner('POST', `/${j.output.memory_id}/pin`, { pinned: true }, 'cross-diary-owner-pin');
  assert.equal(ownerPin.pin_summary.total, 2);
  assert.equal(ownerPin.pin_summary.qiaosheng, 1);
  const list = await call('diary_read', { action: 'list', pinned: true });
  assert.ok(list.ok, JSON.stringify(list.output));
  assert.equal((list.output.items as unknown[]).length, 2);
  const first = await m.bootstrapGet();
  assert.ok(first.ok);
  assert.equal((first.result.diaries as { total: number }).total, 2);
  const ordinary = (first.result.memory_days as { items: Array<{ memory_id: string }> }).items;
  assert.ok(ordinary.every(item => item.memory_id !== q.memory_id && item.memory_id !== j.output.memory_id));
  const machine = new WindowBootstrapMachine({ bootstrap: m, config: buildConfig({}), events: { publish() {} } as never });
  const opening = await machine.windowBootstrap('actual-diary-opening');
  assert.ok(opening?.includes('__LONG_DIARY_END__'));
  assert.ok(opening?.includes('宿主用户修改自己的日记'));
  assert.ok(opening?.includes('没有绑定聊天原文的摘录'));
  assert.ok(opening?.includes('写入日期'));
  assert.ok(opening?.includes('心情：轻松又想笑'), 'pin 开窗携带必须包含自由心情');
  assert.ok(opening?.includes('心情：沉静思念'));
  for (const word of words) assert.ok(opening?.includes(word.text), '长句续段与同说话人多句必须逐字无损');
  assert.ok(!opening?.includes('日记未全载'));
  const revised = await owner('PATCH', `/${q.memory_id}`, {
    expected_version: qEdited.version, text: '下一窗可见的修订', our_words: [],
  }, 'cross-diary-edit-after-freeze');
  assert.equal(revised.author, q.author);
  assert.equal(revised.written_date, q.written_date);
  assert.equal(revised.pinned, true);
  // 对称删除生命周期：删对方日记不给理由被拒；给理由提交审批→原作者审批后真删
  await owner('DELETE', `/${j.output.memory_id}`, {}, 'cross-diary-del-noreason', 403);
  const reqDel = await owner('POST', `/${j.output.memory_id}/delete`, { reason: '测试对方删除审批' }, 'cross-diary-del-req');
  assert.equal(reqDel.status, 'pending_approval');
  const reqList = await call('diary_delete', { action: 'requests', status: 'pending', role: 'approver' });
  assert.ok(reqList.ok);
  assert.equal((reqList.output.items as Array<{ request_id: string }>)[0]!.request_id, reqDel.request_id);
  const rejectedDel = await call('diary_delete', {
    action: 'decide', request_id: reqDel.request_id, decision: 'reject', rejection_reason: '先留着',
    idempotency_key: 'cross-diary-del-reject',
  });
  assert.ok(rejectedDel.ok);
  assert.equal(rejectedDel.output.deleted, false);
  await owner('POST', `/${j.output.memory_id}/pin`, { pinned: false }, 'cross-diary-unpin');
  assert.equal(await machine.windowBootstrap('actual-diary-opening'), opening, '当前开窗内容冻结');
  const next = await machine.windowBootstrap('next-diary-opening');
  assert.ok(!next?.includes('__LONG_DIARY_END__'));
  assert.ok(next?.includes('下一窗可见的修订'));
  assert.ok(!next?.includes('宿主用户修改自己的日记') && !next?.includes('没有绑定聊天原文的摘录'));
  const still = await m.diaryGet(String(j.output.memory_id), { markRead: false });
  assert.ok(still.ok);
  assert.equal(still.result.text, text, '取消pin不删除日记');
  assert.equal(still.result.author, 'jiaming');
  assert.equal(still.result.pinned, false);
  assert.deepEqual((still.result.our_words as { text: string }[]).map(word => word.text), words.map(word => word.text));
  const lastPin = await call('diary_pin', { memory_id: q.memory_id, pinned: false, idempotency_key: 'model-clears-final-pin' });
  assert.ok(lastPin.ok);
  assert.equal((lastPin.output.pin_summary as { total: number }).total, 0);
  assert.equal(await machine.windowBootstrap('next-diary-opening'), next);
  assert.doesNotMatch((await machine.windowBootstrap('third-diary-opening'))!, /下一窗可见的修订|__LONG_DIARY_END__/);
  const unpinned = await call('diary_read', { action: 'get', memory_id: q.memory_id });
  assert.ok(unpinned.ok);
  assert.equal(unpinned.output.text, revised.text);
  // 自己写的日记可直接物理删除并同步清理 pin
  await owner('POST', `/${q.memory_id}/pin`, { pinned: true }, 'cross-diary-repin-before-del');
  const selfDel = await owner('DELETE', `/${q.memory_id}`, {}, 'cross-diary-self-del');
  assert.equal(selfDel.deleted, true);
  assert.equal(selfDel.pin_summary.total, 0);
  const reason = { reason: '经原作者确认删除' };
  const pending = await owner('DELETE', '/' + j.output.memory_id, reason, 'cross-approve-request');
  const approved = await call('diary_delete', {
    action: 'decide', request_id: pending.request_id, decision: 'approve', idempotency_key: 'cross-author-approve',
  });
  assert.ok(approved.ok);
  assert.equal(approved.output.deleted, true);
  const settledRequest = await owner('DELETE', '/' + j.output.memory_id, reason, 'cross-approve-request');
  assert.equal(settledRequest.status, 'approved');
  assert.equal(settledRequest.deleted, true);
});

test('日记提醒以保存动作计时，改正文保持旧状态，明确再提醒与删除分别收口', { skip: !CAN_RUN_CROSS_REPO }, async t => {
  const m = new MariposaClient({ baseUrl: mBase, credentialEnv: 'CROSS_M_TOKEN' });
  const api = async (suffix = '', body?: object) => {
    const response = await fetch(eBase + '/api/v1/partner-activity' + suffix, { method: body ? 'POST' : 'GET',
      headers: { Cookie: cookie, Origin: eBase, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    assert.equal(response.status, 200);
    return response.json();
  };
  const missingKey = await fetch(mBase + '/api/capability/memory.diary.create', { method: 'POST', headers: {
    Authorization: 'Bearer ' + M_TOKEN, 'Content-Type': 'application/json',
  }, body: JSON.stringify({ arguments: { original_title: '无键测试', text: '此笔不得创建' } }) });
  assert.equal(missingKey.status, 400);
  assert.equal((await missingKey.json()).error.code, 'IDEMPOTENCY_KEY_REQUIRED');
  const created = await m.diaryWrite('create', { original_title: '双向提醒', text: '原文' }, 'activity-diary-created');
  assert.ok(created.ok);
  const id = String(created.result.memory_id);
  const facts = async () => {
    const result = await m.diaryList({ author: 'jiaming', references_only: true, limit: 200 });
    assert.ok(result.ok);
    return (result.result.items as Array<{ memory_id: string; created_at: string; action: string; action_id?: string }>)
      .filter(item => item.memory_id === id);
  };
  const forDiary = async () => (await api()).items.filter((row: { key: string }) =>
    row.key === 'diary:' + id || row.key.startsWith('diary-again:' + id + ':'));
  const initialTime = Date.parse((await facts())[0]!.created_at);
  t.mock.timers.enable({ apis: ['Date'], now: initialTime + 299_999 });
  assert.equal((await forDiary()).length, 0);

  const correction = await m.diaryWrite('update', { memory_id: id, expected_version: 1, text: '纠错后的原文' }, 'activity-diary-edited');
  assert.ok(correction.ok);
  assert.equal((await facts()).length, 1);
  t.mock.timers.setTime(initialTime + 300_000);
  const [first] = await forDiary();
  assert.ok(first?.receipt);
  await api('/received', { receipts: [first.receipt] });
  const detail = await api('/open', { receipt: first.receipt });
  await api('/opened', { receipt: first.receipt, detail_receipt: detail.detail_receipt, receipt_scope: detail.receipt_scope });

  const again = { memory_id: id, expected_version: 2, text: '修改后的正文', notify_again: true };
  assert.ok((await m.diaryWrite('update', again, 'activity-diary-again')).ok);
  assert.ok((await m.diaryWrite('update', again, 'activity-diary-again')).ok);
  const second = { ...again, expected_version: 3, text: '再次修改' };
  assert.ok((await m.diaryWrite('update', second, 'activity-diary-merged')).ok);
  const events = (await facts()).filter(item => item.action === 'remind_again');
  assert.equal(events.length, 2);
  const permit = 'diary-test-dispatch';
  assert.ok((await m.diaryDispatch('acquire', permit, id, 4, AbortSignal.timeout(1000))).ok);
  const pending = await m.diaryWrite('delete', { memory_id: id }, 'activity-diary-deleted');
  assert.ok(!pending.ok && pending.code === 'DIARY_DISPATCH_PENDING');
  assert.ok((await m.diaryDispatch('release', permit, id, undefined, AbortSignal.timeout(1000))).ok);
  assert.ok((await m.diaryWrite('delete', { memory_id: id }, 'activity-diary-deleted')).ok);
  const gone = await m.diaryGet(id, { markRead: true });
  assert.ok(!gone.ok && gone.httpStatus === 410 && gone.code === 'DIARY_DELETED');
  const unknownDiary = await m.diaryGet('unknown-synthetic-diary', { markRead: false });
  assert.ok(!unknownDiary.ok && unknownDiary.httpStatus === 404 && unknownDiary.code === 'NOT_FOUND');
  const at = Date.parse(events[0]!.created_at);
  t.mock.timers.setTime(at + 299_999);
  assert.deepEqual((await forDiary()).map((row: { receipt: string }) => row.receipt), [first.receipt]);
  t.mock.timers.setTime(at + 300_000);
  const rows = await forDiary();
  assert.equal(rows.length, 2);
  const next = rows.find((row: { receipt: string }) => row.receipt !== first.receipt);
  assert.ok(next?.pending);
  assert.equal(rows.find((row: { receipt: string }) => row.receipt === first.receipt).pending, false);
  const deleted = await api('/open', { receipt: next.receipt });
  assert.equal(deleted.href, '');
  assert.match(deleted.detail, /char删除/);
  await api('/opened', { receipt: next.receipt, detail_receipt: deleted.detail_receipt, receipt_scope: deleted.receipt_scope });
});

test('许愿星正本按共享版本确认派发，编辑与释放均走正式接口', { skip: !CAN_RUN_CROSS_REPO }, async () => {
  const ws = new WishstarClient({ enabled: true, base_url: sBase, web_url: sBase,
    readonly_token_env: 'CROSS_S_RO_TOKEN', jiaming_token_env: 'CROSS_S_JM_TOKEN',
    qiaosheng_token_env: 'CROSS_S_QS_TOKEN', upcoming_days: 3 });
  const created = await ws.forward('POST', '/api/stars', { content: '合成星星“旧版” 🌟', note: '一条注释', visibility: 'visible' }, 'star-dispatch-source');
  assert.ok(created.status >= 200 && created.status < 300, JSON.stringify(created));
  const shared = await ws.forward('GET', '/api/stars/shared');
  const item = (shared.body.items as Array<Record<string, unknown>>).find(row => row.id === created.body.id)!;
  assert.ok(item);
  const id = String(item.id);
  const { sha256Hex } = await import('../../apps/host/src/util/id.ts');
  const revision = sha256Hex(JSON.stringify([item.content, item.author_name, item.note]));
  const request = 'provider-request-star';
  const signal = AbortSignal.timeout(5000);
  const requestEdit = async () => fetch(sBase + '/api/stars/' + id, {
    method: 'PATCH', headers: { Authorization: 'Bearer ' + S_JM_TOKEN, 'Content-Type': 'application/json', 'Idempotency-Key': 'star-edit-fence' },
    body: JSON.stringify({ content: '合成星星“现版”' }),
  });
  assert.equal((await ws.starDispatch('acquire', request, id, revision, signal)).body.phase, 'active');
  assert.equal((await requestEdit()).status, 409);
  assert.equal((await ws.starDispatch('release', request, id, undefined, signal)).body.phase, 'released');
  assert.equal((await requestEdit()).status, 200);
  assert.equal((await ws.starDispatch('acquire', 'provider-stale-star', id, revision, signal)).body.phase, 'stale');
  assert.equal((await ws.starDispatch('acquire', request, id, revision, signal)).body.phase, 'stale');
  const casualCaller = await ws.forward('POST', '/api/internal/heartbeat/star-dispatch', { action: 'release', operation_id: request, star_id: id });
  assert.equal(casualCaller.status, 403);
});

test('普通记忆最后一份旧回包和真正续请求之间受正本派发许可保护', { skip: !CAN_RUN_CROSS_REPO }, async t => {
  const m = new MariposaClient({ baseUrl: mBase, credentialEnv: 'CROSS_M_TOKEN' }).withOriginTrigger('chat');
  const fillers: HeartbeatSource[] = [];
  for (let i = 0; i < 9; i++) {
    const saved = await m.diaryWrite('create', { original_title: '牌组配套日记', text: '合成样本' }, 'memory-fence-diary-' + i, true);
    assert.ok(saved.ok, JSON.stringify(saved));
    const id = String(saved.result.memory_id);
    fillers.push({ kind: 'diary', namespace: 'mariposa', id, revision: 1, identity: 'diary:' + id, permissionScope: 'primary' });
  }
  for (const writerWins of [true, false]) {
    const name = writerWins ? 'writer-first' : 'dispatch-first';
    const body = '待验证的合成旧正文 ' + name;
    const created = await m.memoryHold({ operationId: 'memory-draw-' + name, holdPayload: {
      original_title: '用于隔离测试的普通记忆', text: body, categories: ['daily'], creation_mode: 'retrospective',
      memory_date: '2026-10-20', occurred_start: '2026-10-19', occurred_end: '2026-10-21',
    } });
    assert.ok(created.ok && created.receipt, JSON.stringify(created));
    const id = created.receipt.memory_id;
    const update = () => m.memoryUpdate({ memory_id: id, expected_version: 1, text: '当前合成正文 ' + name });
    const root = tempRoot(name);
    writeApprovedIdentity(root);
    let local: Host | undefined;
    let turnId = '', wire: unknown;
    const runner = new OpenRouterRunner({ providerOnly: ['anthropic'], allowFallbacks: false, requireParameters: true, retryMax: 0 }, async payload => {
      const result = payload.messages.find(message => message.role === 'tool' && message.tool_call_id === name);
      let delta: object;
      if (result) {
        wire = result.content;
        const concurrent = await update();
        assert.ok(!concurrent.ok && concurrent.code === 'MEMORY_DISPATCH_PENDING', JSON.stringify(concurrent));
        delta = { content: '结束这个合成测试' };
      } else {
        (local as unknown as { heartbeat: HeartbeatRuntime }).heartbeat.cards.beginChat({ turnId, conversationId: 'primary', businessDate: heartbeatBusinessDate(), candidates: [
          { kind: 'memory', namespace: 'mariposa', id, revision: 1, identity: 'memory:' + id, permissionScope: 'primary' }, ...fillers,
        ] });
        const card = local!.db.prepare("SELECT card_number FROM heartbeat_cards WHERE source_kind='memory'").get();
        assert.ok(card);
        delta = { tool_calls: [{ index: 0, id: name, type: 'function',
          function: { name: 'heartbeat_draw', arguments: JSON.stringify({ card_number: card.card_number }) } }] };
      }
      return { status: 200, headers: new Headers(), body: Readable.from([
        'data: ' + JSON.stringify({ id: name, choices: [{ delta }] }) + '\n\n',
        'data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: result ? 'stop' : 'tool_calls' }],
          usage: { prompt_tokens: 100, completion_tokens: 5 } }) + '\n\n',
        'data: [DONE]\n\n',
      ]) };
    });
    try {
      const ready = readyRuntimePatch();
      local = await Host.create({ stateRoot: root, logDir: null, port: 0, bind: '127.0.0.1', runnerOverride: runner,
        config: buildConfig({ ...ready, runtime: { ...ready.runtime, provider: 'mock', tool_schema_mode: 'direct' },
          openrouter: { model: 'anthropic/claude-fixture' }, integrations: { mariposa: { base_url: mBase, credential_ref: 'CROSS_M_TOKEN' } } }) });
      makeFixtureToolsResident(local.db, ['heartbeat_draw']);
      let paused = false;
      const source = (local as unknown as { heartbeat: HeartbeatRuntime }).heartbeat.sources;
      const resolve = source.resolve.bind(source);
      const observer = t.mock.method(source, 'resolve', async (...args: Parameters<typeof source.resolve>) => {
        const result = await resolve(...args);
        if (writerWins && !paused && args[0].id === id && result.status === 'available'
          && local!.db.prepare('SELECT state FROM heartbeat_draw_operations WHERE operation_id=?').get(name)?.state === 'prepared') {
          paused = true;
          assert.ok((await update()).ok);
        }
        return result;
      });
      await local.start();
      ({ turnId } = local.messages.submitUserMessageWithTurn({ conversationId: 'primary', content: '抽合成测试牌', clientMessageId: name }));
      local.supervisor.enqueue(turnId);
      await local.supervisor.waitIdle();
      assert.ok(observer.mock.callCount());
      const state = local.db.prepare('SELECT state FROM heartbeat_draw_operations WHERE operation_id=?').get(name)?.state;
      if (writerWins) {
        assert.ok(paused);
        assert.equal(wire, undefined, '最后一次旧读已返回正文也不能越过已提交的编辑');
        assert.equal(state, 'rejected');
      } else {
        assert.match(JSON.stringify(wire), new RegExp(body));
        assert.equal(state, 'delivered');
        assert.ok((await update()).ok, '实际请求收口后正本编辑可完成');
      }
    } finally { await local?.stop(); fs.rmSync(root, { recursive: true, force: true }); }
  }
});

test('独立日记心跳交付 30 KB：校验与预算拒绝保留未读，确认后可恢复标读', { skip: !CAN_RUN_CROSS_REPO }, async t => {
  const m = new MariposaClient({ baseUrl: mBase, credentialEnv: 'CROSS_M_TOKEN' });
  const { db, root } = makeDb();
  t.after(() => { db.close(); fs.rmSync(root, { recursive: true, force: true }); });
  const roomId = 'diary-draw-room', windowId = 'diary-draw-window';
  const messages = new MessageService(db);
  const events = new EventService(db);
  const { turnId, attemptId } = messages.submitUserMessageWithTurn({ conversationId: roomId, content: '合成输入', clientMessageId: 'diary-draw' });
  db.prepare("INSERT INTO windows(id,conversation_id,status,created_at,updated_at) VALUES(?,?,'ACTIVE',datetime('now'),datetime('now'))").run(windowId, roomId);
  db.prepare("UPDATE turns SET state='running',started_at=datetime('now') WHERE id=?").run(turnId);
  db.prepare("UPDATE attempts SET state='running',window_id=?,started_at=datetime('now') WHERE id=?").run(windowId, attemptId);
  db.prepare('UPDATE conversations SET active_window_id=? WHERE id=?').run(windowId, roomId);

  const { tools, registry } = assembleTestTools({ db, mariposa: m, reviews: new RotationReviewService(db), checkpoint: new HoldCheckpointService(db) });
  freezeWindowTools(db, windowId, registry.currentCatalog(), 'deferred', { diary_delete: 'C' });

  const ids = new Set<string>();
  for (let i = 0; i < 10; i++) {
    const saved = await m.diaryWrite('create', { original_title: '心跳样本', text: '字'.repeat(10_000) }, 'hb-diary-' + i, true);
    assert.ok(saved.ok); ids.add(String(saved.result.memory_id));
  }
  let ackAttempts = 0;
  const external = { memory: {
    memoryGet: m.memoryGet.bind(m), diaryList: m.diaryList.bind(m), diaryDispatch: m.diaryDispatch.bind(m),
    diaryGet: (id: string, opts: Parameters<MariposaClient['diaryGet']>[1]) => {
      if (opts?.markRead && ++ackAttempts === 1) throw new Error('模拟确认后服务暂不可用');
      return m.diaryGet(id, opts);
    },
  } };
  const runtime = new HeartbeatRuntime(db, null, {} as never, {} as never, messages, events, external);
  const signal = new AbortController().signal;
  const pool = await runtime.sources.choose(roomId, src => ids.has(src.id), signal);
  assert.equal(pool.length, 10);
  runtime.cards.beginChat({ turnId, conversationId: roomId, businessDate: heartbeatBusinessDate(), candidates: pool });
  const unread = async (id: string) => {
    const r = await m.diaryGet(id, { markRead: false }); assert.ok(r.ok); return r.result.unread;
  };
  const ctx = { roomId, windowId, turnId, attemptId, signal, toolCallId: 'quota', requestId: 'hb-request',
    purpose: 'chat' as const, activeReviewId: null, seenSequence: 0, seenMessages: [], remainingResultBytes: () => 100 };
  assert.equal((await runtime.draw(1, ctx)).ok, false);
  assert.equal(await unread(pool[0]!.id), true);
  const op = 'draw-30k';
  const result = await runtime.draw(2, { ...ctx, toolCallId: op, remainingResultBytes: () => 200_000 });
  assert.ok(result.ok);
  assert.ok(String((result.output.heartbeat_card as {text:string}).text).includes('字'.repeat(10_000)));
  assert.equal(await unread(pool[1]!.id), true);
  const batch = [{ role: 'tool' as const, tool_call_id: op, content: JSON.stringify(result.output) }];
  db.prepare("INSERT INTO provider_requests(id,window_id,turn_id,purpose,seen_manifest_json,payload_json,dispatch_started_at,created_at) VALUES(?,?,?,'chat','[]',?,datetime('now'),datetime('now'))")
    .run(ctx.requestId, windowId, turnId, JSON.stringify({ messages: batch }));
  await runtime.beforeChatDispatch(turnId, ctx.requestId, batch, signal);
  runtime.observeChatDelivery(turnId, ctx.requestId, batch); // controller has admitted the request, provider has not confirmed it
  assert.equal(await unread(pool[1]!.id), true);
  db.prepare("UPDATE provider_requests SET sent_at=datetime('now') WHERE id=?").run(ctx.requestId);
  runtime.observeChatDelivery(turnId, ctx.requestId, batch);
  await runtime.recoverDiaryReads();
  const outbox = () => db.prepare("SELECT state FROM outbox WHERE target='mariposa.heartbeat_diary_read' AND payload_ref=?").get(pool[1]!.id)?.state;
  assert.equal(outbox(), 'pending');
  assert.equal(await unread(pool[1]!.id), true);
  await runtime.finishDiaryDispatches(new Set([ctx.requestId]));
  await runtime.stopDiaryReads();
  db.prepare("UPDATE outbox SET updated_at='2001-01-01' WHERE target='mariposa.heartbeat_diary_read'").run();
  const resumed = new HeartbeatRuntime(db, null, {} as never, {} as never, messages, events, external);
  await resumed.recoverDiaryReads();
  assert.equal(outbox(), 'acked');
  assert.equal(await unread(pool[1]!.id), false);
  assert.equal(await unread(pool[0]!.id), true);
  await resumed.stopDiaryReads();

  const dispatch = { ...ctx, remainingResultBytes: () => 100_000 };
  const discovery = await tools.execute('tool_define', { name: 'diary_delete' }, { ...dispatch, toolCallId: 'definition' });
  assert.ok(discovery.ok, JSON.stringify(discovery.output));
  assert.equal(typeof discovery.output.definition_id, 'string');
  const call = (toolCallId: string, args: Record<string, unknown>) =>
    tools.execute('tool_invoke', { name: 'diary_delete', definition_id: discovery.output.definition_id, arguments: args }, { ...dispatch, toolCallId });
  const listed = await call('lookup', { action: 'requests' });
  assert.ok(listed.ok, JSON.stringify(listed.output));
  const fact = (id: string) => {
    const row = db.prepare('SELECT action_json FROM heartbeat_actions WHERE call_id=?').get(id);
    return row && JSON.parse(String(row.action_json));
  };
  assert.equal(fact('lookup'), undefined);
  const request = { action: 'delete', memory_id: pool[0]!.id, reason: '合成申请', idempotency_key: 'hb-lifecycle-request' };
  const requested = await call('request', request);
  assert.ok(requested.ok, JSON.stringify(requested.output));
  assert.equal(fact('request').diaryOperation, 'request');
  const withdrawn = await call('withdraw', { action: 'withdraw', request_id: requested.output.request_id, idempotency_key: 'hb-lifecycle-withdraw' });
  assert.ok(withdrawn.ok, JSON.stringify(withdrawn.output));
  assert.equal(fact('withdraw').diaryOperation, 'withdraw');
  const replay = await call('request-replay', request);
  assert.equal(replay.output.status, 'withdrawn');
  assert.equal(replay.output.deleted, false);
});

test('历史的长心情通过 Mari 分节完整进入 est 开窗', { skip: !CAN_RUN_CROSS_REPO }, async () => {
  const m = new MariposaClient({ baseUrl: mBase, credentialEnv: 'CROSS_M_TOKEN' });
  const saved = await m.diaryWrite('create', { original_title: '旧日记', text: '合成历史数据' }, 'cross-legacy-mood');
  assert.ok(saved.ok);
  const id = String(saved.result.memory_id);
  const mood = '🌦晴'.repeat(5200);
  const historical = new DatabaseSync(path.join(mRoot, 'runtime/formal/mariposa.sqlite3'));
  try {
    historical.prepare("INSERT INTO memory_moods(memory_id,mood_text,author,captured_session,captured_at,evidence_state) VALUES(?,?,'jiaming','legacy','2026-10-01','contemporaneous')").run(id, mood);
  } finally { historical.close(); }
  const pin = await m.diaryWrite('pin', { memory_id: id, pinned: true }, 'pin-legacy-mood');
  assert.ok(pin.ok);
  const machine = new WindowBootstrapMachine({ bootstrap: m, config: buildConfig({}), events: { publish() {} } as never });
  const opening = await machine.windowBootstrap('historical-mood');
  assert.ok(opening);
  assert.equal(opening.split(mood).length, 2);
  assert.doesNotMatch(opening, /分节未全载|日记未全载/);
});

test('实际提供方续请求按同窗写入、已载 pin 与主动读过滤日记抽卡', { skip: !CAN_RUN_CROSS_REPO }, async t => {
  const m = new MariposaClient({ baseUrl: mBase, credentialEnv: 'CROSS_M_TOKEN' });
  const root = tempRoot('est-diary-window-');
  writeApprovedIdentity(root);
  type Call = { id: string; name: string; args: Record<string, unknown> };
  type WireMessage = { role: string; tool_call_id?: string; content: unknown };
  let calls: Call[] = [];
  let wireSequence = 0;
  let refusedReceipt: string | undefined;
  let onRequest: (() => void) | undefined;
  let wire: WireMessage[] = [];
  const runner = new OpenRouterRunner({ providerOnly:['anthropic'], allowFallbacks:false, requireParameters:true, retryMax:0 }, async payload => {
    wire = payload.messages as WireMessage[];
    if (refusedReceipt && wire.some(message => message.tool_call_id === refusedReceipt))
      return {status:503,headers:new Headers(),body:Readable.from(['{"error":{"message":"isolated admission refused"}}'])};
    onRequest?.();
    onRequest = undefined;
    const delta = calls.length && !wire.some(message => message.tool_call_id === calls[0]!.id)
      ? { tool_calls:calls.map((call,index) => ({index,id:call.id,type:'function',function:{name:call.name,arguments:JSON.stringify(call.args)}})) }
      : { content:'合成回合完成' };
    return { status:200, headers:new Headers(), body:Readable.from([
      'data: ' + JSON.stringify({id:'fixture-diary-'+(++wireSequence),choices:[{delta}]}) + '\n\n',
      'data: ' + JSON.stringify({choices:[{delta:{},finish_reason:'tool_calls' in delta ? 'tool_calls' : 'stop'}],
        usage:{prompt_tokens:1400,completion_tokens:10,total_tokens:1410}}) + '\n\n',
      'data: [DONE]\n\n',
    ]) };
  });
  const ready = readyRuntimePatch();
  const options = { stateRoot:root, logDir:null, bind:'127.0.0.1', port:0, runnerOverride:runner, config:buildConfig({
    ...ready, runtime:{...ready.runtime,provider:'mock',tool_schema_mode:'direct'}, openrouter:{model:'anthropic/claude-diary-fixture'},
    integrations:{mariposa:{base_url:mBase,credential_ref:'CROSS_M_TOKEN',archive_credential_ref:null,contract_version:null}},
  }) };
  let local = await Host.create(options);
  let stopped = false;
  t.after(async () => { if (!stopped) await local.stop(); fs.rmSync(root,{recursive:true,force:true}); });
  makeFixtureToolsResident(local.db,['diary_read','diary_write','heartbeat_draw','partner_activity_list']);
  const create = async (key:string, text:string) => {
    const result = await m.diaryWrite('create',{original_title:key,text},'window-'+key,true);
    assert.ok(result.ok);
    return {id:String(result.result.memory_id), revision:Number(result.result.version)};
  };
  const pinned = await create('携带合成日记','实际携带的正文');
  const target = await create('取卡竞态日记','主动阅读的唯一正文');
  assert.ok((await m.diaryWrite('pin',{memory_id:pinned.id,pinned:true},'window-pin',true)).ok);
  const fillers = await Promise.all(Array.from({length:7},(_,i)=>create('基础候选'+i,'其他候选正文'+i)));
  const out = (id:string) => JSON.parse(String(wire.find(message => message.tool_call_id === id)?.content));
  const chat = async (label:string, nextCalls:Call[], prepare?: (turnId:string)=>void) => {
    calls = nextCalls;
    const turn = local.messages.submitUserMessageWithTurn({conversationId:'primary',content:'合成输入 '+label,clientMessageId:label});
    if (prepare) onRequest = () => prepare(turn.turnId);
    local.supervisor.enqueue(turn.turnId);
    await local.supervisor.waitIdle();
    assert.equal(local.db.prepare('SELECT state FROM turns WHERE id=?').get(turn.turnId)?.state,'completed');
  };
  await chat('diary-window-write',[
    {id:'window-list',name:'diary_read',args:{action:'list',include_read:true}},
    {id:'window-write',name:'diary_write',args:{action:'create',original_title:'char写过',text:'char本窗生成过',idempotency_key:'window-model-create'}},
  ]);
  const written = {id:String(out('window-write').memory_id), revision:Number(out('window-write').version)};
  const wid = local.windows.activeWindow('primary')!.id;
  assert.ok(windowDiaryIds(local.db,wid).has(written.id));
  assert.ok(windowDiaryIds(local.db,wid).has(pinned.id));
  assert.ok(windowCoverage(local.db, wid).every(range => !range.resource_ref.startsWith('diary:')));
  assert.equal(windowDiaryIds(local.db,wid).has(target.id),false,'目录与新动态没有正文');
  const reminder = local.db.prepare("SELECT receipt FROM partner_activity_delivery WHERE viewer='jiaming' AND item_key=?")
    .get('diary:'+target.id)?.receipt;
  assert.equal(typeof reminder,'string');
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 301_000 });
  await chat('diary-window-reminder',[{id:'window-reminder',name:'partner_activity_list',args:{receipt:reminder}}]);
  assert.equal(out('window-reminder').related_content.arguments.memory_id,target.id);
  assert.equal(local.db.prepare("SELECT opened FROM partner_activity_delivery WHERE receipt=?").get(reminder!)?.opened,1);
  assert.equal(windowDiaryIds(local.db,wid).has(target.id),false);
  const afterOpen = await m.diaryGet(target.id,{markRead:false});
  assert.ok(afterOpen.ok && afterOpen.result.unread === true,'打开提醒后正文仍未读');
  await chat('diary-window-edit',[{id:'window-edit',name:'diary_write',args:{action:'update',
    memory_id:written.id,expected_version:written.revision,text:'同一篇日记的新修订',idempotency_key:'window-model-update'}}]);
  assert.equal(out('window-edit').memory_id,written.id);
  assert.equal(out('window-edit').version,++written.revision);
  let cards = new HeartbeatCards(local.db);
  const businessDate = heartbeatBusinessDate();
  const sources = [written,target,pinned,...fillers].map(diary => ({
    ...diary,kind:'diary',namespace:'mariposa',identity:'mariposa:diary:'+diary.id,permissionScope:'primary',
  }) satisfies HeartbeatSource);
  await chat('diary-window-numbers',[{id:'window-numbers',name:'tool_define',args:{name:'heartbeat_draw'}}], turnId => {
    assert.ok(cards.beginChat({turnId,conversationId:'primary',businessDate,candidates:sources}));
  });
  assert.deepEqual(out('window-numbers').available_card_numbers,[2,4,5,6,7,8,9,10]);
  await chat('diary-window-race',[
    {id:'window-race-draw',name:'heartbeat_draw',args:{card_number:2}},
    {id:'window-race-read',name:'diary_read',args:{action:'get',memory_id:target.id}},
  ]);
  assert.equal(out('window-race-draw').error_code,'HEARTBEAT_DIARY_ALREADY_IN_WINDOW');
  assert.equal(out('window-race-read').text,'主动阅读的唯一正文');
  assert.ok(windowDiaryIds(local.db,wid).has(target.id));
  assert.deepEqual({...local.db.prepare(`SELECT o.state,o.delivered_at,c.invalid_reason FROM heartbeat_draw_operations o
    JOIN heartbeat_cards c USING(deck_id,card_number) WHERE o.operation_id='window-race-draw'`).get()},
    {state:'not_dispatched',delivered_at:null,invalid_reason:null});
  await chat('diary-window-reread',[{id:'window-reread',name:'diary_read',args:{action:'get',memory_id:target.id}}]);
  assert.equal(out('window-reread').text,'主动阅读的唯一正文');
  await local.stop();
  stopped = true;
  local = await Host.create(options);
  stopped = false;
  cards = new HeartbeatCards(local.db);
  assert.equal(local.windows.activeWindow('primary')?.id,wid);
  assert.ok(windowDiaryIds(local.db,wid).has(target.id));
  assert.ok(windowDiaryIds(local.db,wid).has(written.id));
  calls = [];
  await local.supervisor.manualRotate('primary',wid);
  const selected = await local.supervisor.selectionConfirm({
    conversationId:'primary',windowId:wid,items:[],explicitEmpty:true,idempotencyKey:'window-empty-selection',
  });
  assert.ok(selected.ok && selected.rotated && selected.windowId,JSON.stringify(selected));
  assert.notEqual(selected.windowId,wid);
  await chat('diary-new-window-numbers',[{id:'window-new-numbers',name:'tool_define',args:{name:'heartbeat_draw'}}]);
  assert.ok(out('window-new-numbers').available_card_numbers.includes(2));
  assert.ok(!out('window-new-numbers').available_card_numbers.includes(3),'新窗自己再次携带的 pin 已知');
  assert.equal(cards.getDeck('primary',businessDate)!.id, cards.getDeck('primary',businessDate,windowDiaryIds(local.db,selected.windowId))!.id);
  const otherReceipt=local.db.prepare("SELECT receipt FROM partner_activity_delivery WHERE viewer='jiaming' AND item_key=?").get('diary:'+fillers[0]!.id)!.receipt;
  refusedReceipt='unconfirmed-reminder';
  calls=[{id:refusedReceipt,name:'partner_activity_list',args:{receipt:otherReceipt}}];
  const refused=local.messages.submitUserMessageWithTurn({conversationId:'primary',content:'合成未交付详情',clientMessageId:'refused-detail'});
  local.supervisor.enqueue(refused.turnId);await local.supervisor.waitIdle();
  assert.equal(local.db.prepare('SELECT state FROM turns WHERE id=?').get(refused.turnId)?.state,'failed');
  const held=local.db.prepare("SELECT detail_receipt,opened FROM partner_activity_delivery WHERE receipt=?").get(otherReceipt!);
  assert.ok(held?.detail_receipt);assert.equal(held.opened,0,'取得了详情但续请求未被确认');

});

test('审批来源跨页保留原 receipt，迟来的决定可按申请精确打开', {skip:!CAN_RUN_CROSS_REPO},async t=>{
  const {PartnerActivity}=await import('../../apps/host/src/modules/partner-activity/service.ts');
  const {activitySources}=await import('../../apps/host/src/modules/partner-activity/sources.ts');
  const {db,root}=makeDb(); t.after(()=>{db.close();fs.rmSync(root,{recursive:true,force:true});});
  const client=new MariposaClient({baseUrl:mBase,credentialEnv:'CROSS_M_TOKEN'});
  // Page at one row to reach the same cursor boundary with two real applications.
  const writer=client.withSignal.bind(client);
  t.mock.method(client,'withSignal',(signal:AbortSignal)=>{
    const view=writer(signal);
    const list=view.diaryDeleteList.bind(view);
    view.diaryDeleteList=(query={},owner=false)=>list({...query,limit:1},owner);
    return view;
  });
  const store=new PartnerActivity(db,activitySources(db,{diary:client}));
  const makeRequest=async(key:string)=>{
    const entry=await client.diaryWrite('create',{original_title:key,text:'合成正文'},key+'-new',true);
    assert.ok(entry.ok);
    const request=await client.diaryWrite('delete',{memory_id:entry.result.memory_id,reason:key},key+'-request');
    assert.ok(request.ok);
    return String(request.result.request_id);
  };
  const older=await makeRequest('page-old');
  const original=(await store.read('qiaosheng')).rows.find(row=>row.key==='diary-request:'+older)!;
  const newer=await makeRequest('page-new');
  assert.ok((await client.diaryWrite('delete.withdraw',{request_id:newer},'page-withdraw')).ok);
  assert.ok((await store.read('qiaosheng')).rows.some(row=>row.receipt===original.receipt));
  assert.equal((await store.open('qiaosheng',original.receipt))?.open.arguments.request_id,older);
  assert.ok((await client.diaryWrite('delete.decide',{request_id:older,decision:'approve'},'page-approve',true)).ok);
  const decision=(await store.read('jiaming')).rows.find(row=>row.key==='diary-decision:'+older)!;
  assert.ok(decision.pending);
  assert.equal((await store.open('jiaming',decision.receipt))?.open.arguments.request_id,older);
});

test('慢共读来源耗尽自己的期限后，十篇已取得的日记仍能组牌', {skip:!CAN_RUN_CROSS_REPO}, async () => {
  const { HeartbeatSources } = await import('../../apps/host/src/modules/heartbeat/sources.ts');
  const { readingHighlightSource } = await import('../../apps/host/src/modules/heartbeat/reading-source.ts');
  const m = new MariposaClient({baseUrl:mBase, credentialEnv:'CROSS_M_TOKEN'});
  const ids = new Set<string>();
  for (let index = 0; index < 10; index++) {
    const made = await m.diaryWrite('create', {original_title:'慢来源回归',text:'合成日记'+index}, 'slow-source-'+index, true);
    assert.ok(made.ok);
    ids.add(String(made.result.memory_id));
  }
  const slow = readingHighlightSource({ async call(_tool: string, _args: object, _write: boolean, signal: AbortSignal) {
    await new Promise(resolve => signal.addEventListener('abort', resolve, {once:true}));
    return {ok:false, error:{error_code:'TIMEOUT'}};
  }} as never);
  const sources = new HeartbeatSources(null, {} as never, {} as never, {} as never, {memory:m,extensions:[slow]});
  const rows = await sources.choose('primary', ref => ids.has(ref.id), AbortSignal.timeout(2800));
  assert.equal(rows.length, 10);
});

test('原生 Claude SDK 同批抽卡与主动读在实际续请求中只携带合格正文',
  {skip:!CAN_RUN_CROSS_REPO || process.platform!=='darwin',timeout:40_000}, async t => {
  const client=new MariposaClient({baseUrl:mBase,credentialEnv:'CROSS_M_TOKEN'});
  const createSource = async (key:string,text:string):Promise<HeartbeatSource> => {
    const item=await client.diaryWrite('create',{original_title:key,text},'sdk-'+key,true);
    assert.ok(item.ok);
    const id=String(item.result.memory_id);
    return {kind:'diary',namespace:'mariposa',permissionScope:'primary',identity:'mariposa:diary:'+id,id,revision:1};
  };
  const fillers:HeartbeatSource[]=[];
  for(let i=0;i<8;i++) fillers.push(await createSource('filler-'+i,'合成候选 '+i));
  for (const scenario of ['read-fails','read-first-fails','same','read-first','different'] as const) {
    await t.test(scenario, async () => {
      const d='合成目标D-'+scenario,e='合成对照E-'+scenario;
      const sources=[await createSource(scenario+'-D',d),await createSource(scenario+'-E',e),...fillers];
      await verifyNativeDiaryBatch(mBase,sources,scenario,d,e);
    });
  }
});

test('日记首次保存的两级大小限制都返回 413，拒绝不会伪造原保存回执', { skip: !CAN_RUN_CROSS_REPO }, async () => {
  const headers = { Cookie: cookie, Origin: eBase, 'Content-Type': 'application/json', Connection:'close', 'Idempotency-Key': 'diary-size-check' };
  const url = eBase + '/api/v1/calendar/diary';
  const post = (text: string) => fetch(url, { method: 'POST', headers, body: JSON.stringify({ original_title: '大小校验', text }) });
  for (const [size, code] of [[2.1, 'BODY_TOO_LARGE'], [5.1, 'payload_too_large']] as const) {
    const response = await post('x'.repeat(Math.ceil(size * 1024 * 1024)));
    assert.equal(response.status, 413);
    assert.equal((await response.json() as { error: { code: string } }).error.code, code);
  }
  const unknown = await fetch(url + '/operation',{ method:'POST', headers, body:JSON.stringify({action:'create'}) });
  assert.deepEqual(await unknown.json(), {diary_operation_status:'unknown'});
  const saved = await post('缩短后的正文');
  assert.equal(saved.status, 200);
  const item = await saved.json() as { memory_id: string; text: string };
  assert.ok(item.memory_id);
  assert.equal(item.text, '缩短后的正文');
});

test('历史 hold 归因贯通真实工具分发、M 领域回执及关联纠错', { skip: !CAN_RUN_CROSS_REPO }, async (t) => {
  const { db, root } = makeDb();
  t.after(() => { db.close(); fs.rmSync(root, { recursive: true, force: true }); });
  const m = new MariposaClient({ baseUrl: mBase, credentialEnv: 'CROSS_M_TOKEN' });
  const { tools, registry } = assembleTestTools({
    db, mariposa: m, reviews: new RotationReviewService(db), checkpoint: new HoldCheckpointService(db),
  });
  const existing = await m.planCreate({ title: '已有计划', dueAt: '2026-12-01', operationId: 'historical-existing' });
  assert.ok(existing.ok);
  const existingId = String(existing.result.plan_id);
  const roomId = 'origin-history';
  db.prepare("INSERT INTO conversations(id,created_at) VALUES(?,datetime('now'))").run(roomId);
  const trajectory = new WindowTrajectoryService(db);
  const storedPlans = new Map<string, string>();
  for (const scenario of ['direct', 'wrapped', 'corrected', 'linked', 'mismatch']) {
    const windowId = 'window-' + scenario, turnId = 'turn_' + scenario, callId = 'call-' + scenario;
    db.prepare("INSERT INTO windows(id,conversation_id,status,created_at,updated_at) VALUES(?,?,'ACTIVE','now','now')").run(windowId, roomId);
    db.prepare("INSERT INTO turns(id,conversation_id,trigger,state,created_at) VALUES(?,?,'user_message','running','now')").run(turnId, roomId);
    const deferred = scenario === 'wrapped';
    freezeWindowTools(db, windowId, registry.currentCatalog(), deferred ? 'deferred' : 'direct', { memory_hold: 'C' });
    const args = { original_title: '历史计划', text: '合成计划', categories: ['plan'], creation_mode: 'contemporaneous',
      ...(scenario === 'linked' ? { plan_ids: [existingId] } : { plan_due_at: '2026-12-01' }) };
    const name = deferred ? 'tool_invoke' : 'memory_hold';
    const input = deferred ? { name: 'memory_hold', arguments: args } : args;
    const executed = await tools.execute(name, input, {
      roomId, windowId, turnId, requestId: 'request-' + scenario, toolCallId: callId,
      activeReviewId: null, purpose: 'chat', seenSequence: 0, seenMessages: [],
    });
    assert.ok(executed.ok, JSON.stringify(executed.output));
    const effect = db.prepare("SELECT operation_id,args_json FROM tool_side_effects WHERE tool_call_id=? AND verified=1 AND state='committed'").get(callId);
    assert.equal(effect?.args_json, null);
    const { receipt } = await m.holdStatus(String(effect!.operation_id));
    assert.equal(receipt?.plan_ids?.length, 1);
    const pid = receipt!.plan_ids![0]!;
    storedPlans.set(scenario, pid);
    const recorded = scenario === 'mismatch' ? { ...args, text: '不匹配的正文' } : input;
    const messages = [{ role: 'assistant', content: '', tool_calls: [
      { id: callId, type: 'function', function: { name, arguments: JSON.stringify(recorded) } },
    ] }];
    if (scenario === 'corrected') {
      db.prepare(`INSERT INTO provider_requests(id,window_id,turn_id,purpose,seen_manifest_json,payload_json,created_at)
                  VALUES(?,?,?,'chat','[]',?,datetime('now'))`)
        .run('request-' + scenario, windowId, turnId, JSON.stringify({ messages }));
      const detail = await m.planGet(pid, true);
      assert.ok(detail.ok);
      const [link] = detail.result.links as Array<{ link_id: string }>;
      assert.ok((await m.planMemoryCorrect({ linkId: link!.link_id, correctionAction: 'remove_wrong_binding', operationId: 'historical-unlink' })).ok);
    } else {
      trajectory.init(windowId, messages, []);
    }
  }

  // Simulate the migration's unknown column on real rows. No test code supplies the M hash.
  const mariposaDb = path.join(mRoot, 'runtime/formal/mariposa.sqlite3');
  const mDb = new DatabaseSync(mariposaDb);
  t.after(() => mDb.close());
  const reset = mDb.prepare("UPDATE plans SET origin_trigger='unknown' WHERE id=?");
  const origin = mDb.prepare('SELECT origin_trigger FROM plans WHERE id=?');
  for (const id of storedPlans.values()) reset.run(id);
  const opts = { estomagoDb: path.join(root, 'data/chat.sqlite3'), mariposaDb };
  const dry = auditAndBackfillOriginTriggers(opts);
  assert.equal(dry.mariposa_plans!.applied, 0);
  for (const id of storedPlans.values()) assert.equal(origin.get(id)!.origin_trigger, 'unknown');
  assert.equal(auditAndBackfillOriginTriggers({ ...opts, apply: true }).mariposa_plans!.applied, 3);
  for (const [scenario, id] of storedPlans) {
    const expected = ['linked', 'mismatch'].includes(scenario) ? 'unknown' : 'chat';
    assert.equal(origin.get(id)!.origin_trigger, expected, scenario);
  }
  assert.equal(auditAndBackfillOriginTriggers({ ...opts, apply: true }).mariposa_plans!.applied, 0);
});

test('同一 HTTP 回合后续卡面按当前源许可投影，真实交付账本不重复结算', {skip:!CAN_RUN_CROSS_REPO}, async()=>{
  const reader=new MariposaClient({baseUrl:mBase,credentialEnv:'CROSS_M_TOKEN'});
  const sources=new Map<string,{revision:number;body:string}>();
  for(let i=0;i<12;i++) {
    const body='合成同回合正文 '+i;
    const created=await reader.diaryWrite('create',{original_title:'同回合验证',text:body},'same-round-seed-'+i,true);
    assert.ok(created.ok);sources.set(String(created.result.memory_id),{revision:1,body});
  }
  for(const change of ['unchanged','edit','delete','late-edit'] as const) {
    const root=tempRoot('card-replay-dispatch-');writeApprovedIdentity(root);
    const originalFetch=globalThis.fetch;
    let local:Host|undefined,target='',marker='',firstRequest='',released=false,modified=false,lateRead=false,acquires=0;
    const id='draw-replay-'+change,other='read-replay-'+change;
    const wire:Array<{card:string;other:boolean}>=[];
    const edit=async()=>{
      const entry=sources.get(target)!;const replacement='修订合成正文 '+change;
      const out=await reader.diaryWrite('update',{memory_id:target,expected_version:entry.revision,text:replacement},id+'-edit',true);
      assert.ok(out.ok);sources.set(target,{revision:entry.revision+1,body:replacement});modified=true;
    };
    try {
      const runner=new OpenRouterRunner({providerOnly:['anthropic'],allowFallbacks:false,requireParameters:true,retryMax:0},async payload=>{
        const messages=payload.messages as Array<any>;
        const frame=messages.find(m=>m.tool_call_id===id),more=messages.some(m=>m.tool_call_id===other);
        wire.push({card:JSON.stringify(frame?.content??''),other:more});
        if(!frame) {
          // Fix the isolated deck from real published objects; the production
          // claim/read/acquire/dispatch chain remains intact.
          const active=local!.db.prepare("SELECT id FROM turns WHERE state='running' ORDER BY rowid DESC LIMIT 1").get();
          const refs=[...sources].slice(0,10).map(([memoryId,value]):HeartbeatSource=>({kind:'diary',namespace:'mariposa',id:memoryId,
            identity:'mariposa:diary:'+memoryId,revision:value.revision,permissionScope:'primary'}));
          assert.equal(new HeartbeatCards(local!.db).beginChat({turnId:String(active?.id),conversationId:'primary',
            businessDate:heartbeatBusinessDate(),candidates:refs})?.mode,'draw');
        }
        const tool=(callId:string,name:string,args:object)=>({tool_calls:[{index:0,id:callId,type:'function',function:{name,arguments:JSON.stringify(args)}}]});
        const delta=more?{content:'合成验证完成'}:frame?tool(other,'diary_read',{action:'list',author:'qiaosheng',include_read:true}):tool(id,'heartbeat_draw',{card_number:1});
        return {status:200,headers:new Headers(),body:Readable.from([
          'data: '+JSON.stringify({id:'card-replay-'+wire.length,choices:[{delta}]})+'\n\n',
          'data: '+JSON.stringify({choices:[{delta:{},finish_reason:more?'stop':'tool_calls'}],usage:{prompt_tokens:20,completion_tokens:3}})+'\n\n','data: [DONE]\n\n'])};
      });
      const ready=readyRuntimePatch();local=await Host.create({stateRoot:root,bind:'127.0.0.1',port:0,logDir:null,runnerOverride:runner,
        config:buildConfig({...ready,runtime:{...ready.runtime,provider:'mock',tool_schema_mode:'direct'},openrouter:{model:'anthropic/claude-fixture'},integrations:{mariposa:{base_url:mBase,credential_ref:'CROSS_M_TOKEN'}}})});
      makeFixtureToolsResident(local.db,['heartbeat_draw','diary_read']);await local.start();
      globalThis.fetch=async(input,options)=>{
        const response=await originalFetch(input,options),url=String(input);
        if(url.startsWith(mBase)&&url.includes('diary_dispatch=1')&&response.ok) {
          const args=JSON.parse(String(options?.body??'{}')).arguments;
          if(args?.action==='acquire')acquires++;
          if(!released&&args?.action==='release'&&local!.db.prepare('SELECT state FROM heartbeat_draw_operations WHERE operation_id=?').get(id)?.state==='delivered') {
            assert.equal((await response.clone().json()).data?.phase,'released');released=true;
            target=args.memory_id;marker=sources.get(target)!.body;
            firstRequest=String(local!.db.prepare('SELECT provider_request_id FROM heartbeat_draw_operations WHERE operation_id=?').get(id)?.provider_request_id);
            if(change==='edit')await edit();
            if(change==='delete') {assert.ok((await reader.diaryWrite('delete',{memory_id:target},id+'-delete',true)).ok);sources.delete(target);modified=true;}
          }
        }
        if(change==='late-edit'&&released&&!lateRead&&url.startsWith(mBase)&&url.includes('/memory.diary.get')&&!url.includes('diary_dispatch=1')&&response.ok) {
          const args=JSON.parse(String(options?.body??'{}')).arguments;
          if(args?.memory_id===target&&!args.mark_read) {lateRead=true;await edit();}
        }
        return response;
      };
      const input=local.messages.submitUserMessageWithTurn({conversationId:'primary',content:'抽卡后读日记目录',clientMessageId:id});
      local.supervisor.enqueue(input.turnId);await local.supervisor.waitIdle();
      assert.ok(released&&marker&&firstRequest);
      const stored=local.db.prepare('SELECT state,provider_request_id,delivered_at FROM heartbeat_draw_operations WHERE operation_id=?').get(id);
      assert.equal(stored?.state,'delivered');assert.equal(stored?.provider_request_id,firstRequest);assert.ok(stored?.delivered_at);
      assert.ok(wire[1]?.card.includes(marker));
      if(change==='late-edit') {assert.ok(lateRead&&modified);assert.equal(wire.length,2);}
      else {
        assert.equal(wire.length,3);assert.ok(wire[2]?.other);
        if(change==='unchanged') {assert.ok(wire[2]?.card.includes(marker));assert.equal(acquires,2);}
        else {assert.ok(modified);assert.ok(wire[2]?.card.includes('heartbeat_card_reference'));assert.ok(!wire[2]?.card.includes(marker));}
      }
    } finally {globalThis.fetch=originalFetch;await local?.stop();fs.rmSync(root,{recursive:true,force:true});}
  }
});

test('公开星启用后的精确动作时间与五分钟门槛', {skip:!CAN_RUN_CROSS_REPO},async t=>{
  const {db,root}=makeDb();t.after(()=>{db.close();fs.rmSync(root,{recursive:true,force:true});});
  const ws=new WishstarClient({enabled:true,base_url:sBase,web_url:sBase,readonly_token_env:'CROSS_S_RO_TOKEN',jiaming_token_env:'CROSS_S_JM_TOKEN',qiaosheng_token_env:'CROSS_S_QS_TOKEN',upcoming_days:3});
  const started=Date.parse(String(db.prepare('SELECT started_at FROM partner_activity_start').get()?.started_at));
  await new Promise(r=>setTimeout(r,3));const before=Date.now();
  const result=await ws.forward('POST','/api/stars',{content:'合成时钟',visibility:'visible'},'precise-clock-create');
  assert.equal(result.status,200);
  const event=(await ws.partnerActivity(true,null,AbortSignal.timeout(2000))).body.items.find((row:any)=>row.star_id===result.body.id);
  const stamp=Date.parse(event.created_at);assert.ok(before>=started&&stamp>=before);
  const store=new PartnerActivity(db,activitySources(db,{stars:ws}));const key='star:'+event.id;
  t.mock.timers.enable({apis:['Date'],now:stamp+299999});
  assert.equal((await store.read('qiaosheng')).rows.some(r=>r.key===key),false);
  t.mock.timers.setTime(stamp+300000);
  const eligible=(await store.read('qiaosheng')).rows.find(r=>r.key===key);
  assert.ok(eligible?.hintPending);
  assert.equal(db.prepare('SELECT notice_policy FROM partner_activity_delivery WHERE viewer=? AND item_key=?').get('qiaosheng',key)?.notice_policy,'normal');
});

test('实际模型请求：共享星目录仅按整条显式翻页，原工具和 tool_invoke 共用合同', {skip:!CAN_RUN_CROSS_REPO},async t=>{
  const auth={Authorization:'Bearer '+S_QS_TOKEN,'Content-Type':'application/json'};
  const make=async(i:number)=>{
    const res=await fetch(sBase+'/api/stars',{method:'POST',headers:{...auth,'Idempotency-Key':'model-list-star-'+i},
      body:JSON.stringify({content:'分页实测 '+i+' '+'星'.repeat(1850),visibility:'visible'})});
    assert.equal(res.status,200,await res.clone().text());return await res.json() as {id:string;content:string};
  };
  const created=await Promise.all(Array.from({length:7},(_,i)=>make(i)));
  const all=await fetch(sBase+'/api/stars/shared',{headers:{Authorization:'Bearer '+S_JM_TOKEN}});
  const expected=(await all.json()).items as {id:string;content:string}[];
  const root=tempRoot('model-list-real-wire-');writeApprovedIdentity(root);
  type Wire = {role:string;tool_call_id?:string;content:unknown};
  const pages:Record<string,any>[]=[];const accepted=new Set<string>();
  let sawSchema=false;let sends=0;
  const runner=new OpenRouterRunner({providerOnly:['anthropic'],allowFallbacks:false,requireParameters:true,retryMax:0},async payload=>{
    sends++;
    const wire=payload.messages as Wire[];
    const catalog=payload.tools as Array<{function:{name:string;parameters:{properties?:Record<string,unknown>}}}>;
    sawSchema ||= catalog.some(spec=>spec.function.name==='wishstar_read'&&!!spec.function.parameters.properties?.page_cursor);
    for(const row of wire) if(row.tool_call_id?.startsWith('page-wire-')&&!accepted.has(row.tool_call_id)){
      accepted.add(row.tool_call_id);pages.push(JSON.parse(String(row.content)));
    }
    let call:{name:string;args:object}|null;
    if(!pages.length)call={name:'wishstar_read',args:{what:'shared'}};
    else if(pages.at(-1)!.next_list_page){
      const next=pages.at(-1)!.next_list_page;
      // Pure delivered direct windows may activate a native name; concurrent
      // fixed-direct work exposes tool_invoke. Both use the same continuation.
      call=catalog.some(spec=>spec.function.name==='tool_invoke')
        ? {name:'tool_invoke',args:next}:{name:next.name,args:next.arguments};
    }else call=null;
    assert.ok(sends<=9,'explicit page iteration converged');
    const delta=call?{tool_calls:[{index:0,id:'page-wire-'+sends,type:'function',
      function:{name:call.name,arguments:JSON.stringify(call.args)}}]}:{content:'分页验证完毕'};
    return {status:200,headers:new Headers(),body:Readable.from([
      'data: '+JSON.stringify({id:'page-fixture-'+sends,choices:[{delta}]})+'\n\n',
      'data: '+JSON.stringify({choices:[{delta:{},finish_reason:call?'tool_calls':'stop'}],usage:{prompt_tokens:100,completion_tokens:5,total_tokens:105}})+'\n\n',
      'data: [DONE]\n\n',
    ])};
  });
  const ready=readyRuntimePatch();
  const local=await Host.create({stateRoot:root,logDir:null,bind:'127.0.0.1',port:0,runnerOverride:runner,
    config:buildConfig({...ready,runtime:{...ready.runtime,provider:'mock',tool_schema_mode:'direct'},openrouter:{model:'anthropic/claude-fixture'},
      wishstar:{enabled:true,base_url:sBase,web_url:sBase,readonly_token_env:'CROSS_S_RO_TOKEN',jiaming_token_env:'CROSS_S_JM_TOKEN',qiaosheng_token_env:'CROSS_S_QS_TOKEN',upcoming_days:3}})});
  t.after(async()=>{await local.stop();fs.rmSync(root,{recursive:true,force:true});});
  makeFixtureToolsResident(local.db,['wishstar_read']);
  const turn=local.messages.submitUserMessageWithTurn({conversationId:'primary',content:'分页读取合成共享星',clientMessageId:'model-list-wire'});
  local.supervisor.enqueue(turn.turnId);await local.supervisor.waitIdle();
  assert.equal(local.db.prepare('SELECT state FROM turns WHERE id=?').get(turn.turnId)?.state,'completed');
  assert.ok(sawSchema&&pages.length>=2&&sends===pages.length+1);
  assert.ok(pages.every(page=>Array.isArray(page.items)&&Buffer.byteLength(JSON.stringify(page),'utf8')<=24576));
  const picked=pages.flatMap(page=>page.items.map((item:any)=>({id:item.id,content:item.content})));
  assert.deepEqual(picked,expected.map(item=>({id:item.id,content:item.content})));
  assert.equal(new Set(picked.map(item=>item.id)).size,expected.length);
  await verifyNativeModelList(sBase,picked);

  // Same real projection through the deferred path: changed source makes the
  // outstanding cursor stale instead of serving cached old text.
  const {db,root:dbRoot}=makeDb();t.after(()=>{db.close();fs.rmSync(dbRoot,{recursive:true,force:true});});
  const ws=new WishstarClient({enabled:true,base_url:sBase,web_url:sBase,readonly_token_env:'CROSS_S_RO_TOKEN',jiaming_token_env:'CROSS_S_JM_TOKEN',qiaosheng_token_env:'CROSS_S_QS_TOKEN',upcoming_days:3});
  const {tools,registry}=assembleTestTools({db,wishstar:ws});
  const roomId='page-room',windowId='page-deferred';
  db.prepare("INSERT INTO conversations(id,created_at) VALUES(?,datetime('now'))").run(roomId);
  db.prepare("INSERT INTO windows(id,conversation_id,status,created_at,updated_at) VALUES(?,?,'ACTIVE','now','now')").run(windowId,roomId);
  freezeWindowTools(db,windowId,registry.currentCatalog(),'deferred');
  const ctx={roomId,windowId,turnId:null,requestId:'page-d',toolCallId:'page-d-one',activeReviewId:null,purpose:'chat' as const,seenSequence:0,seenMessages:[]};
  const first=await tools.execute('tool_invoke',{name:'wishstar_read',arguments:{what:'shared'}},ctx);
  assert.ok(first.ok&&first.output.next_list_page);
  const edited=await fetch(sBase+'/api/stars/'+created[0]!.id,{method:'PATCH',headers:auth,body:JSON.stringify({content:'改稿后正文'})});
  assert.equal(edited.status,200);
  const stale=await tools.execute('tool_invoke',first.output.next_list_page,ctx);
  assert.equal(stale.ok,false);assert.equal(stale.output.error_code,'MODEL_LIST_CURSOR_STALE');
  const target=created[1]!.id;
  const responses:{id:string;text:string}[]=[];
  for(let i=0;i<12;i++){
    const res=await fetch(sBase+'/api/stars/'+target+'/responses',{method:'POST',headers:{...auth,'Idempotency-Key':'model-list-response-'+i},
      body:JSON.stringify({type:'text',text:'第'+i+'条'+'\u0001'.repeat(980)})});
    assert.equal(res.status,200,await res.clone().text());responses.push(await res.json());
  }
  const received:{id:string;text:string}[]=[];
  let details=await tools.execute('tool_invoke',{name:'wishstar_read',arguments:{what:'shared',star_id:target}},ctx);
  let responsePages=0;
  while(true){
    assert.ok(details.ok,JSON.stringify(details.output).slice(0,300));
    received.push(...details.output.responses.map((r:any)=>({id:r.id,text:r.text})));
    responsePages++;
    if(!details.output.next_list_page)break;
    details=await tools.execute('tool_invoke',details.output.next_list_page,ctx);
  }
  assert.ok(responsePages>1);
  assert.deepEqual(received,responses.map(r=>({id:r.id,text:r.text})));
  console.log("OBS model-list",JSON.stringify({pages:pages.length,source:expected.length,visible:picked.length,explicitCalls:sends-1,
    stale:stale.output.error_code,responsePages,responseItems:received.length}));
});
