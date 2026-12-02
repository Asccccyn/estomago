// 起声检测：只判定"有没有人在说话"这件声学事实，不决定何时把话发给模型（交棒由服务端的
// 同一控制器判定）。输入是每一帧上行音频的 RMS 与采样位置，输出三类事件：
// - onset：起声确认，或不足确认窗但已达到短促阈值的"嗯/好/对"——应开一个用户回合（input_start）；
// - voiced：一段无声之后重新有声——应续到当前回合（voice voiced=true，pos 为这段有声的起点）；
// - unvoiced：一段有声结束后持续无声达到阈值——应上报 voice voiced=false（pos 为无声的起点）。
// 回合被服务端收口（提交/作废/失败）后调用 reset，才允许下一次起声开新回合。

export interface VadEvent {
  type: 'onset' | 'voiced' | 'unvoiced';
  pos: number;
}

export interface VadConfig {
  confirmMs: number;
  shortBurstMs: number;
  unvoicedAfterMs: number;
  /** 有声判定的 RMS 阈值 */
  threshold: number;
}

export class OnsetDetector {
  private turnOpen = false;
  /** 服务端是否已知当前这段有声（未知时下一次有声要补一条 voiced） */
  private serverKnowsVoiced = false;
  /** C11：本回合已报过 unvoiced、正在等服务端 input_committed 回执期间，保留期间新起声的采样范围 */
  private awaitingTurnClose = false;
  private postUnvoicedBurst: { startPos: number; endPos: number; samples: number; ended: boolean } | null = null;
  private run: { startPos: number; samples: number } | null = null;
  private silenceSamples = 0;
  private readonly threshold: number;
  private readonly confirmSamples: number;
  private readonly shortBurstSamples: number;
  private readonly unvoicedSamples: number;

  constructor(config: VadConfig, sampleRate: number) {
    this.threshold = config.threshold;
    this.confirmSamples = Math.round((sampleRate * config.confirmMs) / 1000);
    this.shortBurstSamples = Math.round((sampleRate * config.shortBurstMs) / 1000);
    this.unvoicedSamples = Math.round((sampleRate * config.unvoicedAfterMs) / 1000);
  }

  /** 每帧上行音频调用一次（静音期间不调用）。pos 为这一帧的起始采样位置 */
  push(rms: number, pos: number, frameSamples: number): VadEvent[] {
    const events: VadEvent[] = [];
    if (rms > this.threshold) {
      if (!this.run) this.run = { startPos: pos, samples: 0 };
      this.run.samples += frameSamples;
      this.silenceSamples = 0;
      if (!this.turnOpen) {
        if (this.run.samples >= this.confirmSamples) {
          this.turnOpen = true;
          this.serverKnowsVoiced = true;
          this.awaitingTurnClose = false;
          this.postUnvoicedBurst = null;
          events.push({ type: 'onset', pos: this.run.startPos });
        }
      } else {
        if (this.awaitingTurnClose) {
          if (!this.postUnvoicedBurst || this.postUnvoicedBurst.ended) {
            this.postUnvoicedBurst = { startPos: this.run.startPos, endPos: pos + frameSamples, samples: this.run.samples, ended: false };
          } else {
            this.postUnvoicedBurst.endPos = pos + frameSamples;
            this.postUnvoicedBurst.samples += frameSamples;
          }
        }
        if (!this.serverKnowsVoiced) {
          this.serverKnowsVoiced = true;
          events.push({ type: 'voiced', pos: this.run.startPos });
        }
      }
      return events;
    }
    const ended = this.run;
    this.run = null;
    if (ended && this.postUnvoicedBurst && !this.postUnvoicedBurst.ended) {
      this.postUnvoicedBurst.ended = true;
      this.postUnvoicedBurst.endPos = ended.startPos + ended.samples;
    }
    if (ended && !this.turnOpen && ended.samples >= this.shortBurstSamples) {
      // 短促有声没撑到确认窗就结束了：同样起声，是不是有效发言交给 ASR
      this.turnOpen = true;
      this.serverKnowsVoiced = true;
      this.awaitingTurnClose = false;
      this.postUnvoicedBurst = null;
      events.push({ type: 'onset', pos: ended.startPos });
    }
    this.silenceSamples += frameSamples;
    if (this.turnOpen && this.serverKnowsVoiced && this.silenceSamples >= this.unvoicedSamples) {
      this.serverKnowsVoiced = false;
      this.awaitingTurnClose = true;
      events.push({ type: 'unvoiced', pos: Math.max(0, pos + frameSamples - this.silenceSamples) });
    }
    return events;
  }

  /**
   * C11：收到上一句 input_committed 时检查回执在途交叉窗内是否已出现新短句/新起声。
   * 若存在达到短句阈值的有声范围，保留其真实起点（必要时附带已结束位置）用于立即开启下一回合，
   * 避免 240ms 短句在 reset 中整句丢失。
   */
  consumeCommitCarryover(pos: number, committedEndPos = 0): { onsetPos: number; endedPos: number | null } | null {
    const burst = this.postUnvoicedBurst;
    const startPos = burst ? Math.max(burst.startPos, committedEndPos) : pos;
    if (burst && burst.endPos - startPos >= this.shortBurstSamples) {
      const endedPos = burst.ended && !this.serverKnowsVoiced ? burst.endPos : null;
      this.postUnvoicedBurst = null;
      this.turnOpen = true;
      this.awaitingTurnClose = endedPos !== null;
      this.serverKnowsVoiced = endedPos === null;
      return { onsetPos: startPos, endedPos };
    }
    this.reset(pos);
    return null;
  }

  /**
   * 回合已被服务端收口：允许下一次起声开新回合。
   * 收口时她若还在说，新回合的起点从 pos 算（确认窗重新计），不回头认领上一回合的音频。
   */
  reset(pos: number): void {
    this.turnOpen = false;
    this.serverKnowsVoiced = false;
    this.awaitingTurnClose = false;
    this.postUnvoicedBurst = null;
    if (this.run) this.run = { startPos: pos, samples: 0 };
  }

  /** 静音期间清空尚未跨过确认窗的候选起声，防止解除静音后把静音前的 onset_pos 带进来（§5.10） */
  clearPending(): void {
    // 静音收齐此前的候选音频。若明确要求等待，解除静音后的新起声要报给同一回合。
    this.serverKnowsVoiced = false;
    this.run = null;
    this.silenceSamples = 0;
    this.postUnvoicedBurst = null;
  }

  get isOpen(): boolean {
    return this.turnOpen;
  }
}
