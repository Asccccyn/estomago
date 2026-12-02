import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Host } from '../../apps/host/src/app-context.ts';
import { buildConfig } from '../../apps/host/src/config/schema.ts';
import { AntinomyClient } from '../../apps/host/src/integrations/antinomy/client.ts';
import { ClaudeSdkRunner } from '../../apps/host/src/runtime/runner-claude-sdk.ts';
import { RuntimeSettingsService } from '../../apps/host/src/runtime/runtime-settings.ts';
import { storedToolset } from '../../apps/host/src/runtime/tool-discovery.ts';
import { SubscriptionAccessRunner } from '../../apps/host/src/runtime/subscription-access.ts';
import { readyRuntimePatch, tempRoot, writeApprovedIdentity } from '../helpers.ts';
import { scriptedSdkInput } from '../helpers/sdk-query-input.ts';

const token = 'synthetic_' + 'a'.repeat(32);
const tokenRef = 'ESTOMAGO_TEST_ANTINOMY_TOKEN';
const reply = { thread_id: 'fixture-thread', in_reply_to_message_id: 'fixture-question', content: '这句我也很喜欢。' };
const remoteTool = (name: string, readOnlyHint: boolean, keys: string[] = []) => ({
  name, annotations: { readOnlyHint }, inputSchema: {
    type: 'object', properties: Object.fromEntries(keys.map(key => [key, { type: 'string' }])),
    required: keys, additionalProperties: false,
  },
});

test('共读从普通聊天的 Claude MCP 地图启用，宿主校验身份并隐藏远端参数', async t => {
  const oldToken = process.env[tokenRef];
  process.env[tokenRef] = token;
  t.after(() => { if (oldToken === undefined) delete process.env[tokenRef]; else process.env[tokenRef] = oldToken; });
  const calls: Array<{ name: string; arguments: Record<string, unknown> }> = [];
  let participant = 'owner';
  let disconnect = false;
  let latestCursor = 'cursor-one';
  const server = createServer(async (req, res) => {
    if (req.url !== '/mcp' || req.headers.authorization !== `Bearer ${token}`) return void res.writeHead(401).end();
    if (req.method === 'GET') return void res.writeHead(405).end();
    const body = [];
    for await (const chunk of req) body.push(chunk);
    const rpc = JSON.parse(Buffer.concat(body).toString());
    let result: unknown;
    if (rpc.method === 'initialize') result = {
      protocolVersion: '2025-06-18', serverInfo: { name: 'reading-nook-study', version: '1.1.0' }, capabilities: { tools: {} },
    };
    else if (rpc.method === 'notifications/initialized') return void res.writeHead(202).end();
    else if (rpc.method === 'tools/list') result = { tools: [
      remoteTool('get_active_participant', true), remoteTool('list_books', true),
      remoteTool('send_thread_message', false, [...Object.keys(reply), 'client_request_id']),
      { name: 'get_pending_user_messages', annotations: { readOnlyHint: true }, inputSchema: {
        type: 'object', properties: { notice_only: { type: 'boolean' }, limit: { type: 'integer' }, after: { type: 'string' } },
        additionalProperties: false,
      } },
      remoteTool('trash_book', false, ['book_id']),
    ] };
    else if (rpc.method === 'tools/call') {
      calls.push(rpc.params);
      const name = rpc.params.name;
      if (name === 'send_thread_message' && disconnect) return void req.socket.destroy();
      const value = name === 'get_active_participant' ? { participant_id: participant, auth_mapping_type: 'bearer_token' }
        : name === 'get_pending_user_messages' ? { last_cursor: rpc.params.arguments.after === latestCursor ? null : latestCursor, count: 1 }
        : name === 'list_books' ? { books: [{ book_id: 'fixture-book', title: '合成图书', internal: 'opaque' }] }
        : { status: 'sent', thread_id: reply.thread_id, message_id: 'fixture-message', source_channel: participant };
      result = { content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value, isError: false };
    } else return void res.writeHead(404).end();
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result }));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()); }));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const base_url = `http://127.0.0.1:${address.port}`;
  const root = tempRoot('antinomy-mcp-map-');
  writeApprovedIdentity(root);
  const ready = readyRuntimePatch();
  const config = buildConfig({ ...ready, runtime: { ...ready.runtime, tool_schema_mode: 'direct',
    provider: 'claude-agent-sdk', model: 'claude-sonnet-4-6', subscription_proxy_url: 'http://127.0.0.1:1' },
    deployment: { port: 0 }, integrations: { antinomy: { base_url, credential_ref: tokenRef } },
  });
  const host = await Host.create({ stateRoot: root, config, logDir: null, bind: '127.0.0.1', port: 0 });
  t.after(async () => { try { await host.stop(); } finally { fs.rmSync(root, { recursive: true, force: true }); } });
  let queryError: unknown;
  const query = ((input: any) => {
    const session = randomUUID();
    const iterator = (async function* () {
      try {
        assert.match(JSON.stringify(input.options.systemPrompt), /\[共读提醒\]/);
        assert.doesNotMatch(JSON.stringify(input.options.systemPrompt), /cursor-one|SYNTHETIC_BOOK_TOKEN/);
        if (!(yield* scriptedSdkInput(input, session, () => {}))) return;
        yield { type: 'stream_event', session_id: session, event: { type: 'message_start',
          message: { id: 'test-msg', model: input.options.model, usage: { input_tokens: 1, output_tokens: 0 } } } };
        const [transport, sdkTransport] = InMemoryTransport.createLinkedPair();
        const sdk = new Client({ name: 'synthetic', version: '1' });
        await input.options.mcpServers.est.instance.connect(sdkTransport);
        await sdk.connect(transport);
        const active = async () => (await sdk.listTools()).tools.map(tool => tool.name);
        const steps = [
          { name: 'tool_catalog', args: { query: '一起读书' }, verify: (o: any) => {
            assert.ok(o.tools.some((item: any) => item.name === 'reading_list_books'));
            assert.doesNotMatch(JSON.stringify(o), /tools\/call|trash_book|credential/);
          } },
          { name: 'tool_define', args: { name: 'reading_list_books' }, verify: (o: any) => assert.match(JSON.stringify(o), /reading_list_books/) },
          { name: 'reading_list_books', args: {}, verify: (o: any) => assert.deepEqual(o, { books: [{ book_id: 'fixture-book', title: '合成图书' }] }) },
          { name: 'tool_define', args: { name: 'reading_reply_thread' }, verify: (o: any) => {
            assert.match(JSON.stringify(o), /in_reply_to_message_id/);
            assert.match(JSON.stringify(o), /中文直接填汉字/);
            assert.doesNotMatch(JSON.stringify(o), /client_request_id|participant_id|credential|emotion/);
          } },
          { name: 'reading_reply_thread', args: { ...reply, participant_id: 'claude' }, verify: (o: any) => assert.equal(o.error_code, 'TOOL_ARG_UNKNOWN') },
          { name: 'reading_reply_thread', args: reply, verify: (o: any) => assert.deepEqual(o, {
            status: '已发送',
          }) },
        ];
        try {
          assert.ok(!(await active()).some(name => name.startsWith('reading_')));
          for (const [index, step] of steps.entries()) {
            const toolName = `mcp__est__${step.name}`;
            const callId = `reading-test-${index}`;
            yield { type: 'assistant', session_id: session, message: { id: `msg-${index}`,
              content: [{ type: 'tool_use', id: callId, name: toolName, input: step.args }] } };
            await input.options.hooks.PreToolUse[0].hooks[0]({ hook_event_name: 'PreToolUse', tool_name: toolName, tool_input: step.args, tool_use_id: callId });
            const result = await sdk.callTool({ name: step.name, arguments: step.args });
            const content = (result.content as Array<{ text: string }>)[0]!;
            step.verify(JSON.parse(content.text));
            await input.options.hooks.PostToolBatch[0].hooks[0]({ hook_event_name: 'PostToolBatch', tool_calls: [] });
          }
        } finally { await sdk.close(); }
        yield { type: 'assistant', session_id: session, message: { id: 'test-final', content: [{ type: 'text', text: '合成共读结束。' }] } };
        yield { type: 'stream_event', session_id: session, event: { type: 'message_stop' } };
        yield { type: 'result', subtype: 'success', session_id: session };
      } catch (error) { queryError = error; throw error; }
    })();
    return Object.assign(iterator, { close() {}, accountInfo: async () => ({ apiProvider: 'firstParty' }),
      usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: async () => ({
        rate_limits_available: true, rate_limits: { extra_usage: { is_enabled: false } },
      }) });
  }) as any;
  assert.equal(host.runnerSelection.status, 'ok');
  if (host.runnerSelection.status === 'ok') host.runnerSelection.runner = new SubscriptionAccessRunner(config,
    new RuntimeSettingsService(host.db), async () => ({ status: 'ok', runner: new ClaudeSdkRunner(query) }));
  host.messages.ensureConversation('primary');
  const { turnId } = host.messages.submitUserMessageWithTurn({
    conversationId: 'primary', content: '合成共读，要看看书架。', clientMessageId: 'fixture-antinomy',
  });
  host.supervisor.enqueue(turnId);
  await host.supervisor.waitIdle();
  assert.ifError(queryError);
  assert.equal(host.db.prepare('SELECT state FROM turns WHERE id=?').get(turnId)?.state, 'completed');
  const snapshot = storedToolset(host.db, host.windows.activeWindow('primary')!.id)!;
  assert.equal(Object.keys(snapshot.groups).filter(name => name.startsWith('reading_')).length, 13);
  assert.ok(Object.entries(snapshot.groups).filter(([name]) => name.startsWith('reading_')).every(([, group]) => group === 'D'));
  assert.deepEqual(calls.map(call => call.name), ['get_active_participant', 'get_pending_user_messages', 'get_active_participant', 'list_books', 'get_active_participant', 'send_thread_message']);
  const notice = host.db.prepare("SELECT payload_json,delivered_at FROM host_notices WHERE kind='reading_inbox'").get() as {payload_json:string;delivered_at:string};
  assert.ok(notice.delivered_at);
  assert.match(JSON.parse(notice.payload_json).text, /乔乔在书房/);
  assert.doesNotMatch(JSON.parse(notice.payload_json).text, /cursor-one|token/i);
  const { client_request_id, ...submitted } = calls.at(-1)!.arguments;
  assert.deepEqual(submitted, reply);
  assert.match(String(client_request_id), /^[0-9a-f]{64}$/);

  // A previous chat in this window was sent. Stop the next one before its own dispatch.
  latestCursor = 'cursor-two';
  let reachedRunner!: () => void;
  const waiting = new Promise<void>(resolve => { reachedRunner = resolve; });
  if (host.runnerSelection.status !== 'ok') throw Error('missing fixture runner');
  host.runnerSelection.runner = new SubscriptionAccessRunner(config, new RuntimeSettingsService(host.db), async () => ({
    status: 'ok', runner: {
      kind: 'claude-agent-sdk', interruptSupport: 'claimed', async run(req) {
        const stopped = new Promise<void>(resolve => req.abortController.signal.addEventListener('abort', () => resolve(), {once: true}));
        reachedRunner();
        await stopped;
        return {outcome: 'interrupted', sessionId: null, requestId: null};
      },
    },
  }));
  const next = host.messages.submitUserMessageWithTurn({conversationId: 'primary', content: '合成第二轮', clientMessageId: 'fixture-stop'});
  host.supervisor.enqueue(next.turnId);
  await waiting;
  host.supervisor.stop(next.turnId);
  await host.supervisor.waitIdle();
  assert.equal(host.db.prepare('SELECT count(sent_at) n FROM provider_requests WHERE turn_id=?').get(next.turnId)?.n, 0);
  assert.equal(host.db.prepare("SELECT delivered_at FROM host_notices WHERE json_extract(payload_json,'$.cursor')=?").get(latestCursor)?.delivered_at, null);

  const adapter = new AntinomyClient(base_url, tokenRef);
  participant = 'claude';
  const mismatch = await adapter.call('list_books', {}, false);
  assert.equal(mismatch.ok === false && mismatch.error.error_code, 'ANTINOMY_IDENTITY_MISMATCH');
  assert.equal(calls.at(-1)!.name, 'get_active_participant');

  participant = 'owner';
  disconnect = true;
  const unknown = await adapter.call('send_thread_message', { ...reply, client_request_id: 'fixture-write-disconnect' }, true);
  assert.equal(unknown.ok === false && unknown.error.commit_status, 'unknown');
  assert.equal(unknown.ok === false && unknown.error.retryable, false);
  assert.equal(calls.filter(call => call.name === 'send_thread_message').length, 2);
});
