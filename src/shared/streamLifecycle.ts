export interface VideoSourceIdentity {
  videoId: string;
  src: string;
}

export interface StallCheckInput {
  streamingWanted: boolean;
  connected: boolean;
  videoPaused: boolean;
  videoReadyState: number;
  isAd: boolean;
  framesEncoded: number;
  trackEnded: boolean;
}

export function isYouTubeHostUrl(url?: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === 'https:' &&
      (parsed.hostname === 'www.youtube.com' ||
        parsed.hostname === 'youtube.com' ||
        parsed.hostname === 'm.youtube.com')
    );
  } catch {
    return false;
  }
}

export function isYouTubeVideoPageUrl(url?: string): boolean {
  if (!isYouTubeHostUrl(url)) return false;
  try {
    const parsed = new URL(url!);
    return (
      (parsed.pathname === '/watch' && Boolean(parsed.searchParams.get('v'))) ||
      parsed.pathname.startsWith('/shorts/') ||
      parsed.pathname.startsWith('/live/')
    );
  } catch {
    return false;
  }
}

export function hasVideoSourceChanged(
  prev: VideoSourceIdentity | null,
  next: VideoSourceIdentity
): boolean {
  if (!prev) return Boolean(next.src || next.videoId);
  if (next.videoId && prev.videoId && next.videoId !== prev.videoId) {
    return true;
  }
  if (next.src && prev.src && next.src !== prev.src) {
    return true;
  }
  if (Boolean(next.videoId) !== Boolean(prev.videoId)) {
    return true;
  }
  return false;
}

/**
 * Tracks consecutive stalled stats polls while a YouTube video is actively
 * playing so the capture pipeline can self-heal if Chrome freezes captureStream()
 * after an MSE source swap.
 */
export class StreamStallWatchdog {
  private lastFramesEncoded = -1;
  private stalledTicks = 0;
  private readonly thresholdTicks: number;

  constructor(thresholdTicks = 4) {
    this.thresholdTicks = Math.max(2, thresholdTicks);
  }

  reset(): void {
    this.lastFramesEncoded = -1;
    this.stalledTicks = 0;
  }

  /**
   * Returns true when a recovery renegotiation should be triggered.
   */
  observe(input: StallCheckInput): boolean {
    if (!input.streamingWanted || !input.connected) {
      this.reset();
      return false;
    }

    if (input.trackEnded) {
      this.reset();
      return true;
    }

    if (input.videoPaused || input.isAd || input.videoReadyState < 2) {
      this.stalledTicks = 0;
      this.lastFramesEncoded = input.framesEncoded;
      return false;
    }

    if (this.lastFramesEncoded >= 0 && input.framesEncoded <= this.lastFramesEncoded) {
      this.stalledTicks += 1;
      if (this.stalledTicks >= this.thresholdTicks) {
        this.reset();
        return true;
      }
    } else {
      this.stalledTicks = 0;
      this.lastFramesEncoded = input.framesEncoded;
    }

    return false;
  }
}
