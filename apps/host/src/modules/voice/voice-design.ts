// modules/voice/voice-design.ts（裁定 2：把音色设计交给char，走 estómago → Siren → Breeze TTS 2 唯一正本链）。
// - 声音档案与参考音频的正本永远在 Siren（本地 Breeze TTS 2 只是推理提供方，est 不绕过 Siren 直连模型）；
// - char调用 design / preview 生成试听 WAV 后，经既有 media.saveBuffer + publishAssistantMessage 发进当前聊天，
//   乔乔直接在网站上听并反馈，char再结合完整记忆迭代描述或确定保存/重建；
// - 同一 tool_call 经 (conversation_id, client_message_id) 幂等，避免重复触发推理与重复发试听。
import type { Db } from '../../db/connection.ts';
import type { SirenAdapter } from '../../integrations/siren/adapter.ts';
import type { CapabilityOutcome, ToolExecContext } from '../../capabilities/contracts.ts';
import { sha256Hex } from '../../util/id.ts';

export type VoiceDesignAction = 'list' | 'design' | 'preview' | 'rebuild' | 'set_default';

export type VoiceDesignInput = {
  action: VoiceDesignAction;
  profile_id?: string;
  display_name?: string;
  description?: string;
  sample_text?: string;
  seed?: number;
  default_direction?: string;
  default_emotion?: string;
  language?: string;
  text?: string;
  direction?: string;
  emotion?: string;
  /** design / preview 生成音频后是否顺手把试听语音发到聊天给乔乔听（preview 默认 true；design 默认 true） */
  deliver_to_chat?: boolean;
};

type VoiceDesignDeps = {
  db: Db;
  sirenCall: SirenAdapter | null;
  media: {
    saveBuffer(b: {
      bytes: Buffer;
      purpose: 'chat_voice';
      operationId: string;
      createdBy: string;
      origin: 'import' | 'upload' | 'generated' | 'service';
      originService?: string;
      originRef?: string;
    }): Promise<{ id: string; content_sha256: string }>;
    validateForSend(a: Array<{ asset_id: string; presentation: string }>): void;
  };
  publish: (opts: {
    conversationId: string;
    turnId: string;
    content: string;
    kind: 'voice';
    clientMessageId: string;
    attachments: Array<{ asset_id: string; presentation: 'voice' }>;
  }) => { id: string; sequence: number; current_revision?: number };
};

const EMOTIONS = ['neutral', 'warm', 'happy', 'sad', 'angry', 'teasing', 'sleepy', 'excited', 'surprised'];
const PROFILE_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export class VoiceDesignToolService {
  private readonly deps: VoiceDesignDeps;
  constructor(deps: VoiceDesignDeps) {
    this.deps = deps;
  }

  async run(input: VoiceDesignInput, ctx: ToolExecContext): Promise<CapabilityOutcome<Record<string, unknown>>> {
    if (!this.deps.sirenCall || this.deps.sirenCall.status !== 'available') {
      return { ok: false, error: { error_code: 'INTEGRATION_UNCONFIGURED', detail: '语音服务（Siren）未接入，无法读取或设计音色' } };
    }
    try {
      switch (input.action) {
        case 'list':
          return await this.list(ctx);
        case 'set_default': {
          if (ctx.purpose !== 'chat' || ctx.backgroundRunId) return { ok: false, error: { error_code: 'TOOL_PURPOSE_INVALID', detail: '请在当前聊天或通话中选择默认音色' } };
          const id = (input.profile_id ?? '').trim();
          if (!PROFILE_ID_RE.test(id)) return { ok: false, error: { error_code: 'TOOL_ARG_INVALID', detail: 'set_default 需要有效的 profile_id' } };
          const selected = await this.deps.sirenCall.setDefaultVoiceProfile(id, { signal: ctx.signal });
          if (!selected) return { ok: false, error: { error_code: 'SIREN_NOT_CONFIGURED' } };
          return { ok: true, value: { state: 'default_selected', ...selected } };
        }
        case 'design':
          return await this.design(input, ctx);
        case 'preview':
          return await this.preview(input, ctx);
        case 'rebuild':
          return await this.rebuild(input, ctx);
        default:
          return { ok: false, error: { error_code: 'TOOL_ARG_INVALID', detail: 'action 必须为 list / design / preview / rebuild' } };
      }
    } catch (err) {
      if (ctx.signal?.aborted) return { ok: false, error: { error_code: 'CANCELLED', detail: '本轮已停止' } };
      const code = String((err as Error).message ?? err);
      if (code === 'SIREN_VOICE_PROFILE_NOT_READY' || code === 'SIREN_VOICE_PROFILE_NOT_FOUND') {
        return { ok:false, error:{ error_code:code, detail:'请用 list 核对已保存且有参考音频的 Breeze 档案。' } };
      }
      if (code === 'SIREN_VOICE_BUSY') {
        return { ok: false, error: { error_code: 'SIREN_VOICE_BUSY', detail: '本地语音推理槽正忙（如正在通话或已有设计任务），稍后再试' } };
      }
      if (code.startsWith('SIREN_')) {
        return { ok: false, error: { error_code: code.slice(0, 40), detail: `声音服务执行失败（${code}）；请确认 Siren 已切到本地 Breeze TTS 2 且服务就绪` } };
      }
      throw err;
    }
  }

  private async list(ctx: ToolExecContext): Promise<CapabilityOutcome<Record<string, unknown>>> {
    const res = await this.deps.sirenCall!.listVoiceProfiles({ signal: ctx.signal });
    if (!res) return { ok: false, error: { error_code: 'SIREN_NOT_CONFIGURED' } };
    return {
      ok: true,
      value: {
        active_tts: res.activeTts,
        default_profile_id: res.defaultProfileId,
        capabilities: res.capabilities,
        profiles: res.profiles,
      },
    };
  }

  private callForTurn(ctx: ToolExecContext): string | undefined {
    if (ctx.purpose !== 'chat' || !ctx.turnId) return undefined;
    return (this.deps.db.prepare(
      "SELECT v.call_id FROM voice_stream_turns v JOIN voice_calls c ON c.call_id=v.call_id WHERE v.est_turn_id=? AND c.conversation_id=? AND c.state='active'"
    ).get(ctx.turnId, ctx.roomId) as { call_id: string } | undefined)?.call_id;
  }

  private async design(input: VoiceDesignInput, ctx: ToolExecContext): Promise<CapabilityOutcome<Record<string, unknown>>> {
    const profileId = (input.profile_id ?? '').trim();
    const displayName = (input.display_name ?? '').trim();
    const description = (input.description ?? '').trim();
    const sampleText = (input.sample_text ?? '').trim();
    if (!PROFILE_ID_RE.test(profileId)) {
      return { ok: false, error: { error_code: 'TOOL_ARG_INVALID', detail: 'profile_id 必填，1-64 位字母/数字/下划线/短横线' } };
    }
    if (!displayName || description.length < 2 || sampleText.length < 2) {
      return { ok: false, error: { error_code: 'TOOL_ARG_INVALID', detail: 'design 必须填写 display_name、description（音色自然语言描述）和 sample_text（试音参考台词）' } };
    }
    if (input.default_emotion !== undefined && !EMOTIONS.includes(input.default_emotion)) {
      return { ok: false, error: { error_code: 'TOOL_ARG_INVALID', detail: `default_emotion 须为闭集枚举之一：${EMOTIONS.join(' / ')}` } };
    }
    const designed = await this.deps.sirenCall!.designVoiceProfile({
      profileId,
      callId: this.callForTurn(ctx),
      displayName,
      description,
      sampleText,
      seed: input.seed,
      defaultDirection: input.default_direction?.trim() || undefined,
      defaultEmotion: input.default_emotion,
      language: input.language?.trim() || undefined,
      signal: ctx.signal,
    });
    if (!designed) return { ok: false, error: { error_code: 'SIREN_NOT_CONFIGURED' } };

    const deliver = input.deliver_to_chat !== false;
    let previewDelivery: Record<string, unknown> | undefined;
    if (deliver) {
      const audition = await this.previewAndDeliver(
        profileId,
        sampleText,
        input.default_direction?.trim() || undefined,
        input.default_emotion,
        ctx,
        `voice-design:${ctx.turnId ?? ctx.requestId}:${ctx.toolCallId ?? profileId}`,
      );
      if (audition.ok) previewDelivery = audition.value;
      else previewDelivery = { delivered: false, reason: audition.error.detail ?? audition.error.error_code };
    }
    return {
      ok: true,
      value: {
        state: 'designed',
        profile_id: designed.profileId,
        version: designed.version,
        reference_asset_id: designed.referenceAssetId,
        duration_ms: designed.durationMs,
        ...(previewDelivery ? { preview: previewDelivery } : {}),
        note: '音色档案与参考音频已持久化到 Siren；可用 action=preview 换不同语气 direction 试音给乔乔听。',
      },
    };
  }

  private async preview(input: VoiceDesignInput, ctx: ToolExecContext): Promise<CapabilityOutcome<Record<string, unknown>>> {
    const profileId = (input.profile_id ?? '').trim();
    const text = (input.text ?? input.sample_text ?? '').trim();
    if (!PROFILE_ID_RE.test(profileId)) {
      return { ok: false, error: { error_code: 'TOOL_ARG_INVALID', detail: 'preview 必须提供有效的 profile_id' } };
    }
    if (!text || text.length > 300) {
      return { ok: false, error: { error_code: 'TOOL_ARG_INVALID', detail: 'preview 必须提供 1-300 字的 text 试音台词' } };
    }
    if (input.emotion !== undefined && !EMOTIONS.includes(input.emotion)) {
      return { ok: false, error: { error_code: 'TOOL_ARG_INVALID', detail: `emotion 须为闭集枚举之一：${EMOTIONS.join(' / ')}` } };
    }
    const clientMessageId = `voice-preview:${ctx.turnId ?? ctx.requestId}:${ctx.toolCallId ?? profileId}`;
    return this.previewAndDeliver(
      profileId,
      text,
      input.direction?.trim() || undefined,
      input.emotion,
      ctx,
      clientMessageId,
      input.deliver_to_chat !== false,
    );
  }

  private async rebuild(input: VoiceDesignInput, ctx: ToolExecContext): Promise<CapabilityOutcome<Record<string, unknown>>> {
    const profileId = (input.profile_id ?? '').trim();
    if (!PROFILE_ID_RE.test(profileId)) {
      return { ok: false, error: { error_code: 'TOOL_ARG_INVALID', detail: 'rebuild 必须提供有效的 profile_id' } };
    }
    const res = await this.deps.sirenCall!.rebuildVoiceProfile(profileId, { signal: ctx.signal, callId: this.callForTurn(ctx) });
    if (!res) return { ok: false, error: { error_code: 'SIREN_NOT_CONFIGURED' } };
    return {
      ok: true,
      value: {
        state: 'rebuilt',
        profile_id: res.profileId,
        version: res.version,
        rebuilt: res.rebuilt,
      },
    };
  }

  private async previewAndDeliver(
    profileId: string,
    text: string,
    direction: string | undefined,
    emotion: string | undefined,
    ctx: ToolExecContext,
    clientMessageId: string,
    deliverToChat = true,
  ): Promise<CapabilityOutcome<Record<string, unknown>>> {
    const existing = this.deps.db.prepare('SELECT id FROM messages WHERE conversation_id=? AND client_message_id=?').get(ctx.roomId, clientMessageId) as { id: string } | undefined;
    if (existing) {
      const prevAtt = this.deps.db.prepare("SELECT asset_id FROM message_attachments WHERE message_id=? AND presentation='voice' LIMIT 1").get(existing.id) as { asset_id: string } | undefined;
      return { ok: true, value: { state: 'published', profile_id: profileId, message_id: existing.id, audio_asset_id: prevAtt?.asset_id ?? null, replayed: true } };
    }
    const opKey = `voice-preview:${sha256Hex(clientMessageId).slice(0, 24)}`;
    const preview = await this.deps.sirenCall!.previewVoiceProfile(profileId, { text, direction, emotion, signal: ctx.signal });
    if (!preview) return { ok: false, error: { error_code: 'SIREN_NOT_CONFIGURED' } };
    const saved = await this.deps.media.saveBuffer({
      bytes: Buffer.from(preview.bytes),
      purpose: 'chat_voice',
      operationId: opKey,
      createdBy: 'assistant-voice-preview',
      origin: 'import',
      originService: 'siren',
      originRef: `voice-profile:${profileId}`,
    });
    if (!deliverToChat) {
      return {
        ok: true,
        value: {
          state: 'saved',
          profile_id: profileId,
          audio_asset_id: saved.id,
          duration_ms: preview.durationMs,
          completeness: preview.completeness,
        },
      };
    }
    const liveGate = ctx.checkChatPublishAllowed?.();
    if (liveGate && !liveGate.allowed) {
      return {
        ok: true,
        value: {
          state: 'saved',
          published: false,
          profile_id: profileId,
          audio_asset_id: saved.id,
          duration_ms: preview.durationMs,
          completeness: preview.completeness,
          note: `${liveGate.detail}；试音音频已保存为 ${saved.id}。`,
        },
      };
    }
    this.deps.media.validateForSend([{ asset_id: saved.id, presentation: 'voice' }]);
    const msg = this.deps.publish({
      conversationId: ctx.roomId,
      turnId: ctx.turnId ?? '',
      content: text,
      kind: 'voice',
      clientMessageId,
      attachments: [{ asset_id: saved.id, presentation: 'voice' }],
    });
    return {
      ok: true,
      value: {
        state: 'published',
        profile_id: profileId,
        message_id: msg.id,
        audio_asset_id: saved.id,
        duration_ms: preview.durationMs,
        completeness: preview.completeness,
        note: '试音语音已发到聊天里给乔乔听。',
      },
    };
  }
}
