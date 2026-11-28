import { describe, expect, it } from 'vitest';
import {
  bitrateForResolution,
  mungeOpusHighQuality,
  mungeSdpBitrate,
  selectPreferredVideoCodecs,
} from '../src/shared/webrtcConfig';

describe('webrtcConfig', () => {
  it('scales high-quality localhost bitrate targets across 720p, 1080p, 1440p, and 4K', () => {
    expect(bitrateForResolution(1280, 720).maxKbps).toBe(10_000);
    expect(bitrateForResolution(1920, 1080).maxKbps).toBe(20_000);
    expect(bitrateForResolution(2560, 1440).maxKbps).toBe(32_000);
    expect(bitrateForResolution(3840, 2160).maxKbps).toBe(50_000);
    // Vertical 4K Shorts also get 4K bitrate
    expect(bitrateForResolution(2160, 3840).maxKbps).toBe(50_000);
    // Manual override respected
    expect(bitrateForResolution(1920, 1080, 25_000).maxKbps).toBe(25_000);
  });

  it('orders preferred H.264, VP9, AV1, and VP8 profiles accurately', () => {
    const codecs = [
      { mimeType: 'video/VP8' },
      { mimeType: 'video/VP9', sdpFmtpLine: 'profile-id=2' },
      { mimeType: 'video/VP9', sdpFmtpLine: 'profile-id=0' },
      { mimeType: 'video/AV1' },
      {
        mimeType: 'video/H264',
        sdpFmtpLine: 'level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f',
      },
      {
        mimeType: 'video/H264',
        sdpFmtpLine: 'level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=640032',
      },
    ];

    const h264First = selectPreferredVideoCodecs(codecs, 'h264');
    expect(h264First[0].mimeType).toBe('video/H264');
    expect(h264First[0].sdpFmtpLine).toContain('640032');

    const vp9First = selectPreferredVideoCodecs(codecs, 'vp9');
    expect(vp9First[0].mimeType).toBe('video/VP9');
    expect(vp9First[0].sdpFmtpLine).toContain('profile-id=0');

    const av1First = selectPreferredVideoCodecs(codecs, 'av1');
    expect(av1First[0].mimeType).toBe('video/AV1');
  });

  it('inserts b=AS, b=TIAS, and x-google bitrate hints into video section only', () => {
    const sampleSdp = [
      'v=0',
      'm=audio 9 UDP/TLS/RTP/SAVPF 111',
      'c=IN IP4 0.0.0.0',
      'a=rtpmap:111 opus/48000/2',
      'a=fmtp:111 minptime=10;useinbandfec=1',
      'm=video 9 UDP/TLS/RTP/SAVPF 96 98',
      'c=IN IP4 0.0.0.0',
      'b=AS:2500',
      'a=rtpmap:96 H264/90000',
      'a=fmtp:96 level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=640032',
      'a=rtpmap:98 VP9/90000',
      '',
    ].join('\r\n');

    const munged = mungeSdpBitrate(sampleSdp, {
      minKbps: 8000,
      startKbps: 14000,
      maxKbps: 20000,
    });

    expect(munged).not.toContain('b=AS:2500');
    expect(munged).toContain('c=IN IP4 0.0.0.0\r\nb=AS:20000\r\nb=TIAS:20000000');
    expect(munged).toContain('a=fmtp:111 minptime=10;useinbandfec=1');
    expect(munged).toContain(
      'a=fmtp:96 level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=640032;x-google-min-bitrate=8000;x-google-start-bitrate=14000;x-google-max-bitrate=20000'
    );
    expect(munged).toContain(
      'a=fmtp:98 x-google-min-bitrate=8000;x-google-start-bitrate=14000;x-google-max-bitrate=20000'
    );
  });

  it('munges Opus audio to 256 kbps stereo', () => {
    const sampleSdp = [
      'v=0',
      'm=audio 9 UDP/TLS/RTP/SAVPF 111',
      'a=rtpmap:111 opus/48000/2',
      'a=fmtp:111 minptime=10;useinbandfec=1',
      '',
    ].join('\r\n');

    const munged = mungeOpusHighQuality(sampleSdp, 256_000);
    expect(munged).toContain(
      'a=fmtp:111 minptime=10;stereo=1;sprop-stereo=1;maxaveragebitrate=256000;useinbandfec=1'
    );
  });
});
