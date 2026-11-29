import type { AdHandlingMode } from '../shared/adGate';
import type {
  ExtensionMessage,
  ObsSignalPayload,
  PlayerCommand,
  PlayerStateSnapshot,
  PreviewSignalPayload,
  QualityOption,
} from '../shared/messages';
import {
  hasVideoSourceChanged,
  isYouTubeVideoPageUrl,
  StreamStallWatchdog,
  type VideoSourceIdentity,
} from '../shared/streamLifecycle';
import {
  bitrateForResolution,
  mungeOpusHighQuality,
  mungeSdpBitrate,
  selectPreferredVideoCodecs,
  type VideoCodecPreference,
} from '../shared/webrtcConfig';

interface AudioSplitGraph {
  ctx: AudioContext;
  source: MediaElementAudioSourceNode;
  localGain: GainNode;
  obsGain: GainNode;
  obsDest: MediaStreamAudioDestinationNode;
}

interface QualityBridgeResult {
  currentQuality: string;
  currentQualityLabel: string;
  availableQualities: QualityOption[];
}

interface CapturableVideoElement extends HTMLVideoElement {
  captureStream?: (frameRate?: number) => MediaStream;
  mozCaptureStream?: (frameRate?: number) => MediaStream;
}

const SKIP_AD_SELECTORS = [
  '.ytp-skip-ad-button',
  '.ytp-ad-skip-button-modern',
  '.ytp-ad-skip-button',
  'button.ytp-skip-ad-button',
];

const AD_SETTLE_MS = 200;

// Prevent double initialization if injected programmatically after manifest load.
const CONTENT_FLAG = '__videoReactorContentInstalled';
if (!(window as unknown as Record<string, unknown>)[CONTENT_FLAG]) {
  (window as unknown as Record<string, unknown>)[CONTENT_FLAG] = true;

  const audioGraphCache = new WeakMap<HTMLVideoElement, AudioSplitGraph>();
  const captureStreamCache = new WeakMap<
    HTMLVideoElement,
    { stream: MediaStream; src: string }
  >();
  const stallWatchdog = new StreamStallWatchdog(4);

  let currentVideo: CapturableVideoElement | null = null;
  let activeAudioGraph: AudioSplitGraph | null = null;
  let lastSourceIdentity: VideoSourceIdentity | null = null;
  let transitionGen = 0;
  let transitionDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  let lastRecoveryAt = 0;

  let pcObs: RTCPeerConnection | null = null;
  let obsDataChannel: RTCDataChannel | null = null;
  let obsVideoSender: RTCRtpSender | null = null;
  let obsPendingCandidates: RTCIceCandidateInit[] = [];
  let obsStreamState: PlayerStateSnapshot['obsStreamState'] = 'idle';
  let obsStreamingWanted = false;

  let pcPreview: RTCPeerConnection | null = null;
  let previewVideoSender: RTCRtpSender | null = null;
  let previewPendingCandidates: RTCIceCandidateInit[] = [];
  let previewState: PlayerStateSnapshot['previewState'] = 'idle';
  let previewPaused = false;
  let previewWanted = false;

  let localVolume = 1;
  let localMuted = false;
  let obsGainTarget = 1;

  let adMode: AdHandlingMode = 'freeze';
  let autoSkipAds = true;
  let muteLocalDuringAds = true;
  let isAdCurrently = false;
  let adAudioGated = false;
  let adSettleTimer: ReturnType<typeof setTimeout> | null = null;

  let codecPreference: VideoCodecPreference = 'h264';
  let maxBitrateOverrideKbps = 0;

  let cachedQualityInfo: QualityBridgeResult = {
    currentQuality: 'auto',
    currentQualityLabel: 'Auto',
    availableQualities: [],
  };

  let activeCodec = '';
  let obsBitrateKbps = 0;
  let obsFps = 0;
  let obsSentWidth = 0;
  let obsSentHeight = 0;
  let obsQualityLimit = 'none';
  let prevStatsBytes = 0;
  let prevStatsTime = 0;
  let lastVideoWidth = 0;
  let lastVideoHeight = 0;

  let bridgeSeq = 1;
  const bridgePending = new Map<string, (res: QualityBridgeResult) => void>();

  window.addEventListener('message', (event: MessageEvent) => {
    if (event.source !== window) return;
    const data = event.data as
      | { __vrBridge?: string; id?: string; result?: QualityBridgeResult }
      | undefined;
    if (!data || data.__vrBridge !== 'from-main' || !data.id) return;
    const resolve = bridgePending.get(data.id);
    if (!resolve) return;
    bridgePending.delete(data.id);
    resolve(
      data.result ?? {
        currentQuality: 'auto',
        currentQualityLabel: 'Auto',
        availableQualities: [],
      }
    );
  });

  function callPageBridge(
    action: 'getQualityInfo' | 'setQuality',
    quality?: string
  ): Promise<QualityBridgeResult> {
    return new Promise<QualityBridgeResult>((resolve) => {
      const id = `vr-br-${bridgeSeq++}`;
      const timer = setTimeout(() => {
        bridgePending.delete(id);
        resolve(cachedQualityInfo);
      }, 600);

      bridgePending.set(id, (res) => {
        clearTimeout(timer);
        cachedQualityInfo = res;
        resolve(res);
      });

      window.postMessage({ __vrBridge: 'to-main', id, action, quality }, '*');
    });
  }

  function findActiveVideo(): CapturableVideoElement | null {
    const activeShortVideo = document.querySelector<CapturableVideoElement>(
      'ytd-reel-video-renderer[is-active] video.html5-main-video'
    );
    if (activeShortVideo) return activeShortVideo;

    const mainVideo = document.querySelector<CapturableVideoElement>(
      '#movie_player video.html5-main-video'
    );
    if (mainVideo) return mainVideo;

    const allVideos = Array.from(
      document.querySelectorAll<CapturableVideoElement>('video.html5-main-video')
    );
    const playing = allVideos.find((v) => !v.paused && v.videoWidth > 0);
    return playing ?? allVideos[0] ?? null;
  }

  function getYouTubeVideoId(): string {
    try {
      const url = new URL(location.href);
      if (url.pathname.startsWith('/shorts/')) {
        return url.pathname.split('/')[2] ?? '';
      }
      return url.searchParams.get('v') ?? '';
    } catch {
      return '';
    }
  }

  function getYouTubeTitle(): string {
    const h1 =
      document.querySelector<HTMLElement>('ytd-watch-metadata h1 yt-formatted-string') ??
      document.querySelector<HTMLElement>('ytd-reel-video-renderer[is-active] h2') ??
      document.querySelector<HTMLElement>('h1.title');
    const text = h1?.textContent?.trim();
    if (text) return text;
    return document.title.replace(/\s*-\s*YouTube\s*$/i, '').trim() || 'YouTube Video';
  }

  function detectAdActive(): boolean {
    const player = document.getElementById('movie_player');
    if (
      player &&
      (player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting'))
    ) {
      return true;
    }
    const overlay = document.querySelector<HTMLElement>(
      '.ytp-ad-player-overlay, .ytp-ad-player-overlay-layout'
    );
    return Boolean(overlay && overlay.offsetParent !== null);
  }

  function findVisibleSkipButton(): HTMLButtonElement | null {
    for (const sel of SKIP_AD_SELECTORS) {
      const btn = document.querySelector<HTMLButtonElement>(sel);
      if (!btn) continue;
      const style = window.getComputedStyle(btn);
      if (
        style.display !== 'none' &&
        style.visibility !== 'hidden' &&
        Number(style.opacity) > 0 &&
        !btn.disabled &&
        btn.offsetParent !== null
      ) {
        return btn;
      }
    }
    return null;
  }

  function ensureAudioGraph(video: HTMLVideoElement): AudioSplitGraph | null {
    let graph = audioGraphCache.get(video);
    if (graph) {
      if (graph.ctx.state === 'suspended') {
        graph.ctx.resume().catch(() => {});
      }
      return graph;
    }

    try {
      const ctx = new AudioContext();
      const source = ctx.createMediaElementSource(video);
      const localGain = ctx.createGain();
      const obsGain = ctx.createGain();
      const obsDest = ctx.createMediaStreamDestination();

      source.connect(localGain);
      localGain.connect(ctx.destination);

      source.connect(obsGain);
      obsGain.connect(obsDest);

      graph = { ctx, source, localGain, obsGain, obsDest };
      audioGraphCache.set(video, graph);

      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      return graph;
    } catch {
      return null;
    }
  }

  function applyAudioGains(rampSeconds = 0): void {
    const graph = activeAudioGraph;
    if (!graph) return;
    const now = graph.ctx.currentTime;

    const effectiveObsGain = adAudioGated ? 0 : obsGainTarget;
    const effectiveLocalGain =
      localMuted || (adAudioGated && muteLocalDuringAds) ? 0 : localVolume;

    graph.obsGain.gain.cancelScheduledValues(now);
    graph.localGain.gain.cancelScheduledValues(now);

    if (rampSeconds > 0) {
      graph.obsGain.gain.setValueAtTime(graph.obsGain.gain.value, now);
      graph.obsGain.gain.linearRampToValueAtTime(effectiveObsGain, now + rampSeconds);
      graph.localGain.gain.setValueAtTime(graph.localGain.gain.value, now);
      graph.localGain.gain.linearRampToValueAtTime(effectiveLocalGain, now + rampSeconds);
    } else {
      graph.obsGain.gain.setValueAtTime(effectiveObsGain, now);
      graph.localGain.gain.setValueAtTime(effectiveLocalGain, now);
    }
  }

  function sendDataChannelMessage(msg: Record<string, unknown>): void {
    if (obsDataChannel && obsDataChannel.readyState === 'open') {
      try {
        obsDataChannel.send(JSON.stringify(msg));
      } catch {
        // Ignore transient channel closure.
      }
    }
  }

  function updateAdState(): void {
    const adNow = detectAdActive();
    if (adNow && autoSkipAds) {
      const skipBtn = findVisibleSkipButton();
      if (skipBtn) {
        try {
          skipBtn.click();
        } catch {
          // Fallback button in Studio handles trusted-click requirements.
        }
      }
    }

    if (adNow === isAdCurrently) return;
    isAdCurrently = adNow;

    if (adSettleTimer !== null) {
      clearTimeout(adSettleTimer);
      adSettleTimer = null;
    }

    if (adMode === 'passthrough') {
      adAudioGated = false;
      applyAudioGains(0);
      sendPlayerState();
      return;
    }

    if (adNow) {
      adAudioGated = true;
      applyAudioGains(0);
      sendDataChannelMessage({
        type: 'ad-gate',
        active: true,
        mode: adMode === 'hide' ? 'hide' : 'freeze',
      });
      sendPlayerState();
      return;
    }

    // Ad finished: hold gate briefly to skip the final ad frame/audio pop.
    adSettleTimer = setTimeout(() => {
      adSettleTimer = null;
      if (!isAdCurrently) {
        adAudioGated = false;
        applyAudioGains(0.08);
        sendDataChannelMessage({
          type: 'ad-gate',
          active: false,
          mode: adMode === 'hide' ? 'hide' : 'freeze',
        });
        sendPlayerState();
      }
    }, AD_SETTLE_MS);

    sendPlayerState();
  }

  function getVideoSrc(video: HTMLVideoElement | null): string {
    return video?.currentSrc || video?.src || '';
  }

  function getCachedCaptureStream(
    video: CapturableVideoElement,
    forceFresh = false
  ): MediaStream | null {
    const src = getVideoSrc(video);
    const cached = captureStreamCache.get(video);
    const existingTrack = cached?.stream.getVideoTracks()[0];
    if (
      !forceFresh &&
      cached &&
      cached.src === src &&
      existingTrack &&
      existingTrack.readyState === 'live'
    ) {
      return cached.stream;
    }

    const captureFn = video.captureStream ?? video.mozCaptureStream;
    if (!captureFn) return null;

    const fresh = captureFn.call(video);
    captureStreamCache.set(video, { stream: fresh, src });
    return fresh;
  }

  function getCleanTracks(
    video: CapturableVideoElement,
    forceFresh = false
  ): {
    videoTrack: MediaStreamTrack | null;
    audioTrack: MediaStreamTrack | null;
  } {
    // Keep DOM video element unmuted at full gain so Web Audio + captureStream receive full signal.
    if (video.muted) video.muted = false;
    if (video.volume < 1) video.volume = 1;

    activeAudioGraph = ensureAudioGraph(video);
    applyAudioGains(0);

    const capturedStream = getCachedCaptureStream(video, forceFresh);
    const videoTrack = capturedStream?.getVideoTracks()[0] ?? null;
    if (videoTrack) {
      try {
        // Avoid "motion" hint so Chromium does not downscale spatial resolution under brief spikes.
        videoTrack.contentHint = '';
      } catch {
        // Optional property.
      }
      videoTrack.onended = () => {
        if (obsStreamingWanted || (previewWanted && !previewPaused)) {
          scheduleVideoTransition(200);
        }
      };
    }

    const audioTrack =
      activeAudioGraph?.obsDest.stream.getAudioTracks()[0] ??
      capturedStream?.getAudioTracks()[0] ??
      null;

    return { videoTrack, audioTrack };
  }

  function waitForVideoReady(
    expectedGen: number,
    timeoutMs = 10_000
  ): Promise<CapturableVideoElement | null> {
    return new Promise((resolve) => {
      const start = Date.now();
      let settled = false;

      const finish = (v: CapturableVideoElement | null) => {
        if (settled) return;
        settled = true;
        clearInterval(pollTimer);
        resolve(v);
      };

      const check = () => {
        if (expectedGen !== transitionGen) {
          finish(null);
          return;
        }
        const v = findActiveVideo();
        if (v && v.readyState >= 2 && v.videoWidth > 0 && v.videoHeight > 0 && getVideoSrc(v)) {
          finish(v);
          return;
        }
        if (Date.now() - start >= timeoutMs) {
          finish(v && getVideoSrc(v) ? v : null);
        }
      };

      const pollTimer = setInterval(check, 150);
      check();
    });
  }

  function getCurrentObsBitrateProfile() {
    const width = currentVideo?.videoWidth || 1920;
    const height = currentVideo?.videoHeight || 1080;
    return bitrateForResolution(width, height, maxBitrateOverrideKbps);
  }

  function mungeObsSdp(sdp: string | undefined): string | undefined {
    if (!sdp) return sdp;
    const profile = getCurrentObsBitrateProfile();
    return mungeOpusHighQuality(mungeSdpBitrate(sdp, profile), 256_000);
  }

  function applyPreferredCodecs(pc: RTCPeerConnection): void {
    const capabilities = RTCRtpSender.getCapabilities?.('video');
    if (!capabilities?.codecs?.length) return;
    const ordered = selectPreferredVideoCodecs(capabilities.codecs, codecPreference);
    for (const transceiver of pc.getTransceivers()) {
      if (transceiver.sender.track?.kind === 'video' && transceiver.setCodecPreferences) {
        try {
          transceiver.setCodecPreferences(ordered);
        } catch {
          // Ignore if browser rejects a specific profile entry.
        }
      }
    }
  }

  async function applyObsEncodingParameters(): Promise<void> {
    if (!obsVideoSender || !currentVideo) return;
    const width = currentVideo.videoWidth || 1920;
    const height = currentVideo.videoHeight || 1080;
    const profile = bitrateForResolution(width, height, maxBitrateOverrideKbps);

    try {
      const params = obsVideoSender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      params.degradationPreference = 'maintain-resolution';
      params.encodings[0].scaleResolutionDownBy = 1;
      params.encodings[0].maxFramerate = 60;
      params.encodings[0].maxBitrate = profile.maxKbps * 1000;
      await obsVideoSender.setParameters(params);
    } catch {
      // Some Chromium builds restrict changing certain fields mid-flight.
    }
  }

  async function applyPreviewEncodingParameters(): Promise<void> {
    if (!previewVideoSender || !currentVideo) return;
    const width = currentVideo.videoWidth || 1920;
    const scaleDown = width >= 2560 ? 3 : width >= 1920 ? 2 : 1.5;

    try {
      const params = previewVideoSender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      params.encodings[0].active = !previewPaused;
      params.encodings[0].scaleResolutionDownBy = scaleDown;
      params.encodings[0].maxFramerate = 30;
      params.encodings[0].maxBitrate = 1_500_000;
      await previewVideoSender.setParameters(params);
    } catch {
      // Ignore if peer is closing.
    }
  }

  function postToBackground(msg: ExtensionMessage): void {
    try {
      chrome.runtime.sendMessage(msg).catch(() => {});
    } catch {
      // Extension context may have reloaded.
    }
  }

  function sendObsSignal(payload: ObsSignalPayload): void {
    postToBackground({
      kind: 'SIGNAL_OBS_FROM_CONTENT',
      payload,
    });
  }

  function sendPreviewSignal(payload: PreviewSignalPayload): void {
    postToBackground({
      kind: 'SIGNAL_PREVIEW_FROM_CONTENT',
      payload,
    });
  }

  function cleanupObsPeer(notifyReceiver = false): void {
    if (notifyReceiver) {
      sendObsSignal({ type: 'stop' });
    }
    obsPendingCandidates = [];
    if (obsDataChannel) {
      try {
        obsDataChannel.close();
      } catch {
        // Ignore.
      }
      obsDataChannel = null;
    }
    if (pcObs) {
      try {
        pcObs.close();
      } catch {
        // Ignore.
      }
      pcObs = null;
    }
    obsVideoSender = null;
    obsStreamState = 'idle';
    activeCodec = '';
    obsBitrateKbps = 0;
    obsFps = 0;
    obsSentWidth = 0;
    obsSentHeight = 0;
    obsQualityLimit = 'none';
    prevStatsBytes = 0;
    prevStatsTime = 0;
  }

  function cleanupPreviewPeer(): void {
    previewPendingCandidates = [];
    if (pcPreview) {
      try {
        pcPreview.close();
      } catch {
        // Ignore.
      }
      pcPreview = null;
    }
    previewVideoSender = null;
    previewState = previewPaused ? 'paused' : 'idle';
  }

  async function startObsPeerOffer(forceFreshCapture = false): Promise<void> {
    const gen = transitionGen;
    let video = findActiveVideo();
    if (!video || video.readyState < 2 || video.videoWidth === 0) {
      obsStreamState = 'connecting';
      sendPlayerState();
      video = await waitForVideoReady(gen, 10_000);
      if (gen !== transitionGen || !obsStreamingWanted) return;
    }

    if (!video) {
      obsStreamState = 'failed';
      sendPlayerState();
      return;
    }
    attachVideoListeners(video);

    cleanupObsPeer(false);
    stallWatchdog.reset();
    obsStreamState = 'connecting';
    sendPlayerState();

    const { videoTrack, audioTrack } = getCleanTracks(video, forceFreshCapture);
    if (!videoTrack) {
      // One more wait pass in case MSE just attached and captureStream() returned 0 tracks.
      const readyVideo = await waitForVideoReady(gen, 4000);
      if (gen !== transitionGen || !obsStreamingWanted || !readyVideo) {
        obsStreamState = 'failed';
        sendPlayerState();
        return;
      }
      const retry = getCleanTracks(readyVideo, true);
      if (!retry.videoTrack) {
        obsStreamState = 'failed';
        sendPlayerState();
        return;
      }
      return startObsPeerOfferWithTracks(readyVideo, retry.videoTrack, retry.audioTrack);
    }

    return startObsPeerOfferWithTracks(video, videoTrack, audioTrack);
  }

  async function startObsPeerOfferWithTracks(
    video: CapturableVideoElement,
    videoTrack: MediaStreamTrack,
    audioTrack: MediaStreamTrack | null
  ): Promise<void> {
    lastSourceIdentity = { videoId: getYouTubeVideoId(), src: getVideoSrc(video) };
    const obsStream = new MediaStream();
    obsStream.addTrack(videoTrack);
    if (audioTrack) {
      obsStream.addTrack(audioTrack);
    }

    const pc = new RTCPeerConnection({ iceServers: [] });
    pcObs = pc;

    obsDataChannel = pc.createDataChannel('vr-control', { ordered: true });
    obsDataChannel.onopen = () => {
      sendDataChannelMessage({
        type: 'config',
        adFreezeEnabled: adMode === 'freeze',
      });
      if (adAudioGated) {
        sendDataChannelMessage({
          type: 'ad-gate',
          active: true,
          mode: adMode === 'hide' ? 'hide' : 'freeze',
        });
      }
    };

    const profile = getCurrentObsBitrateProfile();
    const videoTransceiver = pc.addTransceiver(videoTrack, {
      direction: 'sendonly',
      streams: [obsStream],
      sendEncodings: [
        {
          maxBitrate: profile.maxKbps * 1000,
          maxFramerate: 60,
          scaleResolutionDownBy: 1,
          priority: 'high',
          networkPriority: 'high',
        },
      ],
    });
    obsVideoSender = videoTransceiver.sender;

    if (audioTrack) {
      pc.addTransceiver(audioTrack, {
        direction: 'sendonly',
        streams: [obsStream],
        sendEncodings: [
          {
            maxBitrate: 256_000,
            priority: 'high',
            networkPriority: 'high',
          },
        ],
      });
    }

    applyPreferredCodecs(pc);

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        sendObsSignal({ type: 'ice', candidate: ev.candidate.toJSON() });
      }
    };

    pc.onconnectionstatechange = () => {
      if (pcObs !== pc) return;
      if (pc.connectionState === 'connected') {
        obsStreamState = 'connected';
        applyObsEncodingParameters().catch(() => {});
      } else if (pc.connectionState === 'connecting') {
        obsStreamState = 'connecting';
      } else if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
        obsStreamState = 'failed';
      }
      sendPlayerState();
    };

    const offer = await pc.createOffer();
    const mungedSdp = mungeObsSdp(offer.sdp);
    await pc.setLocalDescription({ type: 'offer', sdp: mungedSdp });
    await applyObsEncodingParameters();

    sendObsSignal({ type: 'offer', sdp: pc.localDescription?.sdp ?? mungedSdp });
  }

  async function startPreviewPeerOffer(forceFreshCapture = false): Promise<void> {
    if (previewPaused) {
      cleanupPreviewPeer();
      previewState = 'paused';
      sendPlayerState();
      return;
    }

    const gen = transitionGen;
    let video = findActiveVideo();
    if (!video || video.readyState < 2 || video.videoWidth === 0) {
      video = await waitForVideoReady(gen, 10_000);
      if (gen !== transitionGen || previewPaused || !previewWanted) return;
    }
    if (!video) return;
    attachVideoListeners(video);

    cleanupPreviewPeer();
    previewState = 'connecting';
    sendPlayerState();

    const { videoTrack } = getCleanTracks(video, forceFreshCapture);
    if (!videoTrack) {
      previewState = 'idle';
      sendPlayerState();
      return;
    }

    const previewStream = new MediaStream([videoTrack]);
    const pc = new RTCPeerConnection({ iceServers: [] });
    pcPreview = pc;

    previewVideoSender = pc.addTrack(videoTrack, previewStream);
    applyPreferredCodecs(pc);

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        sendPreviewSignal({ type: 'ice', candidate: ev.candidate.toJSON() });
      }
    };

    pc.onconnectionstatechange = () => {
      if (pcPreview !== pc) return;
      if (pc.connectionState === 'connected') {
        previewState = 'connected';
        applyPreviewEncodingParameters().catch(() => {});
      } else if (pc.connectionState === 'connecting') {
        previewState = 'connecting';
      } else if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        previewState = 'idle';
      }
      sendPlayerState();
    };

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await applyPreviewEncodingParameters();

    sendPreviewSignal({ type: 'offer', sdp: pc.localDescription?.sdp ?? offer.sdp });
  }

  async function handleObsSignalFromStudio(payload: ObsSignalPayload): Promise<void> {
    if (payload.type === 'ready') {
      if (obsStreamingWanted) {
        await startObsPeerOffer();
      }
      return;
    }

    if (payload.type === 'answer' && payload.sdp && pcObs) {
      const mungedAnswer = mungeObsSdp(payload.sdp) ?? payload.sdp;
      await pcObs.setRemoteDescription({ type: 'answer', sdp: mungedAnswer });
      for (const candidate of obsPendingCandidates) {
        try {
          await pcObs.addIceCandidate(candidate);
        } catch {
          // Ignore stale candidates.
        }
      }
      obsPendingCandidates = [];
      await applyObsEncodingParameters();
      return;
    }

    if (payload.type === 'ice' && payload.candidate && pcObs) {
      if (pcObs.remoteDescription) {
        try {
          await pcObs.addIceCandidate(payload.candidate);
        } catch {
          // Ignore invalid candidates.
        }
      } else {
        obsPendingCandidates.push(payload.candidate);
      }
    }
  }

  async function handlePreviewSignalFromStudio(payload: PreviewSignalPayload): Promise<void> {
    if (payload.type === 'answer' && payload.sdp && pcPreview) {
      await pcPreview.setRemoteDescription({ type: 'answer', sdp: payload.sdp });
      for (const candidate of previewPendingCandidates) {
        try {
          await pcPreview.addIceCandidate(candidate);
        } catch {
          // Ignore.
        }
      }
      previewPendingCandidates = [];
      await applyPreviewEncodingParameters();
      return;
    }

    if (payload.type === 'ice' && payload.candidate && pcPreview) {
      if (pcPreview.remoteDescription) {
        try {
          await pcPreview.addIceCandidate(payload.candidate);
        } catch {
          // Ignore.
        }
      } else {
        previewPendingCandidates.push(payload.candidate);
      }
    }
  }

  function scheduleVideoTransition(delayMs = 250): void {
    if (transitionDebounceTimer !== null) {
      clearTimeout(transitionDebounceTimer);
    }
    transitionDebounceTimer = setTimeout(() => {
      transitionDebounceTimer = null;
      handleVideoSourceTransition().catch(() => {});
    }, delayMs);
  }

  async function handleVideoSourceTransition(): Promise<void> {
    const gen = ++transitionGen;
    const onVideoPage = isYouTubeVideoPageUrl(location.href);

    if (!onVideoPage) {
      lastSourceIdentity = null;
      if (pcObs) {
        cleanupObsPeer(true);
      }
      if (pcPreview) {
        cleanupPreviewPeer();
      }
      sendPlayerState();
      return;
    }

    sendDataChannelMessage({ type: 'reset-buffer' });
    const readyVideo = await waitForVideoReady(gen, 10_000);
    if (gen !== transitionGen) return;

    if (!readyVideo) {
      sendPlayerState();
      return;
    }

    attachVideoListeners(readyVideo);
    lastSourceIdentity = { videoId: getYouTubeVideoId(), src: getVideoSrc(readyVideo) };

    // Renegotiate cleanly with a fresh captureStream() track so Chrome MSE switches
    // and codec/resolution changes never freeze the OBS Browser Source.
    if (obsStreamingWanted) {
      await startObsPeerOffer(true).catch(() => {
        obsStreamState = 'failed';
      });
    }
    if (gen !== transitionGen) return;

    if (previewWanted && !previewPaused) {
      await startPreviewPeerOffer(true).catch(() => {});
    }

    await callPageBridge('getQualityInfo').catch(() => {});
    sendPlayerState();
  }

  function checkForSourceChange(): void {
    const onVideoPage = isYouTubeVideoPageUrl(location.href);
    const video = findActiveVideo();

    if (!onVideoPage) {
      if (lastSourceIdentity !== null || pcObs || pcPreview) {
        scheduleVideoTransition(150);
      }
      return;
    }

    if (video && video !== currentVideo) {
      attachVideoListeners(video);
    }

    const nextIdentity: VideoSourceIdentity = {
      videoId: getYouTubeVideoId(),
      src: getVideoSrc(video),
    };

    if (hasVideoSourceChanged(lastSourceIdentity, nextIdentity)) {
      lastSourceIdentity = nextIdentity;
      if (obsStreamingWanted || (previewWanted && !previewPaused)) {
        scheduleVideoTransition(300);
      } else {
        callPageBridge('getQualityInfo')
          .then(() => sendPlayerState())
          .catch(() => sendPlayerState());
      }
    }
  }

  function attachVideoListeners(video: CapturableVideoElement): void {
    if (currentVideo === video) return;
    currentVideo = video;

    const onMediaEvent = () => {
      const vw = video.videoWidth || 0;
      const vh = video.videoHeight || 0;
      if (vw !== lastVideoWidth || vh !== lastVideoHeight) {
        lastVideoWidth = vw;
        lastVideoHeight = vh;
        applyObsEncodingParameters().catch(() => {});
        applyPreviewEncodingParameters().catch(() => {});
      }
      checkForSourceChange();
      callPageBridge('getQualityInfo')
        .then(() => sendPlayerState())
        .catch(() => sendPlayerState());
    };

    const onSourceLifecycleEvent = () => {
      checkForSourceChange();
      if (
        obsStreamingWanted &&
        (!pcObs || obsStreamState === 'failed' || obsStreamState === 'idle') &&
        video.readyState >= 2 &&
        video.videoWidth > 0
      ) {
        scheduleVideoTransition(200);
      }
    };

    video.addEventListener('play', onMediaEvent);
    video.addEventListener('playing', onSourceLifecycleEvent);
    video.addEventListener('pause', onMediaEvent);
    video.addEventListener('seeked', onMediaEvent);
    video.addEventListener('ratechange', onMediaEvent);
    video.addEventListener('loadedmetadata', onMediaEvent);
    video.addEventListener('loadeddata', onSourceLifecycleEvent);
    video.addEventListener('canplay', onSourceLifecycleEvent);
    video.addEventListener('emptied', onSourceLifecycleEvent);
    video.addEventListener('loadstart', onSourceLifecycleEvent);
    video.addEventListener('resize', onMediaEvent);
  }

  function buildPlayerState(): PlayerStateSnapshot {
    const onVideoPage = isYouTubeVideoPageUrl(location.href);
    const video = onVideoPage ? findActiveVideo() : null;
    if (video && video !== currentVideo) {
      attachVideoListeners(video);
    }

    const videoId = getYouTubeVideoId();
    const duration = video && Number.isFinite(video.duration) ? video.duration : 0;
    const isLive = Boolean(
      document.querySelector('.ytp-live-badge[disabled]') ||
        (video && video.duration === Infinity)
    );

    return {
      ready: Boolean(onVideoPage && video),
      title: onVideoPage ? getYouTubeTitle() : 'Browsing YouTube (waiting for a video)',
      videoId,
      url: location.href,
      currentTime: video?.currentTime ?? 0,
      duration,
      paused: video?.paused ?? true,
      playbackRate: video?.playbackRate ?? 1,
      videoWidth: video?.videoWidth ?? 0,
      videoHeight: video?.videoHeight ?? 0,
      currentQuality: cachedQualityInfo.currentQuality,
      currentQualityLabel: cachedQualityInfo.currentQualityLabel,
      availableQualities: cachedQualityInfo.availableQualities,
      isAd: isAdCurrently,
      adSkippable: isAdCurrently && Boolean(findVisibleSkipButton()),
      isLive,
      obsStreamState,
      previewState,
      activeCodec,
      obsBitrateKbps,
      obsFps,
      obsSentWidth,
      obsSentHeight,
      obsQualityLimit,
    };
  }

  function sendPlayerState(): void {
    postToBackground({
      kind: 'PLAYER_STATE',
      state: buildPlayerState(),
    });
  }

  async function executeCommand(command: PlayerCommand): Promise<void> {
    const video = findActiveVideo();
    if (video) attachVideoListeners(video);

    switch (command.type) {
      case 'play':
        if (activeAudioGraph?.ctx.state === 'suspended') {
          activeAudioGraph.ctx.resume().catch(() => {});
        }
        await video?.play().catch(() => {});
        break;
      case 'pause':
        video?.pause();
        break;
      case 'togglePlay':
        if (video) {
          if (video.paused) {
            if (activeAudioGraph?.ctx.state === 'suspended') {
              activeAudioGraph.ctx.resume().catch(() => {});
            }
            await video.play().catch(() => {});
          } else {
            video.pause();
          }
        }
        break;
      case 'seek':
        if (video && Number.isFinite(command.time)) {
          video.currentTime = Math.max(0, Math.min(command.time, video.duration || command.time));
        }
        break;
      case 'skip':
        if (video) {
          const next = video.currentTime + command.deltaSeconds;
          video.currentTime = Math.max(0, Math.min(next, video.duration || next));
        }
        break;
      case 'setRate':
        if (video) {
          video.playbackRate = Math.max(0.25, Math.min(command.rate, 3));
        }
        break;
      case 'setQuality':
        await callPageBridge('setQuality', command.quality);
        setTimeout(() => {
          callPageBridge('getQualityInfo')
            .then(() => {
              applyObsEncodingParameters().catch(() => {});
              sendPlayerState();
            })
            .catch(() => {});
        }, 700);
        break;
      case 'loadUrl':
        if (command.url && /^https:\/\/(www\.|m\.)?youtube\.com\//i.test(command.url)) {
          location.href = command.url;
          return;
        }
        break;
      case 'setLocalVolume':
        localVolume = Math.max(0, Math.min(1, command.volume));
        localMuted = command.muted;
        applyAudioGains(0.03);
        break;
      case 'setObsGain':
        obsGainTarget = Math.max(0, Math.min(2, command.gain));
        applyAudioGains(0.03);
        break;
      case 'setAdOptions':
        adMode = command.mode;
        autoSkipAds = command.autoSkipAds;
        muteLocalDuringAds = command.muteLocalDuringAds;
        sendDataChannelMessage({
          type: 'config',
          adFreezeEnabled: adMode === 'freeze',
        });
        if (adMode === 'passthrough') {
          adAudioGated = false;
          sendDataChannelMessage({ type: 'ad-gate', active: false, mode: 'freeze' });
        } else if (isAdCurrently) {
          adAudioGated = true;
          sendDataChannelMessage({
            type: 'ad-gate',
            active: true,
            mode: adMode === 'hide' ? 'hide' : 'freeze',
          });
        }
        applyAudioGains(0);
        break;
      case 'setPreviewPaused':
        previewPaused = command.paused;
        if (previewPaused) {
          cleanupPreviewPeer();
          previewState = 'paused';
        } else if (previewWanted) {
          await startPreviewPeerOffer();
        }
        break;
      case 'setEncodingOptions': {
        const changed =
          codecPreference !== command.codec ||
          maxBitrateOverrideKbps !== command.maxBitrateOverrideKbps;
        codecPreference = command.codec;
        maxBitrateOverrideKbps = command.maxBitrateOverrideKbps;
        if (obsStreamingWanted) {
          if (changed) {
            await startObsPeerOffer();
          } else {
            await applyObsEncodingParameters();
          }
        }
        break;
      }
      case 'skipAdNow': {
        const btn = findVisibleSkipButton();
        btn?.click();
        break;
      }
    }

    sendPlayerState();
  }

  async function pollObsStats(): Promise<void> {
    if (!pcObs || pcObs.connectionState !== 'connected') return;
    try {
      const stats = await pcObs.getStats();
      const codecMap = new Map<string, string>();
      stats.forEach((report) => {
        if (report.type === 'codec' && report.mimeType) {
          codecMap.set(report.id, String(report.mimeType));
        }
      });

      let framesEncoded = 0;
      stats.forEach((report) => {
        if (report.type === 'outbound-rtp' && report.kind === 'video') {
          const now = Number(report.timestamp ?? 0);
          const bytes = Number(report.bytesSent ?? 0);
          if (prevStatsTime > 0 && now > prevStatsTime) {
            const deltaSec = (now - prevStatsTime) / 1000;
            obsBitrateKbps = Math.round(((bytes - prevStatsBytes) * 8) / deltaSec / 1000);
          }
          prevStatsBytes = bytes;
          prevStatsTime = now;
          obsFps = Math.round(Number(report.framesPerSecond ?? 0));
          obsSentWidth = Math.round(Number(report.frameWidth ?? 0));
          obsSentHeight = Math.round(Number(report.frameHeight ?? 0));
          obsQualityLimit = String(report.qualityLimitationReason ?? 'none');
          framesEncoded = Number(report.framesEncoded ?? 0);
          const mime = report.codecId ? codecMap.get(String(report.codecId)) : '';
          if (mime) {
            activeCodec = mime.replace(/^video\//i, '').toUpperCase();
          }
        }
      });

      const activeVideo = findActiveVideo();
      const senderTrack = obsVideoSender?.track;
      const shouldRecover = stallWatchdog.observe({
        streamingWanted: obsStreamingWanted,
        connected: pcObs?.connectionState === 'connected',
        videoPaused: activeVideo?.paused ?? true,
        videoReadyState: activeVideo?.readyState ?? 0,
        isAd: isAdCurrently,
        framesEncoded,
        trackEnded: Boolean(senderTrack && senderTrack.readyState === 'ended'),
      });

      if (shouldRecover && Date.now() - lastRecoveryAt > 4000) {
        lastRecoveryAt = Date.now();
        scheduleVideoTransition(150);
      }
    } catch {
      // Ignore stats errors during teardown.
    }
  }

  function injectReactInObsButton(): void {
    if (document.getElementById('vr-yt-launch-btn')) return;
    const container =
      document.querySelector<HTMLElement>('#top-level-buttons-computed') ??
      document.querySelector<HTMLElement>('ytd-watch-metadata #actions-inner #menu');
    if (!container) return;

    const btn = document.createElement('button');
    btn.id = 'vr-yt-launch-btn';
    btn.type = 'button';
    btn.textContent = 'React in OBS';
    btn.title = 'Open VideoReactor Studio for this video';
    btn.style.cssText = [
      'display:inline-flex',
      'align-items:center',
      'gap:6px',
      'height:36px',
      'padding:0 14px',
      'margin-left:8px',
      'border:none',
      'border-radius:18px',
      'background:#ff3e55',
      'color:#ffffff',
      'font-family:Roboto,Arial,sans-serif',
      'font-size:13px',
      'font-weight:600',
      'cursor:pointer',
      'white-space:nowrap',
      'transition:opacity 120ms ease',
    ].join(';');

    btn.addEventListener('mouseenter', () => {
      btn.style.opacity = '0.9';
    });
    btn.addEventListener('mouseleave', () => {
      btn.style.opacity = '1';
    });
    btn.addEventListener('click', () => {
      postToBackground({
        kind: 'LAUNCH_STUDIO',
        targetTabId: -1,
        captureKeepAlive: false,
      });
    });

    container.appendChild(btn);
  }

  // Watch #movie_player for ad class toggles, video src swaps, and DOM updates.
  const domObserver = new MutationObserver(() => {
    updateAdState();
    injectReactInObsButton();
    checkForSourceChange();
  });

  if (document.body) {
    domObserver.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['class', 'src'],
    });
  }

  window.addEventListener('yt-navigate-finish', () => {
    injectReactInObsButton();
    checkForSourceChange();
    if (obsStreamingWanted || (previewWanted && !previewPaused)) {
      scheduleVideoTransition(350);
    } else {
      setTimeout(() => {
        callPageBridge('getQualityInfo')
          .then(() => sendPlayerState())
          .catch(() => sendPlayerState());
      }, 350);
    }
  });

  // Notify Studio cleanly when the YouTube tab is refreshed or navigated away.
  const notifyUnloading = () => {
    postToBackground({ kind: 'CONTENT_UNLOADING' });
  };
  window.addEventListener('pagehide', notifyUnloading);
  window.addEventListener('beforeunload', notifyUnloading);

  setInterval(() => {
    updateAdState();
    checkForSourceChange();
    if (obsStreamingWanted || previewWanted) {
      pollObsStats()
        .then(() => sendPlayerState())
        .catch(() => sendPlayerState());
    }
  }, 500);

  // Announce fresh boot so an open Studio tab immediately re-attaches after a page refresh.
  postToBackground({ kind: 'CONTENT_READY', url: location.href });

  setTimeout(() => {
    injectReactInObsButton();
    const active = findActiveVideo();
    if (active) attachVideoListeners(active);
    callPageBridge('getQualityInfo').catch(() => {});
    postToBackground({ kind: 'CONTENT_READY', url: location.href });
  }, 500);

  chrome.runtime.onMessage.addListener((msg: ExtensionMessage, _sender, sendResponse) => {
    if (msg.kind === 'PING_CONTENT') {
      sendResponse({ ok: true });
      return false;
    }

    if (msg.kind === 'STUDIO_ATTACH') {
      previewWanted = true;
      callPageBridge('getQualityInfo')
        .then(() => sendPlayerState())
        .catch(() => sendPlayerState());
      sendResponse({ ok: true });
      return false;
    }

    if (msg.kind === 'START_OBS_STREAM') {
      obsStreamingWanted = true;
      codecPreference = msg.codec;
      maxBitrateOverrideKbps = msg.maxBitrateOverrideKbps;
      adMode = msg.adMode;
      autoSkipAds = msg.autoSkipAds;
      muteLocalDuringAds = msg.muteLocalDuringAds;
      startObsPeerOffer().catch(() => {
        obsStreamState = 'failed';
        sendPlayerState();
      });
      sendResponse({ ok: true });
      return false;
    }

    if (msg.kind === 'STOP_OBS_STREAM') {
      obsStreamingWanted = false;
      cleanupObsPeer(true);
      sendPlayerState();
      sendResponse({ ok: true });
      return false;
    }

    if (msg.kind === 'START_PREVIEW') {
      previewWanted = true;
      startPreviewPeerOffer().catch(() => {});
      sendResponse({ ok: true });
      return false;
    }

    if (msg.kind === 'STOP_PREVIEW') {
      previewWanted = false;
      cleanupPreviewPeer();
      sendPlayerState();
      sendResponse({ ok: true });
      return false;
    }

    if (msg.kind === 'PLAYER_COMMAND') {
      executeCommand(msg.command).catch(() => {});
      sendResponse({ ok: true });
      return false;
    }

    if (msg.kind === 'SIGNAL_OBS_TO_CONTENT') {
      handleObsSignalFromStudio(msg.payload).catch(() => {});
      sendResponse({ ok: true });
      return false;
    }

    if (msg.kind === 'SIGNAL_PREVIEW_TO_CONTENT') {
      handlePreviewSignalFromStudio(msg.payload).catch(() => {});
      sendResponse({ ok: true });
      return false;
    }

    return false;
  });
}
