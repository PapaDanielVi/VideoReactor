import { describe, expect, it } from 'vitest';
import {
  computeLayoutTransform,
  isVerticalVideo,
  LAYOUT_PRESETS,
} from '../src/shared/layouts';

describe('layouts', () => {
  it('detects vertical video dimensions accurately', () => {
    expect(isVerticalVideo(1080, 1920)).toBe(true);
    expect(isVerticalVideo(1920, 1080)).toBe(false);
    expect(isVerticalVideo(1080, 1080)).toBe(false);
    expect(isVerticalVideo(0, 1920)).toBe(false);
  });

  it('computes fullscreen and split transforms cleanly on 1920x1080', () => {
    const full = computeLayoutTransform('fullscreen', { baseWidth: 1920, baseHeight: 1080 });
    expect(full.positionX).toBe(0);
    expect(full.positionY).toBe(0);
    expect(full.boundsWidth).toBe(1920);
    expect(full.boundsHeight).toBe(1080);
    expect(full.boundsType).toBe('OBS_BOUNDS_SCALE_INNER');

    const split = computeLayoutTransform('reaction-split', { baseWidth: 1920, baseHeight: 1080 });
    expect(split.positionX).toBeGreaterThan(500);
    expect(split.positionX + split.boundsWidth).toBeLessThan(1920);
    expect(split.boundsHeight).toBeLessThan(1080);
  });

  it('keeps all presets inside canvas bounds across 720p, 1080p, and 1440p', () => {
    const canvases = [
      { baseWidth: 1280, baseHeight: 720 },
      { baseWidth: 1920, baseHeight: 1080 },
      { baseWidth: 2560, baseHeight: 1440 },
    ];

    for (const canvas of canvases) {
      for (const preset of LAYOUT_PRESETS) {
        const t = computeLayoutTransform(preset.id, canvas);
        expect(t.positionX).toBeGreaterThanOrEqual(0);
        expect(t.positionY).toBeGreaterThanOrEqual(0);
        expect(t.boundsWidth).toBeGreaterThan(0);
        expect(t.boundsHeight).toBeGreaterThan(0);
        expect(t.positionX + t.boundsWidth).toBeLessThanOrEqual(canvas.baseWidth);
        expect(t.positionY + t.boundsHeight).toBeLessThanOrEqual(canvas.baseHeight);
      }
    }
  });

  it('centers 9:16 shorts preset horizontally', () => {
    const shorts = computeLayoutTransform('shorts-center', { baseWidth: 1920, baseHeight: 1080 });
    const leftGap = shorts.positionX;
    const rightGap = 1920 - (shorts.positionX + shorts.boundsWidth);
    expect(Math.abs(leftGap - rightGap)).toBeLessThanOrEqual(1);
    expect(shorts.boundsHeight).toBeGreaterThan(shorts.boundsWidth);
  });
});
