import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Host } from '../../apps/host/src/app-context.ts';
import { buildConfig } from '../../apps/host/src/config/schema.ts';
import { ClaudeSdkRunner } from '../../apps/host/src/runtime/runner-claude-sdk.ts';
import { RuntimeSettingsService } from '../../apps/host/src/runtime/runtime-settings.ts';
import { SubscriptionAccessRunner } from '../../apps/host/src/runtime/subscription-access.ts';
import { FamilyClient } from '../../apps/host/src/integrations/family/client.ts';
import { readyRuntimePatch, tempRoot, writeApprovedIdentity } from '../helpers.ts';
import { scriptedSdkInput } from '../helpers/sdk-query-input.ts';

test('主聊天发现 family，通过char凭据投稿并保留可查的重试 ID', async t => {
  const ref = 'EST_TEST_FAMILY_CREDENTIAL';
  const token = randomUUID(); process.env[ref] = token;
  t.after(() => { delete process.env[ref]; });
  let identity = 'owner';
  const writes: Record<string, unknown>[] = [];
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/mcp') { res.writeHead(405).end(); return; }
    if (req.headers.authorization !== 'Bearer ' + token) { res.writeHead(401).end(); return; }
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const rpc = JSON.parse(Buffer.concat(chunks).toString());
    let result;
    if (rpc.method === 'initialize') result = { protocolVersion: '2025-11-25', serverInfo: { name: 'family', version: '0.4.0' }, capabilities: { tools: {} } };
    else if (rpc.method === 'notifications/initialized') { res.writeHead(202).end(); return; }
    else if (rpc.method === 'tools/list') result = {      tools: ['family_identity_read', 'family_message_post', 'family_inbox_read'].map(name => ({        name, inputSchema: {          type: 'object', properties: {
            body: { type: 'string' }, operationId: { type: 'string' }, recipients: { type: 'array', items: { type: 'string' } }, view: { type: 'string' }          }, additionalProperties: false        }      }))    };
    else if (rpc.method === 'tools/call') {
      if (rpc.params.name === 'family_message_post') writes.push(rpc.params.arguments);
      const value = rpc.params.name === 'family_identity_read' ? { principal: { id: identity } } : rpc.params.name === 'family_inbox_read' ?
        { items: [], hasMore: false, nextCursor: null } : { messageId: 'entry_fixture', threadId: 'thr_fixture', seq: 1, created: true };
      result = { content: [{ type: 'text', text: JSON.stringify(value) }] };
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result }));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()); }));
  const addr = server.address(); assert.ok(addr && typeof addr === 'object');
  const url = 'http://127.0.0.1:' + addr.port;
  const root = tempRoot('family-host-'); writeApprovedIdentity(root);
  const ready = readyRuntimePatch();
  const config = buildConfig({    ...ready, runtime: {      ...ready.runtime, tool_schema_mode: 'direct', provider: 'claude-agent-sdk', model: 'claude-sonnet-4-6',
      subscription_proxy_url: 'http://127.0.0.1:1'    }, deployment: { port: 0 }, integrations: { family: { base_url: url, credential_ref: ref } }  });
  const host = await Host.create({ stateRoot: root, config, logDir: null, bind: '127.0.0.1', port: 0 });
  t.after(async () => { try { await host.stop(); } finally { rmSync(root, { recursive: true, force: true }); } });
  let observerError: unknown;
  const query = ((input: any) => {
    const session = randomUUID();
    const iterator = (async function*() {
      try {
        if (!(yield* scriptedSdkInput(input, session, () => { }))) return;
        yield { type: 'stream_event', session_id: session, event: { type: 'message_start', message: { id: 'test-start', model: input.options.model, usage: { input_tokens: 1, output_tokens: 0 } } } };
        const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
        const sdk = new Client({ name: 'synthetic', version: '1' });
        await input.options.mcpServers.est.instance.connect(serverTransport); await sdk.connect(clientTransport);
        try {
          const steps = [
            { name: 'tool_catalog', args: { query: '看看 family' }, check: (data: any) => assert.ok(data.tools.some((x: any) => x.name === 'family_inbox')) },
            { name: 'tool_define', args: { name: 'family_send' }, check: (data: any) => assert.match(JSON.stringify(data), /family_send/) },
            { name: 'family_send', args: { body: '合成反馈', recipients: ['glm'] }, check: (data: any) => assert.match(data.operationId, /^[0-9a-f]{64}$/) },
          ];
          for (const [i, step] of steps.entries()) {
            const name = 'mcp__est__' + step.name, id = 'fixture-call-' + i;
            yield { type: 'assistant', session_id: session, message: { id: 'fixture-msg-' + i, content: [{ type: 'tool_use', id, name, input: step.args }] } };
            await input.options.hooks.PreToolUse[0].hooks[0]({ hook_event_name: 'PreToolUse', tool_name: name, tool_input: step.args, tool_use_id: id });
            const r = await sdk.callTool({ name: step.name, arguments: step.args });
            const data = JSON.parse((r.content as Array<{ text: string }>)[0]!.text);
            assert.notEqual(r.isError, true, JSON.stringify(data)); step.check(data);
          }
        } finally { await sdk.close(); }
        yield { type: 'assistant', session_id: session, message: { id: 'fixture-finish', content: [{ type: 'text', text: '合成回合结束' }] } };
        yield { type: 'stream_event', session_id: session, event: { type: 'message_stop' } };
        yield { type: 'result', subtype: 'success', session_id: session };
      } catch (error) { observerError = error; throw error; }
    })();
    return Object.assign(iterator, {      close() { }, accountInfo: async () => ({ apiProvider: 'firstParty' }),
      usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: async () => ({ rate_limits_available: true, usage_limits: { extra_usage: { is_enabled: false } } })    });
  }) as any;
  assert.equal(host.runnerSelection.status, 'ok');
  if (host.runnerSelection.status === 'ok') host.runnerSelection.runner = new SubscriptionAccessRunner(config, new RuntimeSettingsService(host.db),
    async () => ({ status: 'ok', runner: new ClaudeSdkRunner(query) }));
  host.messages.ensureConversation('primary');
  const turn = host.messages.submitUserMessageWithTurn({ conversationId: 'primary', content: '合成 family 验收', clientMessageId: 'fixture' });
  host.supervisor.enqueue(turn.turnId); await host.supervisor.waitIdle(); assert.ifError(observerError);
  assert.equal(writes.length, 1); assert.deepEqual(writes[0]?.recipients, ['glm']);
  assert.match(String(writes[0]?.operationId), /^[a-f0-9]{64}$/);
  identity = 'another-fixture';
  const denied = await new FamilyClient(url, ref).call('family_message_post', writes[0]!, true);
  assert.ok(!denied.ok && denied.error.error_code === 'FAMILY_IDENTITY_MISMATCH'); assert.equal(writes.length, 1);
});
