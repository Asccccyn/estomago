import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport, StreamableHTTPError } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { CallToolResultSchema, type CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { CapabilityOutcome } from '../../capabilities/contracts.ts';
import { validateArgsAgainstSchema } from '../../capabilities/validation.ts';

type Data = Record<string, unknown>;
const fail = (error_code: string, detail: string, metadata: Data = {}): CapabilityOutcome<Data> =>
  ({ ok: false, error: { error_code, detail, ...metadata } });

function payload(result: CallToolResult): Data | null {
  const text = result.content.find(part => part.type === 'text')?.text;
  if (typeof text !== 'string') return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Data : null;
  } catch { return null; }
}

/** Only a host credential mapped by family to char can act from this conversation. */
export class FamilyClient {
  constructor(privateUrl: string, credentialRef: string | null) {
    this.endpoint = new URL('/mcp', privateUrl);
    this.credentialRef = credentialRef;
  }
  private readonly endpoint: URL;
  private readonly credentialRef: string | null;

  async call(name: string, args: Data, write: boolean, signal?: AbortSignal): Promise<CapabilityOutcome<Data>> {
    const token = this.credentialRef && process.env[this.credentialRef]?.trim();
    if (!token) return fail('FAMILY_UNCONFIGURED', 'family 的char入口凭据尚未配置。');
    const deadline = AbortSignal.timeout(15_000);
    const lifetime = signal ? AbortSignal.any([signal, deadline]) : deadline;
    const client = new Client({ name: 'estomago-family', version: '1' });
    const transport = new StreamableHTTPClientTransport(this.endpoint, {
      requestInit: { headers: { authorization: 'Bearer ' + token } },
      fetch: (url, init) => fetch(url, {
        ...init, redirect: 'error',
        signal: init?.signal ? AbortSignal.any([lifetime, init.signal]) : lifetime
      }),
    });
    let submitted = false;
    const unknown = () => fail('FAMILY_WRITE_UNKNOWN', 'family 尚未确认结果。发信请按 operationId 查原记录，确认读取或处理可对原 ID 重试。',
      { operationId: args.operationId, commit_status: 'unknown' });
    try {
      await client.connect(transport);
      const catalog = await client.listTools(undefined, { signal: lifetime });
      const remote = catalog.tools.find(t => t.name === name);
      if (client.getServerVersion()?.name !== 'family' || !catalog.tools.some(t => t.name === 'family_message_post') ||
        !remote || !validateArgsAgainstSchema(args, remote.inputSchema).ok) {
        return fail('FAMILY_CONTRACT_MISMATCH', 'family 端点或通信工具版本不匹配。');
      }
      const identity = await client.callTool({ name: 'family_identity_read', arguments: {} }, CallToolResultSchema, { signal: lifetime });
      const principal = payload(identity as CallToolResult)?.principal as { id?: unknown } | undefined;
      if (identity.isError || principal?.id !== 'owner') return fail('FAMILY_IDENTITY_MISMATCH', 'family 未将此入口认证为char。');
      lifetime.throwIfAborted();
      submitted = write;
      const result = await client.callTool({ name, arguments: args }, CallToolResultSchema, { signal: lifetime }) as CallToolResult;
      const data = payload(result);
      if (result.isError) {
        if (data && typeof data.error === 'string' && typeof data.message === 'string') {
          return fail('FAMILY_TOOL_REJECTED', data.message.replaceAll(token, '[redacted]').slice(0, 300), { reason: data.error });
        }
        if (submitted) return unknown();
        return fail('FAMILY_TOOL_REJECTED', 'family 拒绝了本次读取。');
      }
      if (!data) return submitted ? unknown() : fail('FAMILY_INVALID_RESULT', 'family 返回了无法读取的结果。');
      return { ok: true, value: data };
    } catch (error) {
      if (error instanceof StreamableHTTPError && (error.code === 401 || error.code === 403)) {
        return fail('FAMILY_ACCESS_DENIED', 'family 拒绝了入口或凭据。');
      }
      if (submitted) return unknown();
      if (signal?.aborted) return fail('CANCELLED', 'family 调用已取消。');
      return fail(deadline.aborted ? 'FAMILY_TIMEOUT' : 'FAMILY_UNAVAILABLE', '暂时无法从 family 取得结果。');
    } finally {
      await client.close();
    }
  }
}
