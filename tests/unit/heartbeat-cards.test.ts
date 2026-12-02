import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { migrate } from '../../apps/host/src/db/migrations.ts';
import { HeartbeatCards, DIARY_READ_TARGET, type HeartbeatSource } from '../../apps/host/src/modules/heartbeat/service.ts';
import { HeartbeatRuntime } from '../../apps/host/src/modules/heartbeat/runtime.ts';
import { sha256Hex } from '../../apps/host/src/util/id.ts';

const DAY = '2026-11-20';
const NEXT_DAY = '2026-11-21';
const AT = '2026-11-20T01:00:00.000Z';
const SOURCES = Array.from({ length: 10 }, (_, index): HeartbeatSource => ({
  kind: 'archive', namespace: 'estomago', id: `archive-${index + 1}`, revision: 2,
  identity: `archive:${index + 1}`, permissionScope: 'primary',
}));

function fixture(t: TestContext, upTo?: number) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('PRAGMA foreign_keys=ON');
  migrate(db, sha256Hex, upTo);
  db.prepare('INSERT INTO conversations(id,created_at) VALUES(?,?)').run('primary', AT);
  db.prepare("INSERT INTO windows(id,conversation_id,status,created_at,updated_at) VALUES('window','primary','ACTIVE',?,?)")
    .run(AT, AT);
  let now = Date.parse(AT);
  const cards = new HeartbeatCards(db, () => now);
  const run = (runId: string) => db.prepare(`
    INSERT INTO background_runs(id,task_id,conversation_id,actor_id,kind,task_revision,occurrence_key,state,created_at,updated_at)
    VALUES(?,'heartbeat','primary','jiaming','keepwarm',1,?,'running',?,?)
  `).run(runId, runId, AT, AT);
  const end = (runId: string) => {
    db.prepare("UPDATE background_runs SET state='completed' WHERE id=?").run(runId);
    cards.closeRun(runId);
  };
  const request = (runId: string, operationId: string, id: string) => {
    const at = new Date(now).toISOString();
    const content = JSON.stringify({ heartbeat_card: { operation_id: operationId } });
    const payload = JSON.stringify({ messages: [{ role: 'tool', tool_call_id: operationId, content }] });
    db.prepare(`
      INSERT INTO provider_requests(id,window_id,purpose,seen_manifest_json,payload_json,background_run_id,dispatch_started_at,created_at)
      VALUES(?,'window','cache_keepalive','[]',?,?,?,?)
    `).run(id, payload, runId, at, at);
    return () => db.prepare('UPDATE provider_requests SET sent_at=? WHERE id=?').run(at, id);
  };
  const prepare = (runId: string, cardNumber: number, operationId = 'draw') => {
    const operation = { runId, operationId };
    assert.equal(cards.claim({ ...operation, cardNumber }).status, 'claimed');
    assert.equal(cards.recordSource({ ...operation, result: 'ready' }).status, 'prepared');
    return operation;
  };
  const deliver = (runId: string, cardNumber: number) => {
    const op = prepare(runId, cardNumber);
    const providerRequestId = `request-${runId}`;
    const markSent = request(runId, op.operationId, providerRequestId);
    assert.equal(cards.startDispatch({ ...op, providerRequestId }), true);
    markSent();
    assert.equal(cards.recordDelivery({ ...op, outcome: 'delivered', providerRequestId }), true);
  };
  return { db, cards, run, end, request, prepare, deliver, advanceDays: (days: number) => { now += days * 86_400_000; } };
}

test('freezes a complete daily deck and changes to exhausted mode only on a later heartbeat', t => {
  const { cards, run, end, deliver } = fixture(t);
  run('short');
  assert.equal(cards.begin({ runId: 'short', businessDate: DAY, candidates: SOURCES.slice(0, 9) })?.mode, 'unprepared');
  assert.equal(cards.getDeck('primary', DAY), null);
  assert.equal(cards.begin({ runId: 'short', businessDate: DAY, candidates: SOURCES })?.mode, 'unprepared');
  end('short');
  run('duplicate');
  assert.equal(cards.begin({ runId: 'duplicate', businessDate: DAY, candidates: [...SOURCES.slice(0, 9), SOURCES[0]!] })?.mode, 'unprepared');
  end('duplicate');

  for (let cardNumber = 1; cardNumber <= 10; cardNumber++) {
    const runId = `run-${cardNumber}`;
    run(runId);
    const result = cards.begin({ runId, businessDate: DAY, candidates: cardNumber === 1 ? SOURCES : [...SOURCES].reverse() });
    assert.equal(result?.mode, 'draw');
    deliver(runId, cardNumber);
    const replay = cards.claim({ runId, operationId: 'draw', cardNumber });
    assert.equal(replay.status, 'delivered');
    if (replay.status !== 'delivered') assert.fail();
    assert.equal(replay.source.id, `archive-${cardNumber}`);
    assert.equal(cards.claim({ runId, operationId: 'draw', cardNumber: 99 }).status, 'operation_conflict');
    assert.equal(cards.claim({ runId, operationId: 'separate', cardNumber: 1 }).status, 'already_started');
    assert.equal(cards.begin({ runId, businessDate: NEXT_DAY })?.mode, 'draw');
    end(runId);
  }

  assert.deepEqual(cards.getDeck('primary', DAY)?.deliveredNumbers, [1,2,3,4,5,6,7,8,9,10]);
  run('keepwarm');
  assert.equal(cards.begin({ runId: 'keepwarm', businessDate: DAY })?.mode, 'exhausted_keepwarm');
  assert.equal(cards.claim({ runId: 'keepwarm', operationId: 'draw', cardNumber: 1 }).status, 'inactive');
  end('keepwarm');
  run('next-date');
  assert.equal(cards.begin({ runId: 'next-date', businessDate: NEXT_DAY, candidates: SOURCES })?.mode, 'unprepared');
});

test('withheld and unknown results do not consume; an unknown slot cannot turn zero available cards into exhaustion', t => {
  const { db, cards, run, end, request, prepare, deliver, advanceDays } = fixture(t);
  run('undispatched');
  cards.begin({ runId: 'undispatched', businessDate: DAY, candidates: SOURCES });
  const undispatched = prepare('undispatched', 1);
  request('undispatched', undispatched.operationId, 'withheld')();
  db.prepare('UPDATE provider_requests SET payload_wire_json=? WHERE id=?')
    .run(JSON.stringify({ messages: [{ role: 'tool', tool_call_id: undispatched.operationId,
      content: '{"error_code":"TOOL_RESULT_NOT_DELIVERED"}' }] }), 'withheld');
  assert.equal(cards.startDispatch({ ...undispatched, providerRequestId: 'withheld' }), false);
  assert.equal(cards.recordDelivery({ ...undispatched, outcome: 'delivered', providerRequestId: 'withheld' }), false);
  end('undispatched');
  assert.equal(cards.claim({ ...undispatched, cardNumber: 1 }).status, 'not_dispatched');
  assert.equal(cards.getDeck('primary', DAY)?.availableNumbers.includes(1), true);
  for (let number = 1; number < 10; number++) {
    const runId = `next-${number}`;
    run(runId);
    cards.begin({ runId, businessDate: DAY });
    deliver(runId, number);
    end(runId);
  }

  run('unknown');
  cards.begin({ runId: 'unknown', businessDate: DAY });
  const unknown = prepare('unknown', 10);
  request('unknown', unknown.operationId, 'unknown-request');
  assert.equal(cards.startDispatch({ ...unknown, providerRequestId: 'unknown-request' }), true);
  assert.equal(cards.recordDelivery({ ...unknown, outcome: 'delivered', providerRequestId: 'unknown-request' }), false);
  end('unknown');
  assert.equal(cards.claim({ ...unknown, cardNumber: 10 }).status, 'unknown');

  run('no-available');
  const result = cards.begin({ runId: 'no-available', businessDate: DAY });
  assert.equal(result?.mode, 'source_unavailable');
  assert.deepEqual(result?.deck?.availableNumbers, []);
  assert.equal(result?.deck?.deliveredNumbers.length, 9);
  assert.equal(result?.deck?.exhausted, false);
  assert.equal(cards.startDispatch({ ...unknown, providerRequestId: 'unknown-request' }), false);
  advanceDays(31);
  assert.equal(cards.isSourceEligible(SOURCES[9]!), false);
  assert.equal(new HeartbeatCards(db, () => Date.parse(AT) + 31 * 86_400_000).isSourceEligible(SOURCES[9]!), false);
  assert.equal(cards.isSourceEligible({ ...SOURCES[9]!, kind: 'ext:fixture', id: 'alias' }), false);
  // No negative provider receipt is available through this API. A bare
  // not-dispatched assertion cannot undo a previously unknown transport.
  assert.equal(cards.recordDelivery({ ...unknown, outcome: 'not_dispatched' }), false);
  assert.equal(cards.isSourceEligible(SOURCES[9]!), false);
  // A late, real positive receipt still settles the original operation.
  db.prepare('UPDATE provider_requests SET sent_at=? WHERE id=?').run(AT,'unknown-request');
  assert.equal(cards.recordDelivery({...unknown,outcome:'delivered',providerRequestId:'unknown-request'}),true);
  assert.equal(cards.isSourceEligible(SOURCES[9]!),true); // settled at AT, outside normal 30-day cooldown
});

test('v85 extension migration retains old frozen rows, consumed operations, foreign keys and uniqueness', t => {
  const { db, cards, run, end, deliver } = fixture(t, 84);
  run('old'); cards.begin({ runId: 'old', businessDate: DAY, candidates: SOURCES });
  deliver('old', 1); end('old');
  const before = db.prepare('SELECT * FROM heartbeat_draw_operations').all();
  migrate(db, sha256Hex);
  assert.deepEqual(db.prepare('SELECT * FROM heartbeat_draw_operations').all(), before);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(cards.getDeliveredDraw('old')?.source.id, SOURCES[0]!.id);
  run('extension');
  const candidates = SOURCES.map((source, i): HeartbeatSource => ({...source, kind: 'ext:fixture', namespace: 'fixture', identity: `fixture:${i}`}));
  assert.equal(cards.begin({ runId: 'extension', businessDate: NEXT_DAY, candidates })?.mode, 'draw');
  assert.equal(cards.claim({ runId:'extension', operationId:'fixture', cardNumber:1 }).status, 'claimed');
  assert.equal(cards.claim({ runId:'extension', operationId:'other', cardNumber:2 }).status, 'already_started');
});

test('Moments cooldown preserves the post identity and its authoritative media alias across revisions', t => {
  const { cards, run, end, deliver, advanceDays } = fixture(t);
  const mediaIdentity = `mariposa:media:${'a'.repeat(64)}`;
  const legacy: HeartbeatSource = { kind: 'moments', namespace: 'content', id: 'post', revision: 1,
    identity: mediaIdentity, permissionScope: 'primary' };
  const edited: HeartbeatSource = { ...legacy, revision: 2, identity: 'content:moments:post', mediaIdentity };
  const album: HeartbeatSource = { ...legacy, kind: 'album', id: 'entry' };
  const replacement = { ...edited, revision: 3, mediaIdentity: `mariposa:media:${'b'.repeat(64)}` };
  const independent = { ...replacement, id: 'independent', identity: 'content:moments:independent' };

  run('day-one');
  assert.equal(cards.begin({ runId: 'day-one', businessDate: DAY, candidates: [legacy, ...SOURCES.slice(1)] })?.mode, 'draw');
  deliver('day-one', 1);
  end('day-one');
  advanceDays(29);
  assert.equal(cards.isSourceEligible(edited), false);
  assert.equal(cards.isSourceEligible(replacement), false);
  assert.equal(cards.isSourceEligible(album), false);
  assert.equal(cards.isSourceEligible(independent), true);
  advanceDays(2);
  assert.ok(cards.isSourceEligible(edited) && cards.isSourceEligible(album));

  const nextEligibleDate = '2026-12-21';
  run('aliased-deck');
  assert.equal(cards.begin({ runId: 'aliased-deck', businessDate: nextEligibleDate, candidates: [edited, album, ...SOURCES.slice(2)] })?.mode, 'unprepared');
  end('aliased-deck');
  run('day-two');
  assert.equal(cards.begin({ runId: 'day-two', businessDate: nextEligibleDate, candidates: [edited, ...SOURCES.slice(1)] })?.mode, 'draw');
  deliver('day-two', 1);
  end('day-two');
  assert.deepEqual(cards.getDeliveredDraw('day-two')?.source, edited);
  assert.equal(cards.isSourceEligible(album), false);
});

test('image cards require the materialized images in the actual provider envelope', t => {
  const { db, cards, run, prepare, request } = fixture(t);
  run('photo');
  assert.equal(cards.begin({ runId: 'photo', businessDate: DAY, candidates: SOURCES })?.mode, 'draw');
  const operation = prepare('photo', 1);
  const providerRequestId = 'photo-request';
  const markSent = request('photo', operation.operationId, providerRequestId);
  const text = JSON.stringify({ heartbeat_card: { operation_id: operation.operationId, image_count: 1 } });
  const envelope = (content: unknown) => JSON.stringify({
    messages: [{ role: 'tool', tool_call_id: operation.operationId, content }],
  });
  db.prepare('UPDATE provider_requests SET payload_wire_json=? WHERE id=?')
    .run(envelope(text), providerRequestId);
  assert.equal(cards.startDispatch({ ...operation, providerRequestId }), false, 'an image reference in a text receipt is not an image');
  db.prepare('UPDATE provider_requests SET payload_wire_json=? WHERE id=?')
    .run(envelope([{ type: 'text', text }, { type: 'image', source: { type: 'base64', data_redacted: true } }]), providerRequestId);
  assert.equal(cards.startDispatch({ ...operation, providerRequestId }), true);
  markSent();
  assert.equal(cards.recordDelivery({ ...operation, outcome: 'delivered', providerRequestId }), true);
});

test('a failed source keeps the original number unavailable and correction count is stable on replay', t => {
  const { cards, run, end } = fixture(t);
  run('source-change');
  cards.begin({ runId: 'source-change', businessDate: DAY, candidates: SOURCES });
  const op = { runId: 'source-change', operationId: 'invalid-source' };
  assert.equal(cards.claim({ ...op, cardNumber: 5 }).status, 'claimed');
  assert.equal(cards.recordSource({ ...op, result: 'ready' }).status, 'prepared');
  const invalid = cards.recordSource({ ...op, result: 'invalid' });
  assert.deepEqual(invalid, { status: 'rejected', reason: 'source_invalid', remainingNumbers: [1,2,3,4,6,7,8,9,10], retryAllowed: true });
  assert.deepEqual(cards.claim({ ...op, cardNumber: 5 }), invalid);
  const second = cards.claim({ ...op, operationId: 'second', cardNumber: 5 });
  assert.deepEqual(second, invalid);
  const third = cards.claim({ ...op, operationId: 'unsupported-number', cardNumber: 0 });
  assert.deepEqual(third, { ...invalid, reason: 'corrections_exhausted', retryAllowed: false });
  assert.equal(cards.claim({ ...op, operationId: 'fourth', cardNumber: 6 }).status, 'rejected');
  end('source-change');

  run('next');
  const next = cards.begin({ runId: 'next', businessDate: DAY, candidates: [...SOURCES].reverse() });
  assert.deepEqual(next?.deck?.availableNumbers, [1,2,3,4,6,7,8,9,10]);
  const valid = cards.claim({ runId: 'next', operationId: 'sixth', cardNumber: 6 });
  assert.equal(valid.status, 'claimed');
  if (valid.status !== 'claimed') assert.fail();
  assert.equal(valid.source.id, 'archive-6');
});

test('cooldown follows source identity and only the original reserved-note response can replay', t => {
  const { cards, run, end, deliver, advanceDays } = fixture(t);
  const archive = SOURCES[1]!;
  const note: HeartbeatSource = { ...SOURCES[0]!, kind: 'reserved_note', namespace: 'content', id: 'note',
    identity: 'content:future_note:note' };
  const replay: HeartbeatSource = { ...SOURCES[2]!, kind: 'moments', namespace: 'content', id: 'original-response',
    identity: 'content:first_reserved_response:note', replay: 'first_reserved_response' };
  const candidates = [note, archive, replay, ...SOURCES.slice(3)];
  run('note');
  cards.begin({ runId: 'note', businessDate: DAY, candidates });
  assert.equal(cards.reservedNoteDeliveryStatus(note.identity), 'undelivered');
  deliver('note', 1);
  assert.equal(cards.reservedNoteDeliveryStatus(note.identity), 'delivered');
  assert.deepEqual(cards.getDeliveredDraw('note')?.source, note);
  end('note');
  run('archive');
  cards.begin({ runId: 'archive', businessDate: DAY });
  deliver('archive', 2);
  end('archive');
  run('replay');
  cards.begin({ runId: 'replay', businessDate: DAY });
  deliver('replay', 3);
  assert.equal(cards.isSourceEligible(replay), true);
  assert.equal(cards.getDeck('primary', DAY)?.availableNumbers.includes(3), false);
  assert.equal(cards.isSourceEligible({ ...replay, replay: undefined }), false);
  end('replay');
  const wrapper = { ...archive, kind: 'moments' as const, id: 'wrapped-archive', revision: 3 };
  assert.equal(cards.isSourceEligible(wrapper), false);
  assert.equal(cards.isSourceEligible({ ...note, revision: 3 }), false);
  advanceDays(31);
  assert.equal(cards.isSourceEligible(wrapper), true);
  assert.equal(cards.isSourceEligible({ ...note, revision: 3 }), false);
  assert.equal(cards.isSourceEligible({ ...replay, identity: note.identity }), false);
});

test('HTTP 续包中的同篇失败只释放本批抽卡，下一批可重选原号', async t=>{
  const {db,cards,run,prepare}=fixture(t);
  const diary:HeartbeatSource={kind:'diary',namespace:'mariposa',id:'d',identity:'mariposa:diary:d',revision:1,permissionScope:'primary'};
  run('wake');cards.begin({runId:'wake',businessDate:DAY,candidates:[diary,...SOURCES.slice(1)]});
  const first=prepare('wake',1);
  const runtime=new HeartbeatRuntime(db,null,null as never,null as never,null as never,null as never);
  const call=(id:string,name:string,args:object)=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}});
  const face=(id:string)=>({role:'tool',tool_call_id:id,content:JSON.stringify({heartbeat_card:{operation_id:id}})});
  const messages=[
    {role:'assistant',content:'',tool_calls:[call(first.operationId,'heartbeat_draw',{card_number:1}),call('read','diary_read',{action:'get',memory_id:'d'})]},
    face(first.operationId),{role:'tool',tool_call_id:'read',content:'{"error_code":"HTTP_503"}'},
  ];
  await runtime.omitSeenDiaryCards('wake','window',messages,0);
  assert.equal(JSON.parse(messages[1]!.content).error_code,'HEARTBEAT_DIARY_READ_NOT_DELIVERED');
  assert.equal(cards.getDraw(first)?.status,'not_dispatched');
  prepare('wake',1,'again');
  const offset=messages.length;
  messages.push({role:'assistant',content:'',tool_calls:[call('again','heartbeat_draw',{card_number:1})]},face('again'));
  await runtime.omitSeenDiaryCards('wake','window',messages,offset);
  assert.equal(JSON.parse(messages.at(-1)!.content).heartbeat_card.operation_id,'again');
});

test('后台日记在发送后中断，从实际发送凭据恢复标读和 30 天冷静期', t => {
  const { db, cards, run, end, prepare, request, advanceDays } = fixture(t);
  const diary: HeartbeatSource = { kind: 'diary', namespace: 'mariposa', id: 'synthetic',
    identity: 'mariposa:diary:synthetic', revision: 1, permissionScope: 'primary' };
  run('diary-interrupted');
  cards.begin({ runId: 'diary-interrupted', businessDate: DAY, candidates: [diary, ...SOURCES.slice(1)] });
  const operation = prepare('diary-interrupted', 1);
  const markSent = request('diary-interrupted', operation.operationId, 'dispatched');
  assert.equal(cards.startDispatch({ ...operation, providerRequestId: 'dispatched' }), true);
  const outbox = () => db.prepare("SELECT payload_ref,state FROM outbox WHERE target='mariposa.heartbeat_diary_read'").all();
  assert.equal(outbox().length, 0);
  markSent();
  // A host restart closes the previously dispatched operation before its live observer can run.
  end('diary-interrupted');
  assert.equal(cards.closeRun('diary-interrupted'), false);
  assert.deepEqual(outbox().map(r => [r.payload_ref, r.state]), [['synthetic', 'pending']]);
  advanceDays(30 - 1 / 86_400_000);
  assert.equal(cards.isSourceEligible({ ...diary, revision: 2 }), false);
  advanceDays(1 / 86_400_000);
  assert.equal(cards.isSourceEligible({ ...diary, revision: 2 }), true);
  assert.ok(!cards.getDeck('primary', DAY)?.availableNumbers.includes(1), '原日期号码仍已消耗');
});

test('日记标读队列：停机中断不污染退避，单飞期间新送达同轮排空', async t => {
  const { db } = fixture(t);
  const enqueue = (id: string) => db.prepare(
    "INSERT INTO outbox(id,operation_key,target,payload_ref,state,created_at,updated_at) VALUES(?,?,?,?,'pending',?,?)",
  ).run(`ob-${id}`, `jiaming:${id}`, DIARY_READ_TARGET, id, AT, AT);

  // 1) stopDiaryReads() 中断在途请求时不递增 attempt，重启后可立即恢复
  enqueue('d-shutdown');
  let started!: () => void;
  const inflight = new Promise<void>(r => { started = r; });
  const rt1 = new HeartbeatRuntime(db, null, null as any, null as any, null as any, null as any, {
    memory: {
      diaryGet: async (_id, opts) => {
        started();
        await new Promise<void>((_, reject) => {
          opts?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        });
        return { ok: false, httpStatus: 503, code: 'ABORTED' };
      },
    } as any,
  });
  const pendingFlush = rt1.recoverDiaryReads();
  await inflight;
  await rt1.stopDiaryReads();
  await pendingFlush;
  const afterAbort = db.prepare("SELECT state,attempt,updated_at FROM outbox WHERE id='ob-d-shutdown'")
    .get() as { state: string; attempt: number; updated_at: string };
  assert.equal(afterAbort.state, 'pending');
  assert.equal(afterAbort.attempt, 0);
  assert.equal(afterAbort.updated_at, AT);

  // 2) 重启后立即标读成功，且在途期间新增的第 2 条同轮排空无需等 60s
  const seen: string[] = [];
  let releaseFirst!: () => void;
  const waitFirst = new Promise<void>(r => { releaseFirst = r; });
  let firstStarted!: () => void;
  const onFirstStart = new Promise<void>(r => { firstStarted = r; });
  const rt2 = new HeartbeatRuntime(db, null, null as any, null as any, null as any, null as any, {
    memory: {
      diaryGet: async (id) => {
        seen.push(id);
        if (id === 'd-shutdown') {
          firstStarted();
          await waitFirst;
        }
        return { ok: true, httpStatus: 200, result: { memory_id: id, unread: false } };
      },
    } as any,
  });
  const drain = rt2.recoverDiaryReads();
  await onFirstStart;
  enqueue('d-concurrent');
  void rt2.recoverDiaryReads();
  releaseFirst();
  await drain;
  assert.deepEqual(seen, ['d-shutdown', 'd-concurrent']);
  const states = db.prepare("SELECT payload_ref,state FROM outbox WHERE target=? ORDER BY payload_ref")
    .all(DIARY_READ_TARGET) as Array<{ payload_ref: string; state: string }>;
  assert.deepEqual(states.map(r => [r.payload_ref, r.state]), [
    ['d-concurrent', 'acked'],
    ['d-shutdown', 'acked'],
  ]);
  await rt2.stopDiaryReads();
  for (let i = 1; i <= 11; ++i) enqueue('batch-' + String(i).padStart(2, '0'));
  const attempts: string[] = [];
  const rt3 = new HeartbeatRuntime(db, null, null as any, null as any, null as any, null as any, {
    memory: {
      diaryGet: async (id) => {
        attempts.push(id);
        return id === 'batch-11' ? { ok: true, httpStatus: 200, result: { memory_id: id, unread: false } }
          : { ok: false, httpStatus: 503, code: 'TEMPORARY' };
      },
    } as any,
  });
  await rt3.recoverDiaryReads();
  await rt3.stopDiaryReads();
  assert.equal(attempts.length, 11);
  assert.equal(new Set(attempts).size, 11);
  assert.equal(attempts.at(-1), 'batch-11');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM outbox WHERE payload_ref LIKE 'batch-%' AND state='pending' AND attempt=1").get()?.n, 10);
  assert.equal(db.prepare("SELECT state FROM outbox WHERE payload_ref='batch-11'").get()?.state, 'acked');
});
