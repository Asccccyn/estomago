// server/routes/runtime-settings.ts（P07.2 第四批a）：聊天窗换模型/推理等级路由组。
// 自 server/http.ts 逐字搬迁：路径/方法/认证顺序/响应与错误码逐字保持。
import type { IncomingMessage, ServerResponse } from 'node:http';
import { json, readJson } from '../http-leaf.ts';
import { fetchOrModelMeta, effortsForModel, SDK_MODEL_OPTIONS, SDK_TO_API_MODEL, sdkEffortsForModel } from '../../runtime/runtime-settings.ts';
import { orModelIdIssue } from '../../config/schema.ts';
import type { RequestDeps } from '../http.ts';
import { SubscriptionAccessRunner } from '../../runtime/subscription-access.ts';

/** 运行时设置组：GET/PUT /api/v1/runtime-settings。 */
export async function handleRuntimeSettingsRoutes(req: IncomingMessage, res: ServerResponse, d: RequestDeps, route: string): Promise<void> {
// A live consent request is attached to the current execution. Reconnecting clients
// receive its current snapshot, never an earlier approval or a replay of chat content.
if (route === 'GET /api/v1/openrouter-consent' || route === 'POST /api/v1/openrouter-consent') {
  const consent = d.runnerSelection.status === 'ok' && d.runnerSelection.runner instanceof SubscriptionAccessRunner
    ? d.runnerSelection.runner.consent : null;
  if (req.method === 'POST') {
    const body = await readJson(req, d) as { id?: unknown; choice?: unknown } | null;
    if (!body || typeof body.id !== 'string' || (body.choice !== 'allow' && body.choice !== 'decline')) {
      return json(res, 400, { error: { code: 'INVALID_CONSENT', message: '请选择允许或拒绝本次请求。' } });
    }
    if (!consent?.decide(body.id, body.choice === 'allow')) {
      return json(res, 409, { error: { code: 'CONSENT_EXPIRED', message: '本次请求已结束或已处理。' } });
    }
    return json(res, 200, { resolved: true });
  }
  if (!consent) { res.writeHead(204); res.end(); return; }
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' });
  const send = () => {
    if (!res.destroyed && !res.write('data: ' + JSON.stringify(consent.current) + '\n\n')) res.destroy();
  };
  const unsubscribe = consent.subscribe(send);
  const heartbeat = setInterval(() => { if (!res.write(': ping\n\n')) res.destroy(); }, 15000);
  res.once('close', () => { clearInterval(heartbeat); unsubscribe(); });
  send();
  return;
}
// —— 2026-10-08 她裁定：聊天窗换模型/推理等级 ——
const rtGet = route === 'GET /api/v1/runtime-settings';
if (rtGet) {
  const cfg = d.config.openrouter;
  const effModel = d.settings ? d.settings.effectiveOrModel(cfg.model) : cfg.model;
  const effEffort = d.settings ? (d.settings.reasoningEffort() ?? 'default') : 'default';
  // 档位按当前生效模型的真实支持生成（OR 公开元数据；强制思考模型
  // 没有 none/minimal——此前静态全表会在这些模型上吃 400）
  let efforts: string[] | null = null;
  if (d.runnerSelection.status === 'ok' && d.runnerSelection.runner.kind === 'openrouter' && effModel) {
    const meta = await fetchOrModelMeta(cfg.base_url, effModel);
    efforts = effortsForModel(meta, effModel);
  }
  if (d.runnerSelection.status === 'ok' && d.runnerSelection.runner.kind === 'claude-agent-sdk') efforts = sdkEffortsForModel(d.settings?.effectiveSdkModel(d.config.runtime.model) ?? d.config.runtime.model);
  return json(res, 200, {
    driver: d.runnerSelection.status === 'ok' ? d.runnerSelection.runner.kind : 'unknown',
    configured_entry: d.config.runtime.provider,
    access: d.runnerSelection.status === 'ok' && d.runnerSelection.runner instanceof SubscriptionAccessRunner
      ? d.runnerSelection.runner.status() : { policy: d.settings?.accessPolicy(d.config.runtime.access_policy) ?? d.config.runtime.access_policy, actual_entry: null, subscription: { status: 'unverified' } },
    sdk_model: d.settings?.effectiveSdkModel(d.config.runtime.model) ?? d.config.runtime.model,
    sdk_model_options: SDK_MODEL_OPTIONS,
    sdk_proxy_configured: Boolean(d.config.runtime.subscription_proxy_url),
    sdk_login_verified: d.config.runtime.auth_and_billing_verified,
    or_model: { effective: effModel, override: d.settings?.orModel() ?? null, config_default: cfg.model },
    reasoning_effort: { effective: effEffort, override: d.settings?.reasoningEffort() ?? null, config_default: cfg.reasoning },
    model_options: cfg.model_options ?? [],
    effort_options: efforts ?? ['default'],
    effort_options_verified: efforts !== null,
    note: '模型、入口与思考等级从下一回合生效，沿用当前上下文；只有主动换窗或容量不足才需要历史选集',
  });
}
const rtPut = route === 'PUT /api/v1/runtime-settings';
if (rtPut) {
  if (!d.settings) return json(res, 503, { error: { code: 'unavailable', message: '运行时设置服务未接线' } });
  const body = (await readJson(req, d)) as { sdk_model?: unknown; or_model?: unknown; reasoning_effort?: unknown; access_policy?: unknown };
  if (body.access_policy !== undefined && !['configured', 'subscription-first'].includes(body.access_policy as string)) {
    return json(res, 422, { error: { code: 'invalid_access_policy', message: '接入策略必须为 configured 或 subscription-first' } });
  }
  if (body.access_policy !== undefined && body.access_policy !== d.settings.accessPolicy(d.config.runtime.access_policy)
    && d.config.runtime.provider === 'openrouter') {
    if (body.access_policy === 'subscription-first' && body.sdk_model === undefined) {
      const selected = typeof body.or_model === 'string' ? body.or_model : d.settings.effectiveOrModel(d.config.openrouter.model);
      body.sdk_model = Object.entries(SDK_TO_API_MODEL).find(([, api]) => api === selected)?.[0];
      if (!body.sdk_model) return json(res, 422, { error: { code: 'model_not_connected', message: '当前型号尚未接入 SDK，请先选择 Opus 4.6、Opus 5.5、Fable 5.1 或 Fable 5.2。' } });
    } else if (body.access_policy === 'configured' && body.or_model === undefined) {
      const selected = typeof body.sdk_model === 'string' ? body.sdk_model : d.settings.effectiveSdkModel(d.config.runtime.model);
      body.or_model = selected ? SDK_TO_API_MODEL[selected] : undefined;
      if (!body.or_model) return json(res, 422, { error: { code: 'model_not_connected', message: '当前 SDK 型号尚未接入 API 映射，请先选择 Opus 4.6、Opus 5.5、Fable 5.1 或 Fable 5.2。' } });
    }
  }
  if (body.sdk_model !== undefined && body.sdk_model !== null && !(SDK_MODEL_OPTIONS as readonly unknown[]).includes(body.sdk_model)) {
    return json(res, 422, { error: { code: 'invalid_sdk_model', message: 'SDK 当前接入 Opus 4.6、Opus 5.5、Fable 5.1 与 Fable 5.2。' } });
  }
  // WP-04（JFA-B05/CX-10/C-016）：两字段全验通过后一次性写入——
  // 任一失败 422 且零写入（不再逐字段先写先错）；or_model 按配置层
  // 同款形状门（orModelIdIssue：auto/latest/逗号拼单/未知形态拒）
  const nextModel: string | null | undefined = body.or_model !== undefined
    ? (body.or_model === null || body.or_model === ''
        ? null
        : typeof body.or_model === 'string' && body.or_model.trim().length > 0 && body.or_model.length <= 128
          ? body.or_model.trim()
          : undefined)
    : undefined;
  if (body.or_model !== undefined && nextModel === undefined) {
    return json(res, 422, { error: { code: 'invalid_model', message: 'or_model 必须是非空字符串或 null（回落默认）' } });
  }
  if (nextModel !== undefined && nextModel !== null) {
    const issue = orModelIdIssue(nextModel);
    if (issue) return json(res, 422, { error: { code: 'invalid_model', message: issue, field: 'or_model' } });
  }
  let nextEffort: string | null | undefined = body.reasoning_effort !== undefined
    ? (body.reasoning_effort === null || body.reasoning_effort === 'default'
        ? null
        : ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(body.reasoning_effort as string)
          ? (body.reasoning_effort as string)
          : undefined)
    : undefined;
  if (body.reasoning_effort !== undefined && nextEffort === undefined) {
    return json(res, 422, { error: { code: 'invalid_effort', message: 'reasoning_effort 必须是 default|none|minimal|low|medium|high|xhigh|max 或 null' } });
  }
  // FU-001（二次回访 2026-10-10）：按合并 patch 后的**真实生效对**
  // 校验——此前 null/default 清除回落配置默认的组合不经校验：
  // 模型清空回落 A+low、档位清空回落 B+high 均被 200 落库。候选
  // 模型=patch ?? override ?? 配置默认；候选档位=patch ?? override
  // ?? 配置默认 effort（含 model-only 继承）。元数据可及时校验；
  // 具体模型优先使用官方已核实档位；未知模型元数据不可达时拒绝新设置。
  const policy = body.access_policy ?? d.settings.accessPolicy(d.config.runtime.access_policy);
  const driver = policy === 'subscription-first' ? 'claude-agent-sdk' : d.config.runtime.provider;
  const candidateModel = driver === 'claude-agent-sdk'
    ? (body.sdk_model !== undefined ? body.sdk_model as string | null : d.settings.effectiveSdkModel(d.config.runtime.model)) ?? d.config.runtime.model
    : (nextModel !== undefined ? nextModel : d.settings.orModel()) ?? d.config.openrouter.model;
  const defEffort = driver === 'claude-agent-sdk' ? d.config.runtime.thinking.effort : (d.config.openrouter.reasoning as { effort?: unknown } | null | undefined)?.effort;
  const defEffortStr = typeof defEffort === 'string' && defEffort !== 'default' ? defEffort : null;
  const candidateEffort = (nextEffort !== undefined ? nextEffort : d.settings.reasoningEffort()) ?? defEffortStr;
  if ((body.or_model !== undefined || body.sdk_model !== undefined || body.access_policy !== undefined || body.reasoning_effort !== undefined) && candidateEffort !== null && candidateModel) {
    if (driver === 'openrouter' || driver === 'claude-agent-sdk') {
      const allowed = driver === 'claude-agent-sdk' ? sdkEffortsForModel(candidateModel) : effortsForModel(await fetchOrModelMeta(d.config.openrouter.base_url, candidateModel), candidateModel);
      if (!allowed) {
        return json(res, 422, { error: { code: 'effort_unverified', message: '当前模型的思考档位尚未核实，请稍后重试' } });
      }
      if (allowed && !allowed.includes(candidateEffort)) {
        return json(res, 422, { error: { code: 'effort_not_supported', message: `候选生效模型 ${candidateModel} 不支持思考档位 ${candidateEffort}`, supported: allowed } });
      }
    }
  }
  // FU-002（回访）：全验通过后**单事务**写入（setMany）——此前两字段
  // 各开事务，第二写失败后第一写已提交（半提交状态）
  const writes: Array<[string, string | null]> = [];
  if (body.access_policy !== undefined) writes.push(['access_policy', body.access_policy as string]);
  if (body.sdk_model !== undefined) writes.push(['sdk_model', body.sdk_model as string | null]);
  if (nextModel !== undefined) writes.push(['or_model', nextModel]);
  if (nextEffort !== undefined) writes.push(['reasoning_effort', nextEffort]);
  d.settings.setMany(writes);
  const cfg2 = d.config.openrouter;
  return json(res, 200, {
    or_model: { effective: d.settings.effectiveOrModel(cfg2.model), override: d.settings.orModel() },
    reasoning_effort: { effective: d.settings.reasoningEffort() ?? 'default', override: d.settings.reasoningEffort() },
  });
}
}
