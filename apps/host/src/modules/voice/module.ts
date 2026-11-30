// modules/voice/module.ts（P03.4/P03.5）：voice 域能力登记（transcript_read、call_control）。
// 定义逐字搬迁为唯一正本；quote 沿 quoteBackgroundTool（transcript_read 在 verified-free 名单，
// call_control 不在）；memoryOnlyAllowed 按 MEMORY_ONLY_TOOLS 现行清单逐项声明（D39）。
import type { Db } from '../../db/connection.ts';
import type { SirenAdapter } from '../../integrations/siren/adapter.ts';
import { quoteBackgroundTool } from '../../runtime/background-tool-cost.ts';
import { validateArgsAgainstSchema } from '../../capabilities/validation.ts';
import type { CapabilityDescriptor, } from '../../capabilities/registry.ts';
import type { HostToolSpec } from '../../capabilities/contracts.ts';
import { VoiceTranscriptService, type TranscriptReadInput } from './transcript-service.ts';
import { VoiceSendService } from './voice-send.ts';
import { VoiceCallService, type CallControlInput } from './call-service.ts';
import { VoiceDesignToolService, type VoiceDesignInput } from './voice-design.ts';

/** transcript_read 定义唯一正本（原 host-tools oidoDefinitions 内该块逐字搬迁）。 */
export const TRANSCRIPT_READ_DEFINITION: HostToolSpec = {
  type: 'function',
  function: {
    // R3′（2026-10-23）：长转写稳定续读——cursor 绑定 (asset, offset, 总字数)，
    // 读取时按当前会话+活资产+可信转写复验（E10 同门），源变更如实报不静默重读
    name: 'transcript_read',
    description: '读取语音消息转写的下一页（长转写分页续读）。audio_ref 如 "est:<asset_id>"；首页可不带 cursor（从头读）；翻页带上页 next_cursor。源被删除或转写版本变化时如实报错，不静默重读。',
    parameters: {
      type: 'object',
      properties: {
        audio_ref: { type: 'string', pattern: '^est:[A-Za-z0-9_-]{1,128}$', description: '可选：目标语音引用；省略=当前这条语音（唯一目标时宿主自动定位）' },
        cursor: { type: 'string', minLength: 8, maxLength: 200, description: '上页 next_cursor（首页省略）' },
      },
      required: [], additionalProperties: false,
    },
  },
};

/** call_control 定义唯一正本（原 host-tools oidoDefinitions 内该块逐字搬迁）。 */
export const CALL_CONTROL_DEFINITION: HostToolSpec = {
  type: 'function',
  function: {
    name: 'call_control',
    description: '发起、接听或管理当前房间的通话。invite 可主动邀请；拒接不自动重拨，后续明确再次邀请仍按原通话规则处理。未接、拒接和过期各按真实状态返回。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['invite', 'status', 'end', 'cancel', 'accept_call', 'decline_call'], description: 'invite=发起来电邀请；status=查询当前邀请；end=提出挂断当前通话（柔性：她说什么都会取消，不是说出口就立刻挂）；cancel=取消自己刚发起、还没被接听的邀请；accept_call=接听她刚发起的语音通话请求；decline_call=拒绝她的通话请求（是否解释或改约由你决定，不说也可以）' },
        ttl_seconds: { type: 'integer', minimum: 5, maximum: 3600, description: '可选：邀请有效期秒数（缺省 45）' },
      },
      required: ['action'], additionalProperties: false,
    },
  },
};

export type VoiceModuleDeps = {
  db: Db;
  sirenCall: SirenAdapter | null;
  media?: import('../../media/assets.ts').MediaService;
  messages?: import('../../messages/service.ts').MessageService;
  surfacing?: import('../../memory-surfacing/service.ts').SurfacingService | null;
  /** 建呼时的识别提示热词（身份配置里的姓名），每次建呼取当前值 */
  hotwords?: () => string[];
};

/** chat_send_voice 定义唯一正本（GLM_VOICE_UNIFICATION 04§5.3，A05）：
 *  char主动决定用语音说某句时的唯一出口（P08：不自动朗读文字）。 */
export const CHAT_SEND_VOICE_DEFINITION: HostToolSpec = {
  type: 'function',
  function: {
    name: 'chat_send_voice',
    description: '向当前房间发送一条真实语音消息。可回应她想听语音的请求，也可自主选择语音表达；普通回复默认文字。text 是消息正文，tts_script 可补充合成表达。',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', minLength: 1, maxLength: 4000, description: '语音消息的正文（她会看到这段字，也是合成的源文本）' },
        tts_script: { type: 'string', maxLength: 8000, description: '可选：交给 TTS 的表达文本，缺省用 text；笑声可在发生处写 (chuckles) 或 (laughs)，正文仍保留原话' },
        emotion: { type: 'string', enum: ['neutral', 'warm', 'happy', 'sad', 'angry', 'teasing', 'sleepy', 'excited', 'surprised'], description: '可选：情绪风格，闭集枚举（合成服务合同）：neutral 平常 / warm 温柔温暖 / happy 开心 / sad 低落 / angry 生气 / teasing 调侃 / sleepy 困倦 / excited 兴奋 / surprised 惊讶。缺省用音色档案默认（warm）。枚举外值会被拒绝' },
        speed: { type: 'number', minimum: 0.5, maximum: 2, description: '可选：语速（0.5-2，缺省 1）' },
        direction: { type: 'string', minLength:1, maxLength:200, description:'本条的语气与节奏，例如句间稍停、最后轻轻笑出来。' },
      },
      required: ['text'], additionalProperties: false,
    },
  },
};

/** voice_design 定义唯一正本（裁定 2）：char通过 estómago → Siren → 本地 Breeze TTS 2
 *  自主查看音色档案、按自然语言描述设计新音色、换语气 direction 试音并直接发进聊天给乔乔听。 */
export const VOICE_DESIGN_DEFINITION: HostToolSpec = {
  type: 'function',
  function: {
    name: 'voice_design',
    description: '查看、设计、重建或试听本地语音音色档案（经 Siren 接入本地 Breeze TTS 2）。你可以用自然语言描述自己想要的声音并保存为持久化音色档案，再换不同语气方向试音发到聊天里给宿主用户听。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'design', 'preview', 'rebuild', 'set_default'], description: 'list=查看档案与当前默认声音；set_default=宿主用户已选定后，将指定的已保存声线设为新电话和普通语音条的默认声音。设计及试听单独进行；design=按 description+sample_text 设计并保存新档案（默认附带发一条试音到聊天）；preview=用已有档案+可选 direction 试音并默认发到聊天；rebuild=服务端重启清空缓存后从持久参考音频重建本地缓存' },
        profile_id: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,64}$', description: '音色档案 ID（design/preview/rebuild/set_default 必填，使用 list 返回的真实 ID）' },
        display_name: { type: 'string', minLength: 1, maxLength: 64, description: 'design 必填：档案显示名' },
        description: { type: 'string', minLength: 2, maxLength: 500, description: 'design 必填：给声音设计模型的自然语言音色描述（声线、年龄感、音色质感、语速节奏等）' },
        sample_text: { type: 'string', minLength: 2, maxLength: 200, description: 'design 必填：生成参考音色用的台词（建议自然口语 15-40 字）' },
        seed: { type: 'integer', minimum: 0, maximum: 2147483647, description: '可选：固定随机种子便于复现同一声线' },
        default_direction: { type: 'string', minLength: 1, maxLength: 200, description: 'design 可选：该档案的默认语气/表达方向（如“低沉克制，语速稍慢”）' },
        default_emotion: { type: 'string', enum: ['neutral', 'warm', 'happy', 'sad', 'angry', 'teasing', 'sleepy', 'excited', 'surprised'], description: 'design 可选：默认情绪' },
        language: { type: 'string', minLength: 2, maxLength: 16, description: 'design 可选：语言标签（默认 zh-CN）' },
        text: { type: 'string', minLength: 1, maxLength: 300, description: 'preview 必填：试音台词（1-300 字）' },
        direction: { type: 'string', minLength: 1, maxLength: 200, description: 'preview 可选：本次试音的临时语气（如句间停一拍、最后一句轻笑）。需要听见笑声时在台词对应处用 (chuckles) 或 (laughs)' },
        emotion: { type: 'string', enum: ['neutral', 'warm', 'happy', 'sad', 'angry', 'teasing', 'sleepy', 'excited', 'surprised'], description: 'preview 可选：本次试音情绪' },
        deliver_to_chat: { type: 'boolean', description: '可选：生成试音后是否发一条语音消息到聊天给宿主用户听（默认 true）' },
      },
      required: ['action'], additionalProperties: false,
    },
  },
};

/** 装配 voice 域能力。 */
export function registerVoiceCapabilities(registry: { register(d: CapabilityDescriptor<any, any>): void }, deps: VoiceModuleDeps & { events?: import('../../events/service.ts').EventService | null }): void {
  const transcripts = new VoiceTranscriptService({ db: deps.db });
  registry.register({
    id: 'transcript_read',
    owner: 'voice',
    baselineOrder: 29,
    definition: () => TRANSCRIPT_READ_DEFINITION,
    memoryOnlyAllowed: true,
    label: 'transcript_read',
    silent: false,
    quote: (db) => quoteBackgroundTool(db, 'transcript_read'),
    parse: (raw, frozenSpec) => validateArgsAgainstSchema(raw, frozenSpec.function.parameters as { properties?: Record<string, never>; required?: string[] }) as { ok: true; value: TranscriptReadInput } | { ok: false; code: string; detail: string },
    run: (input, ctx) => Promise.resolve(transcripts.read(input, ctx)),
    toModel: (value) => value,
  });
  // GLM_VOICE_UNIFICATION A05：模型主动语音——需要 media（资产）与 messages（发布）。
  // 未装配（测试最小 deps）=工具不注册，如实缺失而非运行时崩。
  if (deps.media && deps.messages) {
    const sender = new VoiceSendService({
      db: deps.db, sirenCall: deps.sirenCall, media: deps.media,
      // RR-06：主动语音走正式消息发布事件/SSE（同一 message.published 合同）
      publish: (opts) => deps.messages!.publishAssistantMessage({ ...opts, events: deps.events ?? null }) as never,
    });
    registry.register({
      id: 'chat_send_voice',
      heartbeatAction: 'chat',
      owner: 'voice',
      baselineOrder: 26,
      definition: () => CHAT_SEND_VOICE_DEFINITION,
      memoryOnlyAllowed: false, // 通话中无此需求（通话内语音由通话链承担）；聊天期可用
      label: '发一条语音',
      silent: false,
      quote: (db) => quoteBackgroundTool(db, 'chat_send_voice'),
      parse: (raw, frozenSpec) => validateArgsAgainstSchema(raw, frozenSpec.function.parameters as { properties?: Record<string, never>; required?: string[] }) as { ok: true; value: Record<string, unknown> } | { ok: false; code: string; detail: string },
      run: (input, ctx) => sender.send(input as never, ctx) as never,
      toModel: ({ sequence: _sequence, ...value }) => value,
    });
    const designer = new VoiceDesignToolService({
      db: deps.db, sirenCall: deps.sirenCall, media: deps.media,
      publish: (opts) => deps.messages!.publishAssistantMessage({ ...opts, events: deps.events ?? null }) as never,
    });
    registry.register({
      id: 'voice_design',
      owner: 'voice',
      baselineOrder: 62,
      definition: () => VOICE_DESIGN_DEFINITION,
      memoryOnlyAllowed: false,
      label: '声音设计与试音',
      silent: false,
      quote: (db) => quoteBackgroundTool(db, 'voice_design'),
      parse: (raw, frozenSpec) => validateArgsAgainstSchema(raw, frozenSpec.function.parameters as { properties?: Record<string, never>; required?: string[] }) as { ok: true; value: VoiceDesignInput } | { ok: false; code: string; detail: string },
      run: (input, ctx) => designer.run(input, ctx),
      toModel: (value) => value,
    });
  }
  const calls = new VoiceCallService({ db: deps.db, sirenCall: deps.sirenCall, surfacing: deps.surfacing, hotwords: deps.hotwords });
  registry.register({
    id: 'call_control',
    owner: 'voice',
    baselineOrder: 25,
    definition: () => CALL_CONTROL_DEFINITION,
    memoryOnlyAllowed: true,
    label: '通话控制',
    silent: false,
    quote: (db) => quoteBackgroundTool(db, 'call_control'),
    parse: (raw, frozenSpec) => validateArgsAgainstSchema(raw, frozenSpec.function.parameters as { properties?: Record<string, never>; required?: string[] }) as { ok: true; value: CallControlInput } | { ok: false; code: string; detail: string },
    run: (input, ctx) => calls.control(input, ctx),
    toModel: (value) => value,
  });
}
