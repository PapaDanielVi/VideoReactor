export type AdHandlingMode = 'freeze' | 'hide' | 'passthrough';

export interface AdGateSnapshot {
  adActive: boolean;
  gated: boolean;
  obsSourceVisible: boolean;
  receiverGateActive: boolean;
  receiverGateMode: 'freeze' | 'hide';
  audioMutedForAd: boolean;
}

export interface AdGateConfig {
  mode: AdHandlingMode;
  settleDelayMs?: number;
}

export interface AdGateHooks {
  onChange: (snapshot: AdGateSnapshot) => void;
}

/**
 * Coordinates ad-gating state across pre-roll/mid-roll ads, a short post-ad
 * settle delay (avoiding final ad frame flashes or audio pops), and manual
 * panic-hide precedence.
 */
export class AdGateController {
  private mode: AdHandlingMode;
  private readonly settleDelayMs: number;
  private readonly onChange: (snapshot: AdGateSnapshot) => void;

  private adActive = false;
  private gated = false;
  private manualHidden = false;
  private settleTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(config: AdGateConfig, hooks: AdGateHooks) {
    this.mode = config.mode;
    this.settleDelayMs = config.settleDelayMs ?? 200;
    this.onChange = hooks.onChange;
  }

  setMode(mode: AdHandlingMode): AdGateSnapshot {
    this.mode = mode;
    if (mode === 'passthrough') {
      this.clearSettleTimer();
      this.gated = false;
    } else if (this.adActive) {
      this.clearSettleTimer();
      this.gated = true;
    }
    return this.emit();
  }

  setManualHidden(hidden: boolean): AdGateSnapshot {
    this.manualHidden = hidden;
    return this.emit();
  }

  setAdActive(active: boolean): AdGateSnapshot {
    if (this.adActive === active) {
      return this.getSnapshot();
    }
    this.adActive = active;

    if (this.mode === 'passthrough') {
      this.clearSettleTimer();
      this.gated = false;
      return this.emit();
    }

    if (active) {
      this.clearSettleTimer();
      this.gated = true;
      return this.emit();
    }

    // Ad ended: keep gate active briefly so the final ad frame/audio settles.
    this.clearSettleTimer();
    if (this.settleDelayMs <= 0) {
      this.gated = false;
      return this.emit();
    }

    this.settleTimer = setTimeout(() => {
      this.settleTimer = null;
      if (!this.adActive) {
        this.gated = false;
        this.emit();
      }
    }, this.settleDelayMs);

    return this.getSnapshot();
  }

  getSnapshot(): AdGateSnapshot {
    const isHideMode = this.mode === 'hide';
    const isFreezeMode = this.mode === 'freeze';
    const obsHiddenByAd = isHideMode && this.gated;
    return {
      adActive: this.adActive,
      gated: this.gated,
      obsSourceVisible: !this.manualHidden && !obsHiddenByAd,
      receiverGateActive: (isFreezeMode || isHideMode) && this.gated,
      receiverGateMode: isHideMode ? 'hide' : 'freeze',
      audioMutedForAd: this.mode !== 'passthrough' && this.gated,
    };
  }

  dispose(): void {
    this.clearSettleTimer();
  }

  private clearSettleTimer(): void {
    if (this.settleTimer !== null) {
      clearTimeout(this.settleTimer);
      this.settleTimer = null;
    }
  }

  private emit(): AdGateSnapshot {
    const snap = this.getSnapshot();
    this.onChange(snap);
    return snap;
  }
}
