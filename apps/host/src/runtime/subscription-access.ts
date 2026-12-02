import type { SDKRateLimitInfo } from '@anthropic-ai/claude-agent-sdk';
import type { Config } from '../config/schema.ts';
import { selectRunner, type AgentRunner, type RunnerRunRequest, type RunnerRunResult, type RunnerSelection } from './runner.ts';
import { RuntimeSettingsService } from './runtime-settings.ts';
import { subscriptionRejected, subscriptionResetTime } from './sdk-subscription.ts';
import { ClaudeSdkRunner } from './runner-claude-sdk.ts';

import { OpenRouterConsent } from './openrouter-consent.ts';

export type AccessPolicy = 'configured' | 'subscription-first';

/** One host, two separately initialized model transports. An official quota rejection makes the paid fallback eligible
 * for an owner decision. Only the current reply can use that approval. */
export class SubscriptionAccessRunner implements AgentRunner {
  readonly interruptSupport = 'claimed' as const;
  readonly consent = new OpenRouterConsent();
  private sdk: RunnerSelection | null = null;
  private lastLimit: SDKRateLimitInfo | undefined;
  private actualEntry: AgentRunner['kind'] | null = null;
  private lastError: string | null = null;
  readonly config: Config;
  readonly settings: RuntimeSettingsService;
  private factory: (config: Config) => Promise<RunnerSelection>;
  private now: () => number;
  constructor(
    config: Config,
    settings: RuntimeSettingsService,
    factory: (config: Config) => Promise<RunnerSelection> = selectRunner,
    now: () => number = Date.now,
  ) {
    this.config = config; this.settings = settings; this.factory = factory; this.now = now;
    const saved = settings.get('sdk_subscription_limit');
    if (saved) this.lastLimit = JSON.parse(saved) as SDKRateLimitInfo;
  }

  policy(): AccessPolicy { return this.settings.accessPolicy(this.config.runtime.access_policy); }
  atSafeTurn<T>(work: () => Promise<T>): Promise<T> { return this.settings.atExecutionBoundary(() => this.consent.atReply(work)); }
  get kind(): AgentRunner['kind'] {
    return this.policy() === 'subscription-first' ? 'claude-agent-sdk' : this.config.runtime.provider as AgentRunner['kind'];
  }
  useOpenRouter(): boolean {
    const reset = subscriptionResetTime(this.lastLimit);
    return this.policy() === 'subscription-first' && subscriptionRejected(this.lastLimit) && reset !== null && reset > this.now();
  }
  canFallback(result: RunnerRunResult): boolean {
    return this.policy() === 'subscription-first' && result.errorCode === 'SDK_SUBSCRIPTION_EXHAUSTED'
      && subscriptionRejected(result.subscriptionLimit) && result.activityStarted === false;
  }
  authorizeOpenRouter(signal: AbortSignal, purpose: string, model: string, turnId?: string | null, replyTo?: string): Promise<boolean> {
    if (!subscriptionRejected(this.lastLimit)) return Promise.resolve(false);
    return this.consent.request(signal, purpose, model, subscriptionResetTime(this.lastLimit), this.now, turnId, replyTo);
  }
  status() {
    const reset = subscriptionResetTime(this.lastLimit);
    return { policy: this.policy(), actual_entry: this.actualEntry, last_error: this.lastError,
      next_entry: this.useOpenRouter() ? 'awaiting_owner_approval' : this.kind,
      subscription: { status: this.lastLimit?.status ?? 'unverified', limit_type: this.lastLimit?.rateLimitType ?? null,
        resets_at: reset === null ? null : new Date(reset).toISOString(),
        reset_state: reset === null ? 'unverified' : reset > this.now() ? 'waiting' : 'due_for_sdk_check',
        extra_usage: this.lastLimit?.isUsingOverage || this.lastLimit?.overageInUse ? 'active' : this.lastError === 'SDK_EXTRA_USAGE_ENABLED' ? 'enabled' : 'unverified' } };
  }

  async run(req: RunnerRunRequest): Promise<RunnerRunResult> {
    const sdkRequest = req.driver !== 'openrouter' && req.driver !== 'deepseek';
    const provider = sdkRequest ? 'claude-agent-sdk' : req.driver;
    const fallback = req.driver === 'openrouter' && this.policy() === 'subscription-first';
    if (fallback) {
      if (!await this.authorizeOpenRouter(req.abortController.signal, req.purpose, req.envelope.model) || req.abortController.signal.aborted) {
        return this.blocked('OR_OWNER_APPROVAL_MISSING');
      }
    }
    let selection: RunnerSelection;
    if (sdkRequest) {
      this.sdk ??= await this.factory({ ...this.config, runtime: { ...this.config.runtime, provider } });
      selection = this.sdk;
    } else {
      // Reads OR credentials only after host routing admission. No API credentials
      // are ever added to the SDK options or its child-process environment.
      selection = await this.factory({ ...this.config, runtime: { ...this.config.runtime, provider } });
    }
    if (selection.status === 'blocked') return this.blocked(selection.reasons[0]?.split('：')[0] ?? 'RUNTIME_NOT_READY');
    if (fallback && req.abortController.signal.aborted) return this.blocked('CANCELLED_BEFORE_DISPATCH');
    const result = await selection.runner.run(req);
    this.lastError = result.errorCode;
    if ((result.attempts ?? 0) > 0 || result.outcome === 'completed' || result.activityStarted) this.actualEntry = provider;
    if (result.subscriptionLimit) {
      this.lastLimit = result.subscriptionLimit;
      this.settings.set('sdk_subscription_limit', JSON.stringify(this.lastLimit));
    } else if (sdkRequest && result.outcome === 'completed') {
      this.lastLimit = undefined;
      this.settings.set('sdk_subscription_limit', null);
    }
    return result;
  }

  invalidateSdkSession(windowId: string): void {
    if (this.sdk?.status === 'ok' && this.sdk.runner instanceof ClaudeSdkRunner) this.sdk.runner.invalidateSession(windowId);
  }
  private blocked(code: string): RunnerRunResult {
    this.lastError = code;
    return { outcome: 'error', errorClassified: null, errorCode: code, errorMessage: code, sessionId: null, requestId: null, activityStarted: false, attempts: 0 };
  }
}
