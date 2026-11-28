import { describe, expect, it } from 'vitest';
import {
  bitrateForResolution,
  mungeSdpBitrate,
  selectPreferredVideoCodecs,
} from '../src/shared/webrtcConfig';

describe('webrtcConfig', () => {
  it('scales localhost bitrate targets across 720p, 1080p, 1440p, and 4K', () => {
    expect(bitrateForResolution(1280, 720).maxKbps).toBe(7_000);
    expect(bitrateForResolution(1920, 1080).maxKbps).toBe(12_000);
    expect(bitrateForResolution(2560, 1440).maxKbps).toBe(22_000);
    expect(bitrateForResolution(3840, 2160).maxKbps).toBe(35_000);
    // Vertical 4K Shorts also get 4K bitrate
    expect(bitrateForResolution(2160, 3840).maxKbps).toBe(35_000);
    // Manual override respected
    expect(bitrateForResolution(1920, 1080, 20_000).maxKbps).toBe(20_000);
  });

  it('orders preferred hardware H.264 profiles ahead of VP8/VP9', () => {
    const codecs = [
      { mimeType: 'video/VP8' },
      { mimeType: 'video/VP9' },
      { mimeType: 'video/H264', sdpFmtpLine: 'level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f' },
      { mimeType: 'video/H264', sdpFmtpLine: 'level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=640032' },
    ];

    const h264First = selectPreferredVideoCodecs(codecs, 'h264');
    expect(h264First[0].mimeType).toBe('video/H264');
    expect(h264First[0].sdpFmtpLine).toContain('640032');
    expect(h264First[1].mimeType).toBe('video/H264');
    expect(h264First[2].mimeType).toBe('video/VP8');

    const vp9First = selectPreferredVideoCodecs(codecs, 'vp9');
    expect(vp9First[0].mimeType).toBe('video/VP9');
  });

  it('munges video fmtp lines with x-google bitrate hints without touching audio section', () => {
    const sampleSdp = [
      'v=0',
      'm=audio 9 UDP/TLS/RTP/SAVPF 111',
      'a=rtpmap:111 opus/48000/2',
      'a=fmtp:111 minptime=10;useinbandfec=1',
      'm=video 9 UDP/TLS/RTP/SAVPF 96 98',
      'a=rtpmap:96 H264/90000',
      'a=fmtp:96 level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=640032',
      'a=rtpmap:98 VP8/90000',
      '',
    ].join('\r\n');

    const munged = mungeSdpBitrate(sampleSdp, {
      minKbps: 4200,
      startKbps: 8400,
      maxKbps: 12000,
    });

    expect(munged).toContain('a=fmtp:111 minptime=10;useinbandfec=1');
    expect(munged).not.toContain('a=fmtp:111 minptime=10;useinbandfec=1;x-google');
    expect(munged).toContain(
      'a=fmtp:96 level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=640032;x-google-min-bitrate=4200;x-google-start-bitrate=8400;x-google-max-bitrate=12000'
    );
    expect(munged).toContain(
      'a=fmtp:98 x-google-min-bitrate=4200;x-google-start-bitrate=8400;x-google-max-bitrate=12000'
    );
  });
});
