export type VideoCodecPreference = 'h264' | 'vp9' | 'vp8';

export interface RtpCodecLike {
  mimeType: string;
  clockRate?: number;
  sdpFmtpLine?: string;
}

export interface BitrateProfile {
  minKbps: number;
  startKbps: number;
  maxKbps: number;
}

/**
 * Computes localhost WebRTC bitrate targets scaled to the active YouTube
 * resolution so 1080p60, 1440p60, and 4K60 streams stay sharp without
 * congestion ramp-up blur.
 */
export function bitrateForResolution(
  width: number,
  height: number,
  overrideMaxKbps?: number
): BitrateProfile {
  const maxDim = Math.max(width, height);
  const minDim = Math.min(width, height);

  let autoMaxKbps: number;
  if (maxDim >= 3840 || minDim >= 2160) {
    autoMaxKbps = 35_000;
  } else if (maxDim >= 2560 || minDim >= 1440) {
    autoMaxKbps = 22_000;
  } else if (maxDim >= 1920 || minDim >= 1080) {
    autoMaxKbps = 12_000;
  } else if (maxDim >= 1280 || minDim >= 720) {
    autoMaxKbps = 7_000;
  } else {
    autoMaxKbps = 4_500;
  }

  const maxKbps =
    overrideMaxKbps && overrideMaxKbps > 0 ? Math.max(1_000, overrideMaxKbps) : autoMaxKbps;
  const startKbps = Math.round(maxKbps * 0.7);
  const minKbps = Math.round(Math.min(maxKbps * 0.35, 8_000));

  return { minKbps, startKbps, maxKbps };
}

/**
 * Reorders available WebRTC video codecs so hardware-accelerated profiles
 * (H.264 by default for VideoToolbox/NVENC/AMF/QuickSync) are preferred while
 * retaining auxiliary/fallback codecs in original relative order.
 */
export function selectPreferredVideoCodecs<T extends RtpCodecLike>(
  codecs: readonly T[],
  preference: VideoCodecPreference
): T[] {
  const targetMime =
    preference === 'h264'
      ? 'video/h264'
      : preference === 'vp9'
        ? 'video/vp9'
        : 'video/vp8';

  const preferred: T[] = [];
  const rest: T[] = [];

  for (const codec of codecs) {
    if (codec.mimeType.toLowerCase() === targetMime) {
      preferred.push(codec);
    } else {
      rest.push(codec);
    }
  }

  if (preference === 'h264') {
    // Prefer High / Main / Constrained Baseline level 4.x+ profiles first.
    preferred.sort((a, b) => scoreH264Profile(b.sdpFmtpLine) - scoreH264Profile(a.sdpFmtpLine));
  }

  return [...preferred, ...rest];
}

function scoreH264Profile(fmtp?: string): number {
  if (!fmtp) return 0;
  const lower = fmtp.toLowerCase();
  let score = 0;
  if (lower.includes('packetization-mode=1')) score += 20;
  if (lower.includes('profile-level-id=6400')) score += 15; // High profile
  else if (lower.includes('profile-level-id=4d00')) score += 12; // Main profile
  else if (lower.includes('profile-level-id=42e0')) score += 10; // Constrained Baseline
  else if (lower.includes('profile-level-id=4200')) score += 8;
  return score;
}

/**
 * Injects x-google-min-bitrate / start-bitrate / max-bitrate into the video
 * m-line fmtp parameters so Chrome's WebRTC engine starts sharp immediately
 * over localhost rather than ramping up from 300 kbps.
 */
export function mungeSdpBitrate(sdp: string, profile: BitrateProfile): string {
  const lines = sdp.split(/\r?\n/);
  const result: string[] = [];
  let inVideoSection = false;
  const videoPayloadTypes = new Set<string>();
  const existingFmtpPayloadTypes = new Set<string>();

  for (const line of lines) {
    if (line.startsWith('m=')) {
      inVideoSection = line.startsWith('m=video ');
    } else if (inVideoSection && line.startsWith('a=rtpmap:')) {
      const match = /^a=rtpmap:(\d+)\s+([A-Za-z0-9_-]+)\//.exec(line);
      if (match) {
        const codec = match[2].toLowerCase();
        if (codec === 'h264' || codec === 'vp9' || codec === 'vp8' || codec === 'av1') {
          videoPayloadTypes.add(match[1]);
        }
      }
    } else if (inVideoSection && line.startsWith('a=fmtp:')) {
      const match = /^a=fmtp:(\d+)\s+/.exec(line);
      if (match) {
        existingFmtpPayloadTypes.add(match[1]);
      }
    }
  }

  const bitrateParams =
    `x-google-min-bitrate=${profile.minKbps};` +
    `x-google-start-bitrate=${profile.startKbps};` +
    `x-google-max-bitrate=${profile.maxKbps}`;

  inVideoSection = false;
  for (const line of lines) {
    if (line.startsWith('m=')) {
      inVideoSection = line.startsWith('m=video ');
      result.push(line);
      continue;
    }

    if (inVideoSection && line.startsWith('a=fmtp:')) {
      const match = /^a=fmtp:(\d+)\s+(.*)$/.exec(line);
      if (match && videoPayloadTypes.has(match[1])) {
        const cleaned = match[2]
          .split(';')
          .map((part) => part.trim())
          .filter(
            (part) =>
              part.length > 0 &&
              !part.startsWith('x-google-min-bitrate=') &&
              !part.startsWith('x-google-start-bitrate=') &&
              !part.startsWith('x-google-max-bitrate=')
          );
        cleaned.push(bitrateParams);
        result.push(`a=fmtp:${match[1]} ${cleaned.join(';')}`);
        continue;
      }
    }

    result.push(line);

    if (inVideoSection && line.startsWith('a=rtpmap:')) {
      const match = /^a=rtpmap:(\d+)\s+/.exec(line);
      if (match && videoPayloadTypes.has(match[1]) && !existingFmtpPayloadTypes.has(match[1])) {
        result.push(`a=fmtp:${match[1]} ${bitrateParams}`);
        existingFmtpPayloadTypes.add(match[1]);
      }
    }
  }

  return result.join('\r\n');
}
