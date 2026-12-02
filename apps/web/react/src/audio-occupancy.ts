// audio-occupancy.ts（复审 D13）：页面唯一音频输出占用协调器。
// - 通话（含最小化气泡期间）、聊天语音条（VoiceBar）与附件试听共用同一占用边界；
// - 进入通话立即暂停所有语音条与试听，通话期间拒绝并发起播；
// - 同一条语音条/试听开播时自动暂停上一个音频元素；
// - 仅在同一助手回合的多条连续语音条自然结束时顺延播放下一条（绝不自动重放历史消息）。
export class AudioOccupancy {
  private callActive = false;
  private activeElement: HTMLAudioElement | null = null;

  get isCallActive(): boolean {
    return this.callActive;
  }

  setCallActive(active: boolean): void {
    this.callActive = active;
    if (active) this.pauseAll();
  }

  pauseAll(): void {
    try {
      this.activeElement?.pause();
    } catch { /* ignore */ }
    this.activeElement = null;
    if (typeof document !== 'undefined') {
      document.querySelectorAll('audio').forEach((el) => {
        try {
          el.pause();
        } catch { /* ignore */ }
      });
    }
  }

  acquire(el: HTMLAudioElement): { ok: true } | { ok: false; reason: 'call_active' } {
    if (this.callActive) return { ok: false, reason: 'call_active' };
    if (this.activeElement && this.activeElement !== el) {
      try {
        this.activeElement.pause();
      } catch { /* ignore */ }
    }
    if (typeof document !== 'undefined') {
      document.querySelectorAll('audio').forEach((other) => {
        if (other !== el && !other.paused) {
          try {
            other.pause();
          } catch { /* ignore */ }
        }
      });
    }
    this.activeElement = el;
    return { ok: true };
  }

  release(el: HTMLAudioElement): void {
    if (this.activeElement === el) this.activeElement = null;
  }

  /**
   * 同一助手回合的连续多条语音条自然结束时，自动续播紧随其后的下一条；
   * 不跨回合、不自动重放历史消息、通话中不续播。
   */
  advanceIfQueued(endedEl: HTMLAudioElement): boolean {
    this.release(endedEl);
    if (this.callActive || typeof document === 'undefined') return false;
    const turnId = endedEl.dataset?.voiceTurnId;
    if (!turnId) return false;
    const all = Array.from(document.querySelectorAll<HTMLAudioElement>('audio[data-voice-bar="1"]'));
    const idx = all.indexOf(endedEl);
    if (idx < 0 || idx + 1 >= all.length) return false;
    const next = all[idx + 1]!;
    if (next.dataset?.voiceTurnId !== turnId) return false;
    const lock = this.acquire(next);
    if (!lock.ok) return false;
    void next.play().catch(() => this.release(next));
    return true;
  }
}

export const pageAudioOccupancy = new AudioOccupancy();
