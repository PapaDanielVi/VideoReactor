import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdGateController, type AdGateSnapshot } from '../src/shared/adGate';

describe('AdGateController', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('freezes receiver and mutes audio during ads, with 200ms settle delay on ad end', () => {
    const events: AdGateSnapshot[] = [];
    const ctrl = new AdGateController({ mode: 'freeze', settleDelayMs: 200 }, { onChange: (s) => events.push(s) });

    ctrl.setAdActive(true);
    expect(ctrl.getSnapshot()).toMatchObject({
      adActive: true,
      gated: true,
      obsSourceVisible: true,
      receiverGateActive: true,
      receiverGateMode: 'freeze',
      audioMutedForAd: true,
    });

    ctrl.setAdActive(false);
    // Still gated during 200ms settle window
    expect(ctrl.getSnapshot().gated).toBe(true);

    vi.advanceTimersByTime(199);
    expect(ctrl.getSnapshot().gated).toBe(true);

    vi.advanceTimersByTime(1);
    expect(ctrl.getSnapshot()).toMatchObject({
      adActive: false,
      gated: false,
      obsSourceVisible: true,
      receiverGateActive: false,
      audioMutedForAd: false,
    });

    ctrl.dispose();
    expect(events.length).toBeGreaterThanOrEqual(2);
  });

  it('hides OBS source in hide mode and respects manual panic-hide precedence', () => {
    const ctrl = new AdGateController({ mode: 'hide', settleDelayMs: 100 }, { onChange: () => {} });

    ctrl.setAdActive(true);
    expect(ctrl.getSnapshot().obsSourceVisible).toBe(false);
    expect(ctrl.getSnapshot().receiverGateMode).toBe('hide');

    // Creator activates manual panic hide while ad is playing
    ctrl.setManualHidden(true);
    ctrl.setAdActive(false);
    vi.advanceTimersByTime(150);

    // Ad ended, but OBS source must STAY hidden because manual panic-hide is on
    expect(ctrl.getSnapshot().gated).toBe(false);
    expect(ctrl.getSnapshot().obsSourceVisible).toBe(false);

    // Creator clears manual panic hide
    ctrl.setManualHidden(false);
    expect(ctrl.getSnapshot().obsSourceVisible).toBe(true);

    ctrl.dispose();
  });

  it('does not gate audio or video in passthrough mode', () => {
    const ctrl = new AdGateController({ mode: 'passthrough' }, { onChange: () => {} });
    ctrl.setAdActive(true);
    expect(ctrl.getSnapshot()).toMatchObject({
      adActive: true,
      gated: false,
      obsSourceVisible: true,
      receiverGateActive: false,
      audioMutedForAd: false,
    });
    ctrl.dispose();
  });
});
