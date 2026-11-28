/**
 * Runs in YouTube's MAIN JS world so VideoReactor can inspect available
 * quality tiers and switch playback quality via #movie_player's internal API.
 */
interface YouTubeMoviePlayer extends HTMLElement {
  getAvailableQualityData?: () => Array<{
    quality?: string;
    qualityLabel?: string;
    isPlayable?: boolean;
  }>;
  getAvailableQualityLevels?: () => string[];
  getPlaybackQuality?: () => string;
  getPlaybackQualityLabel?: () => string;
  setPlaybackQuality?: (quality: string) => void;
  setPlaybackQualityRange?: (minQuality: string, maxQuality: string) => void;
}

const QUALITY_FALLBACK_LABELS: Record<string, string> = {
  highres: '4320p',
  hd2880: '2880p',
  hd2160: '2160p',
  hd1440: '1440p',
  hd1080: '1080p',
  hd720: '720p',
  large: '480p',
  medium: '360p',
  small: '240p',
  tiny: '144p',
  auto: 'Auto',
};

function getMoviePlayer(): YouTubeMoviePlayer | null {
  const shortsPlayer = document.querySelector<YouTubeMoviePlayer>(
    'ytd-reel-video-renderer[is-active] #shorts-player'
  );
  if (shortsPlayer && typeof shortsPlayer.getPlaybackQuality === 'function') {
    return shortsPlayer;
  }
  return document.getElementById('movie_player') as YouTubeMoviePlayer | null;
}

function readQualityInfo() {
  const player = getMoviePlayer();
  if (!player) {
    return {
      currentQuality: 'auto',
      currentQualityLabel: 'Auto',
      availableQualities: [] as Array<{ quality: string; label: string; isPlayable: boolean }>,
    };
  }

  const availableQualities: Array<{ quality: string; label: string; isPlayable: boolean }> = [];
  const seen = new Set<string>();

  try {
    const rawData = player.getAvailableQualityData?.();
    if (Array.isArray(rawData) && rawData.length > 0) {
      for (const item of rawData) {
        const quality = String(item?.quality ?? '');
        if (!quality || seen.has(quality)) continue;
        seen.add(quality);
        availableQualities.push({
          quality,
          label: String(item?.qualityLabel ?? QUALITY_FALLBACK_LABELS[quality] ?? quality),
          isPlayable: item?.isPlayable !== false,
        });
      }
    } else {
      const levels = player.getAvailableQualityLevels?.() ?? [];
      for (const quality of levels) {
        if (!quality || seen.has(quality)) continue;
        seen.add(quality);
        availableQualities.push({
          quality,
          label: QUALITY_FALLBACK_LABELS[quality] ?? quality,
          isPlayable: true,
        });
      }
    }
  } catch {
    // Ignore transient player initialization errors.
  }

  const currentQuality = String(player.getPlaybackQuality?.() ?? 'auto');
  const currentQualityLabel = String(
    player.getPlaybackQualityLabel?.() ||
      availableQualities.find((q) => q.quality === currentQuality)?.label ||
      QUALITY_FALLBACK_LABELS[currentQuality] ||
      currentQuality
  );

  return {
    currentQuality,
    currentQualityLabel,
    availableQualities,
  };
}

function applyQuality(quality: string) {
  const player = getMoviePlayer();
  if (!player) return readQualityInfo();

  try {
    if (quality === 'auto') {
      player.setPlaybackQualityRange?.('tiny', 'highres');
      player.setPlaybackQuality?.('auto');
    } else {
      player.setPlaybackQualityRange?.(quality, quality);
      player.setPlaybackQuality?.(quality);
    }
  } catch {
    // Ignore if player rejects an unplayable tier.
  }

  return readQualityInfo();
}

const BRIDGE_FLAG = '__videoReactorPageBridgeInstalled';
if (!(window as unknown as Record<string, unknown>)[BRIDGE_FLAG]) {
  (window as unknown as Record<string, unknown>)[BRIDGE_FLAG] = true;

  window.addEventListener('message', (event: MessageEvent) => {
    if (event.source !== window) return;
    const data = event.data as
      | { __vrBridge?: string; id?: string; action?: string; quality?: string }
      | undefined;
    if (!data || data.__vrBridge !== 'to-main' || !data.id) return;

    let result: unknown;
    if (data.action === 'getQualityInfo') {
      result = readQualityInfo();
    } else if (data.action === 'setQuality' && typeof data.quality === 'string') {
      result = applyQuality(data.quality);
    }

    window.postMessage(
      {
        __vrBridge: 'from-main',
        id: data.id,
        result,
      },
      '*'
    );
  });
}
