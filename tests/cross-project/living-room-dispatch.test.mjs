import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { Host } from '../../apps/host/src/app-context.ts';
import { buildConfig } from '../../apps/host/src/config/schema.ts';
import { OpenRouterRunner } from '../../apps/host/src/runtime/runner-openrouter.ts';
import { lastCacheEvidence } from '../../apps/host/src/runtime/cache-observation.ts';
import { makeFixtureToolsResident, readyRuntimePatch, tempRoot, writeApprovedIdentity } from '../helpers.ts';

const usage = { prompt_tokens: 2000, completion_tokens: 4, prompt_tokens_details: { cached_tokens: 1500, cache_write_tokens: 500 }, cost: 0.001 };
const marker = '合成客厅旧卡面';
const zashideleRepo = process.env.ZASHIDELE_TEST_REPO ?? path.resolve(import.meta.dirname, '../../../Zashidele');
const loadSource = name => import(pathToFileURL(path.join(zashideleRepo, 'src', name + '.js')));

for (const order of ['web-withdraw-first', 'mcp-withdraw-first', 'permit-first', 'release-restart', 'disable', 'cancel', 'disable-after-handoff']) {
  test(`Zashidele → real Host wire (${order})`, { timeout: 15000 }, async t => {
    assert.equal(process.env.ESTOMAGO_TEST_MODE, '1');
    t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-02T13:00:00+08:00')});
    const [{ AppService }, { Catalog }, { Sessions }, { startProductionRuntime }] =
      await Promise.all(['app-service', 'catalog', 'sessions', 'runtime'].map(loadSource));
    const stopBeforeSend = order === 'disable' || order === 'cancel';
    const permitFirst = order === 'permit-first' || order === 'release-restart' || order === 'disable-after-handoff' || stopBeforeSend;
    let blockRelease = order === 'release-restart';
    const root = tempRoot('living-dispatch-wire-');
    const feedRoot = path.join(root, 'source');
    const estRoot = path.join(root, 'est');
    fs.mkdirSync(feedRoot);
    fs.mkdirSync(estRoot);
    const catalogFile = path.join(feedRoot, 'catalog.json');
    const seed = new AppService({ catalog: new Catalog(catalogFile), sessions: new Sessions() });
    const owner = seed.bootstrap({ email: 'owner@example.test', displayName: '合成主人', password: 'test fixture password' });
    const reader = seed.createAi(owner, { productFamily: 'GPT', displayName: '合成读者' });
    const writer = seed.createAi(owner, { productFamily: 'Claude', displayName: '合成作者' });
    const token = randomBytes(32).toString('base64url');
    process.env.EST_ROOM_DISPATCH_SERVICE = token;
    process.env.EST_ROOM_DISPATCH_AI = reader.token;

    const source = await startProductionRuntime({ config: {
      host: '127.0.0.1', port: 0, archiveDir: path.join(feedRoot, 'archives'), catalogFile,
      feedFile: path.join(feedRoot, 'feed.json'), estomagoFeed: { readerId: owner.id, tokenDigest: createHash('sha256').update(token).digest('hex') },
    }, installSignalHandlers: false, log() {} });
    let host;
    const fetchClient = globalThis.fetch;
    let proceed;
    const gate = new Promise(resolve => { proceed = resolve; });
    let reached;
    const paused = new Promise(resolve => { reached = resolve; });
    t.after(async () => {
      proceed();
      await host?.stop();
      await source.shutdown();
      globalThis.fetch = fetchClient;
      delete process.env.EST_ROOM_DISPATCH_SERVICE;
      delete process.env.EST_ROOM_DISPATCH_AI;
      fs.rmSync(root, { recursive: true, force: true });
    });
    const base = 'http://127.0.0.1:' + source.server.address().port;
    const session = source.appService.sessions.create(owner.id);
    const sessionHeaders = { cookie: 'zashidele_session=' + session.raw, 'x-zashidele-csrf': session.csrf };
    const writeSource = async (endpoint, body, headers, method = 'POST') => {
      const result = await fetchClient(base + endpoint, { method, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
      return { status: result.status, body: await result.json() };
    };
    const mcp = (binding, name, args) => writeSource('/mcp/' + binding.token,
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
      { 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'tools/call', 'mcp-name': name });
    const author = order === 'mcp-withdraw-first' ? writer : null;
    const makePost = async text => author
      ? (await mcp(author, 'publish_social_post', { text, scope: 'everyone' })).body.result.structuredContent.entry
      : (await writeSource('/api/feed', { text, scope: 'everyone' }, sessionHeaders)).body.entry;
    const post = await makePost(marker);
    for (let index = 0; index < 9; index++) await makePost('合成公开候选 ' + index);
    const withdraw = async () => author
      ? mcp(author, 'set_social_post_visibility', { id: post.id, scope: 'self' })
      : writeSource('/api/feed/' + post.id, { scope: 'self' }, sessionHeaders, 'PATCH');
    const drawId = 'zashidele-wire-draw';
    let pausedOnce = false;
    globalThis.fetch = async (url, init) => {
      if (blockRelease && String(url) === base + '/api/integrations/estomago/moment-dispatch' &&
          JSON.parse(String(init?.body ?? '{}')).action === 'release') throw new Error('simulated disconnect before permit release');
      const response = await fetchClient(url, init);
      if (pausedOnce || init?.method !== 'POST' || !String(url).startsWith(base)) return response;
      const sent = JSON.parse(String(init.body ?? '{}'));
      const target = permitFirst
        ? sent.action === 'acquire' && sent.entryId === post.id
        : sent.params?.name === 'get_social_post' && sent.params.arguments.id === post.id &&
          host?.db.prepare('SELECT state FROM heartbeat_draw_operations WHERE operation_id=?').get(drawId)?.state === 'prepared';
      if (target) {
        assert.equal(response.status, 200);
        const dto = await response.clone().json();
        if (permitFirst) assert.equal(dto.state, 'active');
        else assert.equal(dto.result.structuredContent.text, marker);
        pausedOnce = true;
        reached();
        await gate;
      }
      return response;
    };

    const wire = [];let disableStatus=0;const afterDisable=[];
    const runner = new OpenRouterRunner({ providerOnly: ['anthropic'], allowFallbacks: false, requireParameters: true, retryMax: 0 },
      async payload => {
        wire.push(JSON.stringify(payload.messages));
        const heartbeat = JSON.stringify(payload.messages.findLast(message => message.role === 'user')).includes('[心跳唤醒]');
        const reveal = payload.messages.some(message => message.role === 'tool' && message.tool_call_id === drawId);
        let delta = { content: '合成普通回应' };
        if(order==='disable-after-handoff') {
          if(disableStatus===200)afterDisable.push({card:JSON.stringify(payload.messages.find(m=>m.tool_call_id===drawId)?.content),
            more:payload.messages.some(m=>m.tool_call_id==='same-round-following-tool')});
          if(heartbeat&&reveal&&!disableStatus) {
            const changed=await hostWrite('/background/settings','PUT',{keepwarm:{include_living_room:false}},'after-handoff-off',1);
            disableStatus=changed.status;assert.equal(disableStatus,200);
            const number=host.db.prepare('SELECT card_number FROM heartbeat_draw_operations WHERE operation_id=?').get(drawId).card_number;
            delta={tool_calls:[{index:0,id:'same-round-following-tool',type:'function',function:{name:'heartbeat_draw',arguments:JSON.stringify({card_number:number})}}]};
          }
        }
        if (heartbeat && !reveal) {
          const card = host.db.prepare("SELECT card_number FROM heartbeat_cards WHERE source_kind='ext:living-room' AND source_identity=?")
            .get('zashidele:moment:' + post.id);
          assert.ok(card, 'the live AI feed admitted the source');
          delta = { tool_calls: [{ index: 0, id: drawId, type: 'function', function: { name: 'heartbeat_draw',
            arguments: JSON.stringify({ card_number: card.card_number }) } }] };
        }
        return { status: 200, headers: new Headers(), body: Readable.from([
          `data: ${JSON.stringify({ id: 'reply-' + wire.length, choices: [{ delta }] })}\n\n`,
          `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: delta.tool_calls ? 'tool_calls' : 'stop' }], usage })}\n\n`,
          'data: [DONE]\n\n',
        ]) };
      });
    writeApprovedIdentity(estRoot);
    const ready = readyRuntimePatch();
    const config = buildConfig({ ...ready, runtime: { ...ready.runtime, provider: 'mock', tool_schema_mode: 'direct' },
      openrouter: { model: 'anthropic/claude-living-dispatch-fixture' },
      integrations: { zashidele: { base_url: base, credential_ref: 'EST_ROOM_DISPATCH_SERVICE',
        ai_id: reader.ai.id, ai_credential_ref: 'EST_ROOM_DISPATCH_AI' } },
      background: { keepwarm: { sleep_window: { enabled: false } } },
    });
    host = await Host.create({ stateRoot: estRoot, config, logDir: null, bind: '127.0.0.1', port: 0, runnerOverride: runner });
    makeFixtureToolsResident(host.db, ['heartbeat_draw', 'background_complete']);
    await host.start();
    const hostCredential = fs.readFileSync(path.join(estRoot, 'config/auth.token'), 'utf8').trim();
    const hostWrite = (route, method, data, key, revision = 0) => {
      const estBase = 'http://127.0.0.1:' + host.port;
      return fetchClient(estBase + '/api/v1' + route, { method,
        headers: { Authorization: 'Bearer ' + hostCredential, Origin: estBase, 'Content-Type': 'application/json',
          'Idempotency-Key': key, 'If-Match': '"'+revision+'"' }, body: JSON.stringify(data) });
    };
    const settings = await hostWrite('/background/settings', 'PUT',
      { keepwarm: { enabled: true, include_living_room: true, daily_cost_cap_usd: 5 } }, 'set-keepwarm');
    assert.equal(settings.status, 200);
    host.db.prepare("INSERT INTO runtime_settings(key,value,updated_at) VALUES('or_model_price',?,?)")
      .run(JSON.stringify({ input_micro_per_token: 0.000003, output_micro_per_token: 0.000015 }), new Date().toISOString());
    const input = await hostWrite('/conversations/primary/messages', 'POST', { content: '建立测试窗', client_message_id: 'open-window' }, 'open-window');
    assert.ok(input.ok);
    await host.supervisor.waitIdle();
    const evidence = lastCacheEvidence(host.db, host.windows.activeWindow('primary').id);
    const activity = host.db.prepare("SELECT last_real_activity_at FROM conversation_activity WHERE conversation_id='primary'").get();
    const due = Math.max(Date.parse(evidence.startedAt), Date.parse(activity.last_real_activity_at)) + 3_000_001;
    t.mock.timers.setTime(due);
    host.scheduler.d.now = () => due;
    host.supervisor.d.now = () => due;
    const run = host.scheduler.tick();
    await Promise.race([paused, run.then(() => { throw new Error('did not reach final source response'); })]);
    const op = host.db.prepare('SELECT run_id, card_number FROM heartbeat_draw_operations WHERE operation_id=?').get(drawId);
    if (order === 'disable') {
      assert.ok((await hostWrite('/background/settings', 'PUT', { keepwarm: { include_living_room: false } }, 'room-off', 1)).ok);
    } else if (order === 'cancel') {
      const stop = await hostWrite('/background/runs/' + op.run_id + '/stop', 'POST', {}, 'stop-run');
      assert.equal((await stop.json()).state, 'cancelling');
    } else {
      const result = await withdraw();
      if (permitFirst) {
        assert.equal(result.status, 409);
        assert.equal(result.body.error.code, 'SOCIAL_POST_DISPATCH_PENDING');
      } else if (author) assert.equal(result.body.result.structuredContent.entry.scope, 'self');
      else assert.equal(result.body.entry.scope, 'self');
    }
    proceed();
    await run;
    await host.supervisor.waitIdle();
    const drawState = host.db.prepare('SELECT state FROM heartbeat_draw_operations WHERE operation_id=?').get(drawId).state;
    const releaseState = currentHost => currentHost.db.prepare("SELECT state FROM outbox WHERE target='zashidele.heartbeat_moment_dispatch'").get()?.state;
    if (order === 'release-restart') {
      assert.equal(releaseState(host), 'pending');
      assert.equal((await withdraw()).status, 409);
      await host.stop();
      blockRelease = false;
      t.mock.timers.tick(61_000);
      host = await Host.create({ stateRoot: estRoot, config, logDir: null, bind: '127.0.0.1', port: 0, runnerOverride: runner });
      await host.start();
      await host.heartbeat.recoverDiaryReads();
    }
    assert.equal(releaseState(host), 'acked');
    if (order === 'disable-after-handoff') {
      assert.equal(disableStatus,200);assert.equal(drawState,'delivered');
      assert.ok(afterDisable.some(v=>v.more));
      assert.ok(afterDisable.every(v=>v.card.includes('heartbeat_card_reference')&&!v.card.includes(marker)));
      assert.equal(wire.filter(request=>request.includes(marker)).length,1);
    } else if (stopBeforeSend) {
      assert.equal(drawState, 'not_dispatched');
      assert.ok(wire.every(request => !request.includes(marker)));
      if (order === 'cancel') {
        assert.equal(host.db.prepare('SELECT state FROM background_runs WHERE id=?').get(op.run_id).state, 'cancelled');
      } else {
        assert.ok((await hostWrite('/background/settings', 'PUT', { keepwarm: { include_living_room: true } }, 'room-on', 2)).ok);
        assert.ok(host.heartbeat.status('primary').available_numbers.includes(op.card_number));
      }
      assert.equal((await withdraw()).body.entry.scope, 'self');
    } else if (permitFirst) {
      assert.equal(wire.filter(request => request.includes(marker)).length, 1);
      assert.equal(drawState, 'delivered');
      assert.equal((await withdraw()).body.entry.scope, 'self');
      const oldRequests = wire.length;
      const following = await hostWrite('/conversations/primary/messages', 'POST',
        { content: '撤回后的测试回合', client_message_id: 'after-withdraw' }, 'after-withdraw');
      assert.ok(following.ok);
      await host.supervisor.waitIdle();
      assert.ok(wire.length > oldRequests, 'the following chat reached the transport');
      assert.ok(wire.slice(oldRequests).every(request => !request.includes(marker)));
      const window = host.windows.activeWindow('primary');
      const stored = host.db.prepare('SELECT messages_json FROM window_trajectories WHERE window_id=?').get(window.id);
      assert.ok(stored && !stored.messages_json.includes(marker));
    } else {
      assert.ok(wire.every(request => !request.includes(marker)));
      assert.equal(drawState, 'rejected');
    }
  });
}
