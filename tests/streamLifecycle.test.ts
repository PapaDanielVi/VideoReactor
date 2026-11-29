import { describe, expect, it } from 'vitest';
import {
  hasVideoSourceChanged,
  isYouTubeHostUrl,
  isYouTubeVideoPageUrl,
  StreamStallWatchdog,
} from '../src/shared/streamLifecycle';

describe('streamLifecycle', () => {
  it('classifies YouTube hosts and video pages accurately', () => {
    expect(isYouTubeHostUrl('https://www.youtube.com/')).toBe(true);
    expect(isYouTubeHostUrl('https://m.youtube.com/watch?v=abc123')).toBe(true);
    expect(isYouTubeHostUrl('https://google.com')).toBe(false);
    expect(isYouTubeHostUrl('http://www.youtube.com/watch?v=abc123')).toBe(false);

    expect(isYouTubeVideoPageUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe(true);
    expect(isYouTubeVideoPageUrl('https://www.youtube.com/shorts/abcdef12345')).toBe(true);
    expect(isYouTubeVideoPageUrl('https://www.youtube.com/live/xyz987')).toBe(true);
    expect(isYouTubeVideoPageUrl('https://www.youtube.com/')).toBe(false);
    expect(isYouTubeVideoPageUrl('https://www.youtube.com/results?search_query=test')).toBe(false);
  });

  it('detects SPA video ID changes and MSE blob src swaps', () => {
    expect(
      hasVideoSourceChanged(
        { videoId: 'aaa', src: 'blob:https://www.youtube.com/111' },
        { videoId: 'bbb', src: 'blob:https://www.youtube.com/111' }
      )
    ).toBe(true);

    expect(
      hasVideoSourceChanged(
        { videoId: 'aaa', src: 'blob:https://www.youtube.com/111' },
        { videoId: 'aaa', src: 'blob:https://www.youtube.com/222' }
      )
    ).toBe(true);

    expect(
      hasVideoSourceChanged(
        { videoId: 'aaa', src: 'blob:https://www.youtube.com/111' },
        { videoId: 'aaa', src: 'blob:https://www.youtube.com/111' }
      )
    ).toBe(false);
  });

  it('triggers stall recovery when frames stop encoding during active playback', () => {
    const watchdog = new StreamStallWatchdog(3);
    const base = {
      streamingWanted: true,
      connected: true,
      videoPaused: false,
      videoReadyState: 4,
      isAd: false,
      framesEncoded: 100,
      trackEnded: false,
    };

    // Normal frame progression never triggers recovery.
    expect(watchdog.observe({ ...base, framesEncoded: 100 })).toBe(false);
    expect(watchdog.observe({ ...base, framesEncoded: 130 })).toBe(false);
    expect(watchdog.observe({ ...base, framesEncoded: 160 })).toBe(false);

    // Paused video never triggers recovery.
    expect(watchdog.observe({ ...base, videoPaused: true, framesEncoded: 160 })).toBe(false);
    expect(watchdog.observe({ ...base, videoPaused: true, framesEncoded: 160 })).toBe(false);
    expect(watchdog.observe({ ...base, videoPaused: true, framesEncoded: 160 })).toBe(false);

    // Frozen framesEncoded during active playback triggers on threshold (3rd stalled tick).
    expect(watchdog.observe({ ...base, framesEncoded: 160 })).toBe(false);
    expect(watchdog.observe({ ...base, framesEncoded: 160 })).toBe(false);
    expect(watchdog.observe({ ...base, framesEncoded: 160 })).toBe(true);

    // Ended track triggers immediately.
    expect(watchdog.observe({ ...base, trackEnded: true })).toBe(true);
  });
});
