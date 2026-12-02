import type { ZashideleConfig } from "../../config/schema.ts"

export function livingRoomOrigin(input: string | null): URL | null {
  if (!input) return null
  try {
    const url = new URL(input)
    const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
    if (
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !(url.protocol === "https:" || (local && url.protocol === "http:"))
    )
      return null
    return url
  } catch {
    return null
  }
}

export class LivingRoomError extends Error {
  readonly code: string
  constructor(code: string) {
    super(code)
    this.code = code
  }
}

export class LivingRoomAi {
  readonly id: string | null
  private readonly origin: URL | null
  private verifiedToken: string | null = null

  private readonly config: ZashideleConfig
  private readonly transport: typeof fetch
  constructor(config: ZashideleConfig, transport: typeof fetch = fetch) {
    this.config = config
    this.transport = transport
    this.id = config.ai_id
    this.origin = livingRoomOrigin(config.base_url)
  }

  get configured(): boolean {
    return Boolean(this.id && this.origin && this.config.ai_credential_ref)
  }

  boundCredential(): { id: string; token: string } | null {
    const ref = this.config.ai_credential_ref
    const token = ref && process.env[ref]
    return this.origin && this.id && token && /^[a-zA-Z0-9_-]{32,128}$/.test(token)
      ? { id: this.id, token }
      : null
  }

  async call<T,>(
    name: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<T> {
    const binding = this.boundCredential()
    if (!binding) throw new LivingRoomError("AI_BINDING_UNAVAILABLE")
    const { id, token } = binding
    if (this.verifiedToken !== token) {
      const profile = await this.request<{ ai: { id: string } }>(
        token,
        "get_ai_profile",
        {},
        signal,
      )
      if (profile?.ai?.id !== id)
        throw new LivingRoomError("AI_BINDING_MISMATCH")
      this.verifiedToken = token
    }
    return this.request<T>(token, name, args, signal)
  }

  private async request<T,>(
    token: string,
    name: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<T> {
    const url = new URL(this.origin!)
    url.pathname = url.pathname.replace(/\/$/, "") + "/mcp/" + token
    const timeout = AbortSignal.timeout(
      name === "wait_reactive_connector_events" ? 34000 : 3500,
    )
    let response: Response
    try {
      response = await this.transport(url, {
        method: "POST",
        redirect: "error",
        cache: "no-store",
        headers: {
          "content-type": "application/json",
          "mcp-protocol-version": "2026-07-28",
          "mcp-method": "tools/call",
          "mcp-name": name,
          "x-zashidele-expected-ai": this.id!,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name, arguments: args },
        }),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      })
      if (response.status === 401 || response.status === 403)
        throw new LivingRoomError("UNAUTHORIZED")
      if (response.status === 429)
        throw new LivingRoomError("ROOM_RATE_LIMITED")
      if (response.status >= 500)
        throw new LivingRoomError("ROOM_SERVICE_UNAVAILABLE")
      const data = (await response.json()) as {
        error?: { data?: { code?: string } }
        result?: { structuredContent?: T }
      }
      if (data.error)
        throw new LivingRoomError(
          /^[A-Z][A-Z0-9_]+$/.test(data.error.data?.code ?? "")
            ? data.error.data!.code!
            : "ROOM_REQUEST_REJECTED",
        )
      if (!response.ok || data.result?.structuredContent === undefined)
        throw new LivingRoomError("ROOM_CONTRACT_INVALID")
      return data.result.structuredContent
    } catch (e) {
      if (e instanceof LivingRoomError) throw e
      throw new LivingRoomError(
        signal?.aborted ? "ROOM_CANCELLED" : "ROOM_SERVICE_UNAVAILABLE",
      )
    }
  }
}
