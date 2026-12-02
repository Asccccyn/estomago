// ESTOMAGO_CHAT_EXEC_V1 §03.6（WP3/M2）：统一媒体输入投影器——全部入口（本轮输入/同窗追赶/
// 人工选集/轨迹恢复）经同一实现把"消息修订+附件"变成驱动输入。
// 两层形态严格分离：
//  - 内部投影（轨迹/payload_json 证据持久形态）：asset_image 引用块——不含 Base64（§6.2）；
//  - 发送物化（runner 边界）：从不可变文件确定性物化为 Provider 图像块；同资产同字节 → 同投影，
//    append-only 断言在物化形态上执行（§6.2：不拿未含图旧对象与新多模态对象比较后忽略失败）。
// 视觉能力门：所选型号未核实支持图片 → MODEL_VISION_UNAVAILABLE（消息保存、回复明确阻断，
// 不静默丢图、不切模型）。语音：无转写不空输入唤起模型（MEDIA_TRANSCRIPTION_FAILED）。
import type { ToolExecResult } from '../capabilities/contracts.ts';
import { VOICE_WITHOUT_TRANSCRIPT } from './voice-publication.ts';
import type { MediaService } from './assets.ts';
import { modelImageView } from './model-view.ts';

/** 内部引用块（不直接传给 Provider；持久形态） */
export type AssetImageRefBlock = { type: 'asset_image'; asset_id: string; projection_version: 'v1' };
export type ProjectedBlock = { type: 'text'; text: string } | AssetImageRefBlock;
export const PROJECTION_VERSION = 'v1' as const;

export type RevisionAttachment = { asset_id: string; presentation: string; caption: string | null; derived_text: string | null; derived_source: string | null };

/** 消息修订 → 内部投影块。语音带转写→标注来源的文本块；图片/表情→asset_image 引用块。
 *  相册重构 P5（2026-11-08 宿主用户裁定，撤销 2026-10-18 textOnly）：图片/表情一律产出
 *  真实视觉引用块（发送边界物化）；语音转写本就是文本，照常携带。
 *  JOINT-VOICE-20261022（04 voice_model_view）：当前输入语音块带 audio_ref+时长；
 *  转写未就绪且 oído 可听→结构化语音引用消息进入（可调 oido_analyze，非空输入）；
 *  无听觉能力→保持阻断语义。历史消息投影形状零变化（缓存前缀不可变）。 */
/** R3″（2026-10-24，RE-08）：分页按**实际紧凑 JSON UTF-8 字节**预算切页——4 字节汉字/
 *  转义字符不再凭字符数破 8192B 门；包装与游标一并计入。 */
export const TRANSCRIPT_PAGE_BUDGET_BYTES = 8192;

/** JSON 字符串转义后的 UTF-8 字节数（与 JSON.stringify 单段输出一致：控制字符 \u00XX 转六字符、
 *  引号反斜杠双写、其余按原字符 UTF-8 字节数；DEL 不转义）。 */
export function jsonEscapedByteLength(text: string): number {
  let n = 0;
  for (const ch of text) {
    const c = ch.codePointAt(0)!;
    if (c < 0x20) n += 6; // \uXXXX
    else if (ch === '"' || ch === '\\') n += 2;
    else n += Buffer.byteLength(ch, 'utf8');
  }
  return n;
}

/** 按字节预算从 offsetChars 起切一页：页文本序列化字节 + overhead ≤ budget。
 *  确定性：同文本同 offset 同预算 → 同页（游标可复现）。 */
export function sliceByByteBudget(text: string, offsetChars: number, budgetBytes: number, overheadBytes: number): { pageText: string; nextOffset: number; done: boolean } {
  const chars = [...text];
  if (offsetChars >= chars.length) return { pageText: '', nextOffset: offsetChars, done: true };
  const room = Math.max(0, budgetBytes - overheadBytes);
  let used = 0;
  let end = offsetChars;
  for (; end < chars.length; end++) {
    const ch = chars[end]!;
    const c = ch.codePointAt(0)!;
    const cost = c < 0x20 ? 6 : (ch === '"' || ch === '\\') ? 2 : Buffer.byteLength(ch, 'utf8');
    if (used + cost > room) break;
    used += cost;
  }
  if (end === offsetChars) return { pageText: '', nextOffset: offsetChars, done: false }; // 预算耗尽无进展——调用方按超限如实报
  const pageText = chars.slice(offsetChars, end).join('');
  return { pageText, nextOffset: end, done: end >= chars.length };
}

/** C07：按 S 透传的降级原因给出准确说明；未标明原因时使用中性「未获完整终稿」，不臆测超时 */
function describeDegradedAsr(derivedSource: string | null): string {
  if (derivedSource === 'siren:call:degraded:final_timeout') {
    return '识别等待终稿超时，已按最后可用文本降级保留，尾部可能有缺漏';
  }
  if (derivedSource === 'siren:call:degraded:stream_closed_without_final') {
    return '识别连接在终稿前断开，已按最后可用文本降级保留，尾部可能有缺漏';
  }
  return '识别未获完整终稿，已按最后可用文本降级保留，尾部可能有缺漏';
}

// R3″b（2026-10-24）：续读可用性默认 false——能力未经窗口核实时不宣传（诚实默认）；
// 生产装配（supervisor）一律显式传入 windowHasTool 实值，默认只影响无窗口上下文的直接调用。
export function projectRevisionBlocks(content: string, attachments: RevisionAttachment[], opts: { authoredVoice?: boolean; isCurrentInput?: boolean; hearing?: { available: boolean }; voiceDurations?: Map<string, number | null>; voiceObservations?: ReadonlyMap<string, string>; transcriptContinuationAvailable?: boolean; voiceRefUnique?: boolean; compactCallVoice?: boolean } = {}): { blocks: ProjectedBlock[]; hasImage: boolean; hasVoiceWithoutTranscript: boolean } {
  const withDefaults = { transcriptContinuationAvailable: false, ...opts };
  const isCurrentInput = opts.isCurrentInput === true;
  const hearing = opts.hearing?.available === true;
  const compactCallVoice = opts.compactCallVoice === true;
  const blocks: ProjectedBlock[] = [];
  if (content.length > 0) blocks.push({ type: 'text', text: content });
  let hasImage = false;
  let hasVoiceWithoutTranscript = false;
  for (const a of attachments) {
    if (a.presentation === 'voice') {
      if (opts.authoredVoice && content.trim()) continue;
      const durMs = opts.voiceDurations?.get(a.asset_id);
      const durText = typeof durMs === 'number' ? `${Math.round(durMs)}ms` : '时长未知';
      // §3.3/§8.1：转写是派生文字——带来源标记进入模型；原音频不再另计模型音频 token。
      // 转写只在投影里出现一次（不进 message.content/attachment 双份）。
      // R3′（2026-10-23）：长转写分页；R3″（2026-10-24，RE-08）：按序列化字节切首页——
      // 4 字节/转义字符同样受 8192B 预算约束；续读提示只在本窗工具确有 transcript_read 时
      // 给出（旧冻结窗无此工具=如实受限提示，不宣传不存在的读取能力、不静默丢正文）。
      if (a.derived_text && a.derived_text.trim().length > 0) {
        // B4（2026-11-04）+ C07（2026-11-29）：通话正常轮只留简短转写与必要事实（时长/多目标真实 audio_ref/降级事实），
        // 固定 oido_analyze 工具说明已移至首次/新窗边界（LIVE_CALL_FACT），不再每轮重复原声/深听尾注。
        const isDegraded = a.derived_source === 'siren:call:degraded' || (a.derived_source?.startsWith('siren:call:degraded:') ?? false);
        const displaySource = isDegraded ? 'siren:call|降级转写' : (a.derived_source ?? 'unspecified');
        const uniqueTarget = opts.voiceRefUnique !== false;
        const degradedReasonText = isDegraded && isCurrentInput ? describeDegradedAsr(a.derived_source) : '';
        const sourceLine = compactCallVoice && isCurrentInput
          ? `[语音转写|${displaySource}|非亲笔][${durText}${!uniqueTarget ? `|est:${a.asset_id}` : ''}]`
          : `[语音转写|${displaySource}|非亲笔]`;
        let tailLine = '';
        if (compactCallVoice && isCurrentInput) {
          tailLine = degradedReasonText ? `\n[${degradedReasonText}]` : '';
        } else {
          const degradedNote = degradedReasonText ? `；${degradedReasonText}` : '';
          const oidoHint = uniqueTarget
            ? '语气/声音证据须用 oido_analyze 查询（不带编号即默认本条）'
            : `语气/声音证据须用 oido_analyze(audio_ref="est:${a.asset_id}") 查询`;
          tailLine = hearing && isCurrentInput
            ? `\n[原声 ${durText} 已保留；${oidoHint}，转写不含语气${degradedNote}]`
            : (degradedReasonText ? `\n[${degradedReasonText}]` : '');
        }
        if (withDefaults.transcriptContinuationAvailable === true) {
          const sliced = sliceByByteBudget(a.derived_text, 0, TRANSCRIPT_PAGE_BUDGET_BYTES, jsonEscapedByteLength(sourceLine) + jsonEscapedByteLength(tailLine) + 640);
          const moreHint = sliced.done ? '' : `\n[转写第 1/? 页（共 ${[...a.derived_text].length} 字，字节预算分页）；续读用 transcript_read（缺省即本条语音；无 cursor 从头，翻页传上页 next_cursor）]`;
          blocks.push({ type: 'text', text: `${sourceLine}\n${sliced.pageText}${moreHint}${tailLine}` });
        } else {
          const sliced = sliceByByteBudget(a.derived_text, 0, TRANSCRIPT_PAGE_BUDGET_BYTES, jsonEscapedByteLength(sourceLine) + jsonEscapedByteLength(tailLine) + 640);
          const limitedHint = sliced.done ? '' : `\n[转写超一页；本窗工具不含续读能力——剩余部分需换新窗后读取，本窗未携带]`;
          blocks.push({ type: 'text', text: `${sourceLine}\n${sliced.pageText}${limitedHint}${tailLine}` });
        }
      } else if (isCurrentInput === true && hearing) {
        // 转写未就绪但听觉可用：有意义的结构化语音引用消息（非空输入），模型可按需深听
        blocks.push({ type: 'text', text: `[语音消息（转写未就绪）| 原声已保留 | ${durText}]\n仅有原声；需声音证据时用 oido_analyze（不带编号即默认本条），取得证据前不推断内容或语气。` });
      } else if (isCurrentInput === true) {
        hasVoiceWithoutTranscript = true; // 当前输入无转写且无听觉能力→不空输入唤起模型（门阻断）
      } else {
        // 历史语音无转写：如实占位（模型知道存在语音消息），不静默消失也不空输入阻断
        blocks.push({ type: 'text', text: VOICE_WITHOUT_TRANSCRIPT });
      }
      const observation = opts.voiceObservations?.get(a.asset_id);
      if (observation) blocks.push({ type: 'text', text: observation });
      continue;
    }
    // M02（包1 2026-11-15）：work=SVG/HTML 代码作品——模型视觉通道只收位图，作品以引用
    // 文本进投影（沙箱预览归前端 /api/v1/assets/:id/preview），不投 asset_image。
    if (a.presentation === 'work') {
      blocks.push({ type: 'text', text: `[代码作品 | est:${a.asset_id} | 沙箱预览 /api/v1/assets/${a.asset_id}/preview]（内容为 SVG/HTML，模型不直接看图；引用真实可回看）` });
      if (a.caption && a.caption.trim().length > 0) blocks.push({ type: 'text', text: `[附件说明] ${a.caption}` });
      continue;
    }
    // image / sticker：内部引用块（sticker 按 §8.2 以固定视觉派生版本送模型——位图在
    // 像素预算内即原件，超出时为缩小视图；GIF 不改）。
    // 相册重构 P5（宿主用户 2026-11-08 裁定，撤销 2026-10-18 textOnly）：选集/历史图片一律
    // 真实携带（asset_image 块）；携带上限由装配层合并规划（context/carry-images.ts）。
    hasImage = true;
    blocks.push({ type: 'asset_image', asset_id: a.asset_id, projection_version: PROJECTION_VERSION });
    if (a.caption && a.caption.trim().length > 0) blocks.push({ type: 'text', text: `[附件说明] ${a.caption}` });
  }
  return { blocks, hasImage, hasVoiceWithoutTranscript };
}

export type ReadModelImage = (assetId: string) => { bytes: Buffer; mime: string } | Promise<{ bytes: Buffer; mime: string }>;
export type ModelImageBlock = { type: 'image'; source: { type:'base64'; media_type:'image/png'|'image/jpeg'|'image/gif'|'image/webp'; data:string } };

export async function materializeImage(assetId: string, readImage: ReadModelImage): Promise<ModelImageBlock> {
  const { bytes, mime } = await readImage(assetId);
  if (mime !== 'image/png' && mime !== 'image/jpeg' && mime !== 'image/gif' && mime !== 'image/webp') throw Error('ASSET_TYPE_UNSUPPORTED');
  // The stored original stays the record; the model sees it within the pixel budget.
  const view = await modelImageView(assetId, { bytes, mime });
  return { type:'image', source:{type:'base64',media_type:view.mime as ModelImageBlock['source']['media_type'],data:view.bytes.toString('base64')} };
}

/** Persist only references; image bytes belong to SDK/API send boundaries. */
export function toolResultContent(result: ToolExecResult): string | ProjectedBlock[] {
  const text = JSON.stringify(result.output);
  return result.ok && result.imageRefs?.length
    ? [{ type:'text', text }, ...result.imageRefs.map(asset_id => ({type:'asset_image' as const,asset_id,projection_version:PROJECTION_VERSION}))]
    : text;
}

export async function materializeBlocks(blocks: ProjectedBlock[], media: MediaService, readImage: ReadModelImage = id => media.readContentResolvingMaster(id, { modelImage: true })): Promise<Array<Record<string, unknown>>> {
  const out: Array<Record<string, unknown>> = [];
  for (const block of blocks) {
    if (block.type === 'text') out.push({type:'text',text:block.text});
    else out.push(await materializeImage(block.asset_id, readImage));
  }
  return out;
}

export async function materializeEnvelope<T extends { messages: Array<{ role: string; content: unknown }> }>(envelope: T, media: MediaService, readImage?: ReadModelImage): Promise<T> {
  const messages = [];
  for (const message of envelope.messages) {
    if (!Array.isArray(message.content) || !message.content.some(b => b?.type === 'asset_image')) messages.push(message);
    else messages.push({...message, content: await materializeBlocks(message.content as ProjectedBlock[],media,readImage)});
  }
  return {...envelope,messages};
}

/** 存储脱敏（§6.2 不把 Base64 复制进数据库）：wire 证据里 image source.data → sha256 指纹。 */
export function redactImageBlocksForStorage(payloadWireJson: string): { redactedJson: string; redactedImageCount: number } {
  let count = 0;
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      if (o.type === 'image' && o.source && typeof o.source === 'object') {
        const src = o.source as Record<string, unknown>;
        if (src.type === 'base64' && typeof src.data === 'string') {
          count++;
          // 资产字节哈希可对账（media_assets.content_sha256），Base64 本体不入库
          const sha = simpleSha(src.data);
          return { ...o, source: { ...src, data: `redacted:sha256-base64:${sha}`, data_redacted: true } };
        }
      }
      const out: Record<string, unknown> = {};
      for (const [k, val] of Object.entries(o)) out[k] = walk(val);
      return out;
    }
    return v;
  };
  return { redactedJson: JSON.stringify(walk(JSON.parse(payloadWireJson))), redactedImageCount: count };
}

// 轻 sha（FNV-1a 64bit hex）：仅作存储指纹对账用，非密码学（资产正身哈希在 media_assets 表）
function simpleSha(s: string): string {
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    h1 ^= s.charCodeAt(i); h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= (s.charCodeAt(i) + i) & 0xff; h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

// —— 视觉能力门（§6.1：使用经确认支持图片的确切型号；未核实=阻断，不静默丢图）——
type VisionCacheEntry = { supported: boolean | null; verifiedAt: number; verifiedMonotonicAt: number };
const visionCache = new Map<string, VisionCacheEntry>();
const DEFAULT_VISION_BASE_URL = 'https://openrouter.ai/api/v1';
const VISION_TTL_MS = 24 * 60 * 60 * 1000;
const VISION_LAST_GOOD_MAX_AGE_MS = 48 * 60 * 60 * 1000;

function visionApiRoot(baseUrl: string): string {
  return baseUrl.replace(/\/api\/v1\/?$/, '').replace(/\/$/, '');
}
function visionCacheKey(baseUrl: string, model: string): string {
  return JSON.stringify([visionApiRoot(baseUrl), model]);
}

/** 测试注入点（离线套件不打网络）。supported=null=未核实；默认源与 OR 配置一致。 */
export function setVisionSupportForTests(model: string, supported: boolean | null, baseUrl = DEFAULT_VISION_BASE_URL): void {
  recordVisionEvidence(visionCacheKey(baseUrl, model), supported);
}
export function clearVisionSupportCache(): void {
  visionCache.clear();
}

function recordVisionEvidence(key: string, supported: boolean | null): void {
  visionCache.set(key, { supported, verifiedAt: Date.now(), verifiedMonotonicAt: performance.now() });
}

/** 两种时钟取保守年龄；观测到硬过期或时钟异常即删除，回拨不能复活旧证据。 */
function currentVisionEvidence(key: string): { entry: VisionCacheEntry; age: number } | null {
  const entry = visionCache.get(key);
  if (!entry) return null;
  const wallAge = Date.now() - entry.verifiedAt;
  const monotonicAge = performance.now() - entry.verifiedMonotonicAt;
  const age = Math.max(wallAge, monotonicAge);
  if (wallAge < 0 || monotonicAge < 0 || !Number.isFinite(age) || age > VISION_LAST_GOOD_MAX_AGE_MS) {
    visionCache.delete(key);
    return null;
  }
  return { entry, age };
}

export function visionSupportCached(model: string, baseUrl = DEFAULT_VISION_BASE_URL): boolean | null {
  const hit = currentVisionEvidence(visionCacheKey(baseUrl, model));
  return hit && hit.age <= VISION_TTL_MS ? hit.entry.supported : null;
}

/** 临时刷新失败只能沿用同源、同型号的已核实支持证据；失败不延长证据期限。 */
function recentVerifiedVision(key: string): boolean | null {
  return currentVisionEvidence(key)?.entry.supported === true ? true : null;
}

/** 从 OR /models 元数据核实 input_modalities；已核实能力缓存 24 小时；临时不可达最多沿用 48 小时内的成功证据（与 prompt 缓存 TTL 无关）。 */
export async function refreshVisionSupport(baseUrl: string, model: string): Promise<boolean | null> {
  const key = visionCacheKey(baseUrl, model);
  let res: Response;
  try {
    res = await fetch(`${visionApiRoot(baseUrl)}/api/v1/models`, { signal: AbortSignal.timeout(4000) });
  } catch {
    // fetch 拒绝=网络/超时；不能因一次目录查询失败把已核实的图片历史整窗阻断。
    return recentVerifiedVision(key);
  }
  if (!res.ok) {
    if (res.status === 429 || (res.status >= 500 && res.status < 600)) return recentVerifiedVision(key);
    visionCache.delete(key);
    return null;
  }
  try {
    const data = await res.json() as { data?: Array<{ id?: string; architecture?: { input_modalities?: unknown } }> } | null;
    const row = Array.isArray(data?.data) ? data.data.find((m) => m?.id === model) : undefined;
    const mods = row?.architecture?.input_modalities;
    const validModalities = Array.isArray(mods) && mods.length > 0 && mods.every((m) => typeof m === 'string' && m.length > 0);
    if (!validModalities) {
      // 目录明确缺型号或形状无效=未核实；不能借旧 true 掩盖这次结果。
      visionCache.delete(key);
      return null;
    }
    const supported = (mods as string[]).includes('image');
    recordVisionEvidence(key, supported);
    return supported;
  } catch (error) {
    // 响应头已到后读取 body 仍可能断网/超时；与已读完整但 JSON 非法区分。
    if (error instanceof TypeError || (error instanceof Error && ['AbortError', 'TimeoutError'].includes(error.name))) {
      return recentVerifiedVision(key);
    }
    visionCache.delete(key);
    return null;
  }
}

// R05（2026-10-24）：CONSERVATIVE_IMAGE_TOKENS=1600 已随选集图片成本链退役——
// 历史选集 textOnly 投影按占位文本计费；当前输入计量由 §8 estimator（图片标
// unknown）与视觉能力门独立承担，本模块不再导出无消费者的保守常量。
