export type VideoCodecPreference = 'h264' | 'vp9' | 'av1' | 'vp8';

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
 * Computes generous localhost WebRTC bitrate targets scaled to the active
 * YouTube resolution so 1080p60, 1440p60, and 4K60 streams stay visually
 * indistinguishable from YouTube itself without congestion ramp-up blur.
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
    autoMaxKbps = 50_000;
  } else if (maxDim >= 2560 || minDim >= 1440) {
    autoMaxKbps = 32_000;
  } else if (maxDim >= 1920 || minDim >= 1080) {
    autoMaxKbps = 20_000;
  } else if (maxDim >= 1280 || minDim >= 720) {
    autoMaxKbps = 10_000;
  } else {
    autoMaxKbps = 6_000;
  }

  const maxKbps =
    overrideMaxKbps && overrideMaxKbps > 0 ? Math.max(2_000, overrideMaxKbps) : autoMaxKbps;
  const startKbps = Math.round(maxKbps * 0.7);
  const minKbps = Math.round(maxKbps * 0.4);

  return { minKbps, startKbps, maxKbps };
}

/**
 * Reorders available WebRTC video codecs so the chosen codec (and highest
 * hardware-accelerated profile for H.264/VP9) is preferred while retaining
 * fallback codecs in relative order.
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
        : preference === 'av1'
          ? 'video/av1'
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
    preferred.sort((a, b) => scoreH264Profile(b.sdpFmtpLine) - scoreH264Profile(a.sdpFmtpLine));
  } else if (preference === 'vp9') {
    // Prefer profile-id=0 (widest hardware decode support across macOS/Windows CEF).
    preferred.sort((a, b) => scoreVp9Profile(b.sdpFmtpLine) - scoreVp9Profile(a.sdpFmtpLine));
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

function scoreVp9Profile(fmtp?: string): number {
  if (!fmtp) return 5;
  const lower = fmtp.toLowerCase();
  if (lower.includes('profile-id=0')) return 20;
  if (lower.includes('profile-id=2')) return 10;
  return 0;
}

/**
 * Injects b=AS, b=TIAS, and x-google-min/start/max-bitrate into the video
 * media section. Apply to BOTH local offer and remote answer SDPs so
 * Chromium's libwebrtc bandwidth estimator unlocks full localhost bitrate
 * immediately instead of clamping near 2.5 Mbps.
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
  const maxBps = profile.maxKbps * 1000;

  inVideoSection = false;
  let insertedBandwidth = false;

  for (const line of lines) {
    if (line.startsWith('m=')) {
      inVideoSection = line.startsWith('m=video ');
      insertedBandwidth = false;
      result.push(line);
      continue;
    }

    // Strip any existing b=AS / b=TIAS lines inside the video section before inserting ours.
    if (inVideoSection && (line.startsWith('b=AS:') || line.startsWith('b=TIAS:'))) {
      continue;
    }

    if (inVideoSection && !insertedBandwidth && line.startsWith('c=')) {
      result.push(line);
      result.push(`b=AS:${profile.maxKbps}`);
      result.push(`b=TIAS:${maxBps}`);
      insertedBandwidth = true;
      continue;
    }

    if (inVideoSection && !insertedBandwidth && line.startsWith('a=')) {
      result.push(`b=AS:${profile.maxKbps}`);
      result.push(`b=TIAS:${maxBps}`);
      insertedBandwidth = true;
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

/**
 * Configures Opus audio in the SDP for high-bitrate stereo music/reaction audio
 * (256 kbps stereo) instead of WebRTC's default voice-call mono compression.
 */
export function mungeOpusHighQuality(sdp: string, bitrateBps = 256_000): string {
  const lines = sdp.split(/\r?\n/);
  let inAudioSection = false;
  const opusPts = new Set<string>();
  const existingFmtpPts = new Set<string>();

  for (const line of lines) {
    if (line.startsWith('m=')) {
      inAudioSection = line.startsWith('m=audio ');
    } else if (inAudioSection && line.startsWith('a=rtpmap:')) {
      const match = /^a=rtpmap:(\d+)\s+opus\//i.exec(line);
      if (match) opusPts.add(match[1]);
    } else if (inAudioSection && line.startsWith('a=fmtp:')) {
      const match = /^a=fmtp:(\d+)\s+/.exec(line);
      if (match) existingFmtpPts.add(match[1]);
    }
  }

  if (opusPts.size === 0) return sdp;

  const opusExtras = [
    'stereo=1',
    'sprop-stereo=1',
    `maxaveragebitrate=${bitrateBps}`,
    'useinbandfec=1',
  ];

  const out: string[] = [];
  inAudioSection = false;

  for (const line of lines) {
    if (line.startsWith('m=')) {
      inAudioSection = line.startsWith('m=audio ');
      out.push(line);
      continue;
    }

    if (inAudioSection && line.startsWith('a=fmtp:')) {
      const match = /^a=fmtp:(\d+)\s+(.*)$/.exec(line);
      if (match && opusPts.has(match[1])) {
        const filtered = match[2]
          .split(';')
          .map((p) => p.trim())
          .filter(
            (p) =>
              p.length > 0 &&
              !p.startsWith('stereo=') &&
              !p.startsWith('sprop-stereo=') &&
              !p.startsWith('maxaveragebitrate=') &&
              !p.startsWith('useinbandfec=')
          );
        out.push(`a=fmtp:${match[1]} ${[...filtered, ...opusExtras].join(';')}`);
        continue;
      }
    }

    out.push(line);

    if (inAudioSection && line.startsWith('a=rtpmap:')) {
      const match = /^a=rtpmap:(\d+)\s+/.exec(line);
      if (match && opusPts.has(match[1]) && !existingFmtpPts.has(match[1])) {
        out.push(`a=fmtp:${match[1]} ${opusExtras.join(';')}`);
        existingFmtpPts.add(match[1]);
      }
    }
  }

  return out.join('\r\n');
}
