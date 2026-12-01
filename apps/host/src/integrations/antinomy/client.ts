import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport, StreamableHTTPError } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { CallToolResultSchema, type CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { CapabilityOutcome } from '../../capabilities/contracts.ts';
import { validateArgsAgainstSchema } from '../../capabilities/validation.ts';

type Data = Record<string, unknown>;
type Outcome = CapabilityOutcome<Data>;

const fail = (error_code: string, detail: string, metadata: Data = {}): Outcome => ({
  ok: false, error: { error_code, detail, ...metadata },
});

/** Antinomy's reading-model identity stays the same across est model providers. */
export class AntinomyClient {
  private readonly endpoint: URL;
  private readonly credentialRef: string | null;

  constructor(baseUrl: string, credentialRef: string | null) {
    this.endpoint = new URL('/mcp', baseUrl);
    this.credentialRef = credentialRef;
  }

  async call(name: string, args: Data, write: boolean, signal?: AbortSignal): Promise<Outcome> {
    const token = this.credentialRef && process.env[this.credentialRef]?.trim();
    if (!token) return fail('ANTINOMY_UNCONFIGURED', '共读服务的宿主凭据尚未配置。');

    const deadline = AbortSignal.timeout(12_000);
    const lifetime = signal ? AbortSignal.any([signal, deadline]) : deadline;
    const client = new Client({ name: 'estomago-antinomy', version: '1.0.0' });
    // Keep initialization, discovery and the operation under one deadline. No automatic resubmission of writes.
    const transport = new StreamableHTTPClientTransport(this.endpoint, {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
      fetch: (input, init) => fetch(input, {
        ...init,
        redirect: 'error',
        signal: init?.signal ? AbortSignal.any([lifetime, init.signal]) : lifetime,
      }),
    });
    let dispatchedWrite = false;
    const unknownWrite = () => fail('ANTINOMY_WRITE_UNKNOWN',
      '共读服务未确认这次写入。先查看原书页、进度或线程，确认结果后再决定下一步。',
      { commit_status: 'unknown', retryable: false });

    try {
      lifetime.throwIfAborted();
      await client.connect(transport);
      const { tools } = await client.listTools(undefined, { signal: lifetime });
      const identity = tools.find(tool => tool.name === 'get_active_participant');
      const remote = tools.find(tool => tool.name === name);
      if (!remote && name === 'shared_reading_activity' && client.getServerVersion()?.name === 'reading-nook-study'
          && identity?.annotations?.readOnlyHint === true) {
        return fail('READING_ACTIVITY_NOT_INSTALLED', '书房尚未升级统一动态接口。');
      }
      if (client.getServerVersion()?.name !== 'reading-nook-study' || identity?.annotations?.readOnlyHint !== true ||
          !remote || remote.annotations?.readOnlyHint !== !write ||
          !validateArgsAgainstSchema(args, remote.inputSchema).ok) {
        return fail('ANTINOMY_CONTRACT_MISMATCH', '共读服务提供的工具合同与当前映射不一致。');
      }
      const participant = await client.callTool({ name: identity.name, arguments: {} }, CallToolResultSchema, { signal: lifetime }) as CallToolResult;
      if (participant.isError || participant.structuredContent?.participant_id !== 'owner' ||
          participant.structuredContent.auth_mapping_type !== 'bearer_token') {
        return fail('ANTINOMY_IDENTITY_MISMATCH', '共读凭据未绑定到 est 使用的char的共读身份。');
      }

      lifetime.throwIfAborted();
      dispatchedWrite = write;
      const result = await client.callTool({ name, arguments: args }, CallToolResultSchema, { signal: lifetime }) as CallToolResult;
      if (result.isError) {
        const first = result.content[0];
        const detail = first?.type === 'text' ? first.text.trim() : '';
        if (name === 'add_annotation' && detail.startsWith('selected_text 在页面中不存在或不唯一')) {
          return fail('ANTINOMY_TOOL_REJECTED', '请核对本页原句。若原句出现多次，用 occurrence 指明第几处。');
        }
        if (write && (!detail || detail === 'Tool execution failed' || detail === '响应占位发生冲突')) return unknownWrite();
        return fail('ANTINOMY_TOOL_REJECTED', detail ? detail.replaceAll(token, '[redacted]').slice(0, 240) : '共读服务拒绝了这次操作。');
      }
      if (!result.structuredContent) {
        return write ? unknownWrite() : fail('ANTINOMY_CONTRACT_MISMATCH', '共读服务没有返回预期的结构化结果。');
      }
      return { ok: true, value: result.structuredContent };
    } catch (error) {
      if (dispatchedWrite) return unknownWrite();
      if (signal?.aborted) return fail('CANCELLED', '共读工具调用已取消。');
      if (deadline.aborted) return fail('ANTINOMY_TIMEOUT', '共读服务响应超时。', { retryable: true });
      if (error instanceof StreamableHTTPError && (error.code === 401 || error.code === 403)) {
        return fail('ANTINOMY_AUTH_FAILED', '共读服务拒绝了宿主凭据。');
      }
      return fail('ANTINOMY_UNAVAILABLE', '暂时无法连接共读服务。', { retryable: true });
    } finally {
      await client.close();
    }
  }
}
