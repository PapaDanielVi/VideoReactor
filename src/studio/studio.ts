import { AdGateController, type AdHandlingMode } from '../shared/adGate';
import {
  computeLayoutTransform,
  isVerticalVideo,
  LAYOUT_PRESETS,
  type LayoutPresetId,
  type ObsCanvasSize,
} from '../shared/layouts';
import type {
  ExtensionMessage,
  ObsSignalPayload,
  PlayerCommand,
  PlayerStateSnapshot,
  PreviewSignalPayload,
} from '../shared/messages';
import {
  buildObsWsUrl,
  ObsClient,
  type ObsBrowserSourceSettings,
} from '../shared/obsClient';
import {
  buildReceiverDataUrl,
  buildReceiverHashConfig,
  buildReceiverHtml,
  type ReceiverConfig,
} from '../shared/receiverTemplate';
import { isYouTubeHostUrl } from '../shared/streamLifecycle';
import {
  loadSettings,
  saveSettings,
  type ReceiverDeliveryMode,
  type StoredSettings,
} from '../shared/storage';
import type { VideoCodecPreference } from '../shared/webrtcConfig';

// DOM references
const liveDotEl = document.getElementById('live-dot') as HTMLSpanElement;
const loadUrlForm = document.getElementById('load-url-form') as HTMLFormElement;
const urlInput = document.getElementById('url-input') as HTMLInputElement;
const pillYtEl = document.getElementById('pill-yt') as HTMLSpanElement;
const pillKeepAliveEl = document.getElementById('pill-keepalive') as HTMLSpanElement;
const pillObsEl = document.getElementById('pill-obs') as HTMLSpanElement;
const pillStreamEl = document.getElementById('pill-stream') as HTMLSpanElement;

const previewVideo = document.getElementById('preview-video') as HTMLVideoElement;
const keepAliveVideo = document.getElementById('keepalive-video') as HTMLVideoElement;
const previewPlaceholder = document.getElementById('preview-placeholder') as HTMLDivElement;
const placeholderTitle = document.getElementById('placeholder-title') as HTMLDivElement;
const placeholderSub = document.getElementById('placeholder-sub') as HTMLDivElement;
const statYtResEl = document.getElementById('stat-yt-res') as HTMLSpanElement;
const statObsResEl = document.getElementById('stat-obs-res') as HTMLSpanElement;
const statFpsEl = document.getElementById('stat-fps') as HTMLSpanElement;
const statCodecEl = document.getElementById('stat-codec') as HTMLSpanElement;
const statBitrateEl = document.getElementById('stat-bitrate') as HTMLSpanElement;
const statLimitEl = document.getElementById('stat-limit') as HTMLSpanElement;
const pausePreviewBtn = document.getElementById('pause-preview-btn') as HTMLButtonElement;

const adBannerEl = document.getElementById('ad-banner') as HTMLDivElement;
const adBannerTextEl = document.getElementById('ad-banner-text') as HTMLSpanElement;
const skipAdBtn = document.getElementById('skip-ad-btn') as HTMLButtonElement;
const adFocusYtBtn = document.getElementById('ad-focus-yt-btn') as HTMLButtonElement;

const videoTitleEl = document.getElementById('video-title') as HTMLHeadingElement;
const videoQualityBadgeEl = document.getElementById('video-quality-badge') as HTMLSpanElement;
const focusYtBtn = document.getElementById('focus-yt-btn') as HTMLButtonElement;

const timeCurrentEl = document.getElementById('time-current') as HTMLSpanElement;
const seekSlider = document.getElementById('seek-slider') as HTMLInputElement;
const timeTotalEl = document.getElementById('time-total') as HTMLSpanElement;
const skipBack10Btn = document.getElementById('skip-back-10') as HTMLButtonElement;
const skipBack5Btn = document.getElementById('skip-back-5') as HTMLButtonElement;
const playPauseBtn = document.getElementById('play-pause-btn') as HTMLButtonElement;
const skipFwd5Btn = document.getElementById('skip-fwd-5') as HTMLButtonElement;
const skipFwd10Btn = document.getElementById('skip-fwd-10') as HTMLButtonElement;
const rateSelect = document.getElementById('rate-select') as HTMLSelectElement;
const qualitySelect = document.getElementById('quality-select') as HTMLSelectElement;

const localMuteBtn = document.getElementById('local-mute-btn') as HTMLButtonElement;
const localVolumeSlider = document.getElementById('local-volume') as HTMLInputElement;
const localVolumeVal = document.getElementById('local-volume-val') as HTMLSpanElement;
const obsGainSlider = document.getElementById('obs-gain') as HTMLInputElement;
const obsGainVal = document.getElementById('obs-gain-val') as HTMLSpanElement;

const obsVersionEl = document.getElementById('obs-version') as HTMLSpanElement;
const obsHostInput = document.getElementById('obs-host') as HTMLInputElement;
const obsPortInput = document.getElementById('obs-port') as HTMLInputElement;
const obsPasswordInput = document.getElementById('obs-password') as HTMLInputElement;
const obsConnectBtn = document.getElementById('obs-connect-btn') as HTMLButtonElement;
const obsLogEl = document.getElementById('obs-log') as HTMLDivElement;

const canvasSizeEl = document.getElementById('canvas-size') as HTMLSpanElement;
const sceneNameInput = document.getElementById('scene-name') as HTMLInputElement;
const obsScenesList = document.getElementById('obs-scenes-list') as HTMLDataListElement;
const sourceNameInput = document.getElementById('source-name') as HTMLInputElement;
const provisionBtn = document.getElementById('provision-btn') as HTMLButtonElement;
const streamToggleBtn = document.getElementById('stream-toggle-btn') as HTMLButtonElement;
const switchSceneBtn = document.getElementById('switch-scene-btn') as HTMLButtonElement;
const panicHideBtn = document.getElementById('panic-hide-btn') as HTMLButtonElement;

const layoutGridEl = document.getElementById('layout-grid') as HTMLDivElement;
const activeLayoutLabelEl = document.getElementById('active-layout-label') as HTMLSpanElement;
const autoShortsCheck = document.getElementById('auto-shorts-check') as HTMLInputElement;
const matchNativeResCheck = document.getElementById('match-native-res-check') as HTMLInputElement;

const adModeSelect = document.getElementById('ad-mode-select') as HTMLSelectElement;
const autoSkipAdsCheck = document.getElementById('auto-skip-ads-check') as HTMLInputElement;
const muteLocalAdsCheck = document.getElementById('mute-local-ads-check') as HTMLInputElement;

const codecSelect = document.getElementById('codec-select') as HTMLSelectElement;
const bitrateSelect = document.getElementById('bitrate-select') as HTMLSelectElement;
const autoPausePreviewCheck = document.getElementById(
  'auto-pause-preview-check'
) as HTMLInputElement;
const receiverModeSelect = document.getElementById('receiver-mode-select') as HTMLSelectElement;
const localFileBox = document.getElementById('local-file-box') as HTMLDivElement;
const localPathInput = document.getElementById('local-path-input') as HTMLInputElement;
const downloadReceiverBtn = document.getElementById('download-receiver-btn') as HTMLButtonElement;
const customUrlBox = document.getElementById('custom-url-box') as HTMLDivElement;
const customUrlInput = document.getElementById('custom-url-input') as HTMLInputElement;
const showIdleFrameCheck = document.getElementById('show-idle-frame-check') as HTMLInputElement;

// State
const query = new URLSearchParams(location.search);
let ytTabId = Number(query.get('tabId') ?? 0);
let ytTabAlive = ytTabId > 0;
const keepAliveStreamId = query.get('streamId') ?? '';
let reattachDebounceTimer: ReturnType<typeof setTimeout> | null = null;

let settings!: StoredSettings;
let bgPort: chrome.runtime.Port | null = null;
let keepAliveStream: MediaStream | null = null;

let previewPc: RTCPeerConnection | null = null;
let previewPendingCandidates: RTCIceCandidateInit[] = [];
let previewPaused = false;

let lastPlayerState: PlayerStateSnapshot | null = null;
let isSeeking = false;
let localMuted = false;
let localVolume = 1;
let obsGain = 1;

let obsCanvas: ObsCanvasSize = { baseWidth: 1920, baseHeight: 1080 };
let provisionedSceneItemId: number | null = null;
let provisionedSceneName = '';
let provisionedSourceName = '';
let lastSyncedSourceWidth = 0;
let lastSyncedSourceHeight = 0;
let activeLayout: LayoutPresetId = 'fullscreen';
let lastLandscapeLayout: LayoutPresetId = 'fullscreen';
let wasVerticalVideo = false;

let obsStreamRequested = false;
let receiverReady = false;
let manualHidden = false;
let obsClient!: ObsClient;
let adGate!: AdGateController;

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const hours = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function setObsLog(message: string): void {
  obsLogEl.textContent = message;
}

function postPort(msg: ExtensionMessage): void {
  try {
    bgPort?.postMessage(msg);
  } catch {
    // Port disconnected.
  }
}

function sendPlayerCommand(command: PlayerCommand): void {
  if (!ytTabId) return;
  postPort({
    kind: 'PLAYER_COMMAND',
    targetTabId: ytTabId,
    command,
  });
}

function getCurrentReceiverConfig(): ReceiverConfig {
  return {
    wsUrl: buildObsWsUrl(settings.obsHost, settings.obsPort),
    password: settings.obsPassword,
    channelId: settings.channelId,
    showIdleFrame: settings.showIdleFrame,
    adFreezeEnabled: settings.adMode === 'freeze',
  };
}

function buildBrowserSourceSettings(width: number, height: number): ObsBrowserSourceSettings {
  const cfg = getCurrentReceiverConfig();
  const base: ObsBrowserSourceSettings = {
    width,
    height,
    fps: 60,
    fps_custom: true,
    reroute_audio: true,
    shutdown: false,
    restart_when_active: false,
    css: 'body { background-color: rgba(0, 0, 0, 0); margin: 0px auto; overflow: hidden; }',
  };

  if (settings.receiverMode === 'local-file' && settings.localReceiverPath.trim()) {
    return {
      ...base,
      is_local_file: true,
      local_file: settings.localReceiverPath.trim(),
      url: '',
    };
  }

  if (settings.receiverMode === 'custom-url' && settings.customReceiverUrl.trim()) {
    const cleanBase = settings.customReceiverUrl.trim().split('#')[0];
    return {
      ...base,
      is_local_file: false,
      local_file: '',
      url: `${cleanBase}${buildReceiverHashConfig(cfg)}`,
    };
  }

  return {
    ...base,
    is_local_file: false,
    local_file: '',
    url: buildReceiverDataUrl(cfg),
  };
}

async function startKeepAliveCapture(): Promise<void> {
  if (!keepAliveStreamId) {
    pillKeepAliveEl.textContent = 'Keep-Alive: Inactive';
    pillKeepAliveEl.className = 'pill pill-warn';
    pillKeepAliveEl.title =
      'Launch from the toolbar extension popup to enable background anti-throttling.';
    return;
  }

  try {
    const constraints = {
      audio: false,
      video: {
        mandatory: {
          chromeMediaSource: 'tab',
          chromeMediaSourceId: keepAliveStreamId,
          minWidth: 160,
          maxWidth: 160,
          minHeight: 90,
          maxHeight: 90,
          minFrameRate: 30,
          maxFrameRate: 60,
        },
      },
    } as unknown as MediaStreamConstraints;

    keepAliveStream = await navigator.mediaDevices.getUserMedia(constraints);
    // Attach to a muted hidden <video> sink so Chromium pumps full frame rate for the background tab.
    keepAliveVideo.srcObject = keepAliveStream;
    keepAliveVideo.play().catch(() => {});
    pillKeepAliveEl.textContent = 'Keep-Alive: 60fps';
    pillKeepAliveEl.className = 'pill pill-ok';
  } catch {
    pillKeepAliveEl.textContent = 'Keep-Alive: Inactive';
    pillKeepAliveEl.className = 'pill pill-warn';
  }
}

function resetPreviewPeer(): void {
  previewPendingCandidates = [];
  if (previewPc) {
    try {
      previewPc.close();
    } catch {
      // Ignore.
    }
    previewPc = null;
  }
  previewVideo.srcObject = null;
}

async function handlePreviewSignalFromContent(payload: PreviewSignalPayload): Promise<void> {
  if (payload.type === 'stop') {
    resetPreviewPeer();
    return;
  }

  if (payload.type === 'offer' && payload.sdp) {
    resetPreviewPeer();
    const pc = new RTCPeerConnection({ iceServers: [] });
    previewPc = pc;

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        postPort({
          kind: 'SIGNAL_PREVIEW_TO_CONTENT',
          targetTabId: ytTabId,
          payload: { type: 'ice', candidate: ev.candidate.toJSON() },
        });
      }
    };

    pc.ontrack = (ev) => {
      const stream = ev.streams?.[0] ?? new MediaStream([ev.track]);
      previewVideo.srcObject = stream;
      previewVideo.play().catch(() => {});
      previewPlaceholder.classList.add('hidden');
    };

    await pc.setRemoteDescription({ type: 'offer', sdp: payload.sdp });
    for (const candidate of previewPendingCandidates) {
      try {
        await pc.addIceCandidate(candidate);
      } catch {
        // Ignore.
      }
    }
    previewPendingCandidates = [];

    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);

    postPort({
      kind: 'SIGNAL_PREVIEW_TO_CONTENT',
      targetTabId: ytTabId,
      payload: { type: 'answer', sdp: answer.sdp },
    });
    return;
  }

  if (payload.type === 'ice' && payload.candidate && previewPc) {
    if (previewPc.remoteDescription) {
      try {
        await previewPc.addIceCandidate(payload.candidate);
      } catch {
        // Ignore.
      }
    } else {
      previewPendingCandidates.push(payload.candidate);
    }
  }
}

async function broadcastToReceiver(payload: ObsSignalPayload): Promise<void> {
  if (!obsClient.isConnected) return;
  try {
    await obsClient.broadcastCustomEvent({
      ns: 'videoreactor',
      channelId: settings.channelId,
      from: 'studio',
      ...payload,
    });
  } catch {
    // Ignore transient disconnect errors.
  }
}

function handleObsCustomEvent(eventData: Record<string, unknown>): void {
  if (
    eventData.ns !== 'videoreactor' ||
    eventData.channelId !== settings.channelId ||
    eventData.from !== 'receiver'
  ) {
    return;
  }

  const type = String(eventData.type ?? '') as ObsSignalPayload['type'];
  if (type === 'ready') {
    receiverReady = true;
    setObsLog('OBS Browser Source receiver is ready.');
    if (obsStreamRequested) {
      postPort({
        kind: 'SIGNAL_OBS_TO_CONTENT',
        targetTabId: ytTabId,
        payload: { type: 'ready' },
      });
    }
    return;
  }

  if (type === 'answer' && typeof eventData.sdp === 'string') {
    postPort({
      kind: 'SIGNAL_OBS_TO_CONTENT',
      targetTabId: ytTabId,
      payload: { type: 'answer', sdp: eventData.sdp },
    });
    return;
  }

  if (type === 'ice' && eventData.candidate) {
    postPort({
      kind: 'SIGNAL_OBS_TO_CONTENT',
      targetTabId: ytTabId,
      payload: {
        type: 'ice',
        candidate: eventData.candidate as RTCIceCandidateInit,
      },
    });
  }
}

function updateObsUiControls(): void {
  const connected = obsClient.isConnected;
  obsConnectBtn.textContent = connected ? 'Disconnect OBS' : 'Connect OBS';
  provisionBtn.disabled = !connected;
  streamToggleBtn.disabled = !connected || !ytTabId || !ytTabAlive;
  switchSceneBtn.disabled = !connected || !provisionedSceneName;
  panicHideBtn.disabled = !connected || provisionedSceneItemId === null;

  const layoutButtons = layoutGridEl.querySelectorAll<HTMLButtonElement>('.layout-btn');
  layoutButtons.forEach((btn) => {
    btn.disabled = !connected || provisionedSceneItemId === null;
  });

  if (connected) {
    pillObsEl.textContent = 'OBS: Connected';
    pillObsEl.className = 'pill pill-ok';
  } else {
    pillObsEl.textContent = 'OBS: Disconnected';
    pillObsEl.className = 'pill pill-muted';
    obsVersionEl.textContent = '';
    canvasSizeEl.textContent = '';
  }

  streamToggleBtn.textContent = obsStreamRequested ? 'Stop OBS Stream' : 'Start OBS Stream';
  streamToggleBtn.classList.toggle('active', obsStreamRequested);

  panicHideBtn.textContent = manualHidden ? 'Show in OBS (H)' : 'Hide in OBS (H)';
  panicHideBtn.classList.toggle('danger', manualHidden);
}

async function refreshObsScenes(): Promise<void> {
  if (!obsClient.isConnected) return;
  try {
    const { scenes } = await obsClient.getSceneList();
    obsScenesList.innerHTML = '';
    const seen = new Set<string>();
    for (const s of scenes) {
      if (!s.sceneName || seen.has(s.sceneName)) continue;
      seen.add(s.sceneName);
      const opt = document.createElement('option');
      opt.value = s.sceneName;
      obsScenesList.appendChild(opt);
    }
    if (!seen.has('VideoReactor')) {
      const opt = document.createElement('option');
      opt.value = 'VideoReactor';
      obsScenesList.appendChild(opt);
    }
  } catch {
    // Ignore.
  }
}

async function connectObs(): Promise<void> {
  const host = obsHostInput.value.trim() || '127.0.0.1';
  const port = Number(obsPortInput.value) || 4455;
  const password = obsPasswordInput.value;

  settings = await saveSettings({ obsHost: host, obsPort: port, obsPassword: password });

  obsConnectBtn.disabled = true;
  obsConnectBtn.textContent = 'Connecting...';
  setObsLog(`Connecting to ${buildObsWsUrl(host, port)}...`);

  try {
    const info = await obsClient.connect({ host, port, password });
    obsVersionEl.textContent = `OBS ${info.obsStudioVersion}`;
    const videoSettings = await obsClient.getVideoSettings();
    obsCanvas = {
      baseWidth: videoSettings.baseWidth,
      baseHeight: videoSettings.baseHeight,
    };
    canvasSizeEl.textContent = `${obsCanvas.baseWidth}x${obsCanvas.baseHeight}`;
    await refreshObsScenes();
    setObsLog(`Connected to OBS ${info.obsStudioVersion}. Click "Provision Scene & Browser Source".`);

    // Check if scene & source already exist so layout controls unlock right away.
    await detectExistingProvisionedSource();
  } catch (err) {
    setObsLog(err instanceof Error ? err.message : 'Failed to connect to OBS.');
  } finally {
    obsConnectBtn.disabled = false;
    updateObsUiControls();
  }
}

async function detectExistingProvisionedSource(): Promise<void> {
  if (!obsClient.isConnected) return;
  const sceneName = sceneNameInput.value.trim() || settings.sceneName;
  const sourceName = sourceNameInput.value.trim() || settings.sourceName;

  try {
    const { scenes } = await obsClient.getSceneList();
    if (!scenes.some((s) => s.sceneName === sceneName)) return;
    const items = await obsClient.getSceneItemList(sceneName);
    const match = items.find((item) => item.sourceName === sourceName);
    if (match) {
      provisionedSceneName = sceneName;
      provisionedSceneItemId = match.sceneItemId;
      provisionedSourceName = sourceName;
      await broadcastToReceiver({ type: 'ping' });
      updateObsUiControls();
    }
  } catch {
    // Ignore.
  }
}

async function provisionObsSceneAndSource(): Promise<boolean> {
  if (!obsClient.isConnected) return false;

  const sceneName = sceneNameInput.value.trim() || 'VideoReactor';
  const sourceName = sourceNameInput.value.trim() || 'VideoReactor Feed';
  settings = await saveSettings({
    sceneName,
    sourceName,
    receiverMode: receiverModeSelect.value as ReceiverDeliveryMode,
    localReceiverPath: localPathInput.value.trim(),
    customReceiverUrl: customUrlInput.value.trim(),
    showIdleFrame: showIdleFrameCheck.checked,
  });

  if (settings.receiverMode === 'local-file' && !settings.localReceiverPath) {
    setObsLog('Click "Save Local Receiver HTML & Apply" first to generate the local file.');
    return false;
  }
  if (settings.receiverMode === 'custom-url' && !settings.customReceiverUrl) {
    setObsLog('Enter a valid custom receiver URL first.');
    return false;
  }

  provisionBtn.disabled = true;
  setObsLog(`Provisioning "${sceneName}" / "${sourceName}"...`);

  try {
    const videoSettings = await obsClient.getVideoSettings();
    obsCanvas = {
      baseWidth: videoSettings.baseWidth,
      baseHeight: videoSettings.baseHeight,
    };
    canvasSizeEl.textContent = `${obsCanvas.baseWidth}x${obsCanvas.baseHeight}`;

    const { scenes } = await obsClient.getSceneList();
    if (!scenes.some((s) => s.sceneName === sceneName)) {
      await obsClient.createScene(sceneName);
      await refreshObsScenes();
    }

    const targetWidth =
      settings.matchNativeResolution && lastPlayerState?.videoWidth
        ? Math.max(obsCanvas.baseWidth, lastPlayerState.videoWidth)
        : obsCanvas.baseWidth;
    const targetHeight =
      settings.matchNativeResolution && lastPlayerState?.videoHeight
        ? Math.max(obsCanvas.baseHeight, lastPlayerState.videoHeight)
        : obsCanvas.baseHeight;

    const browserSettings = buildBrowserSourceSettings(targetWidth, targetHeight);
    const existingInputs = await obsClient.getInputList('browser_source');
    const sourceExists = existingInputs.some((inp) => inp.inputName === sourceName);

    let sceneItemId: number;
    if (!sourceExists) {
      const created = await obsClient.createBrowserSource(sceneName, sourceName, browserSettings);
      sceneItemId = created.sceneItemId;
    } else {
      await obsClient.setInputSettings(sourceName, browserSettings, false);
      const items = await obsClient.getSceneItemList(sceneName);
      const existingItem = items.find((i) => i.sourceName === sourceName);
      sceneItemId = existingItem
        ? existingItem.sceneItemId
        : await obsClient.createSceneItem(sceneName, sourceName);
    }

    provisionedSceneName = sceneName;
    provisionedSourceName = sourceName;
    provisionedSceneItemId = sceneItemId;
    lastSyncedSourceWidth = targetWidth;
    lastSyncedSourceHeight = targetHeight;
    receiverReady = false;

    await applyLayoutPreset(activeLayout, false);
    await obsClient.setSceneItemEnabled(sceneName, sceneItemId, !manualHidden);

    setObsLog(`Scene "${sceneName}" and source "${sourceName}" ready (audio routed via OBS).`);

    // Ping the receiver shortly after OBS loads the browser source.
    setTimeout(() => {
      broadcastToReceiver({ type: 'ping' }).catch(() => {});
    }, 650);

    return true;
  } catch (err) {
    setObsLog(err instanceof Error ? err.message : 'Provisioning failed.');
    return false;
  } finally {
    provisionBtn.disabled = false;
    updateObsUiControls();
  }
}

async function syncObsSourceResolution(width: number, height: number): Promise<void> {
  if (
    !obsClient.isConnected ||
    !settings.matchNativeResolution ||
    !provisionedSourceName ||
    provisionedSceneItemId === null ||
    width <= 0 ||
    height <= 0
  ) {
    return;
  }

  // Only resize the Browser Source if the video exceeds current viewport or flips orientation
  // (avoids triggering mid-stream CEF viewport resets during initial YouTube ABR ramp-up).
  const currentVertical = isVerticalVideo(lastSyncedSourceWidth, lastSyncedSourceHeight);
  const nextVertical = isVerticalVideo(width, height);
  const orientationChanged = lastSyncedSourceWidth > 0 && currentVertical !== nextVertical;
  const needsLargerViewport = width > lastSyncedSourceWidth || height > lastSyncedSourceHeight;

  if (!orientationChanged && !needsLargerViewport) {
    return;
  }

  const nextWidth = orientationChanged ? width : Math.max(lastSyncedSourceWidth, width);
  const nextHeight = orientationChanged ? height : Math.max(lastSyncedSourceHeight, height);
  lastSyncedSourceWidth = nextWidth;
  lastSyncedSourceHeight = nextHeight;

  try {
    await obsClient.setInputSettings(
      provisionedSourceName,
      { width: nextWidth, height: nextHeight },
      true
    );
    await applyLayoutPreset(activeLayout, false);
  } catch {
    // Ignore transient OBS errors.
  }
}

async function applyLayoutPreset(preset: LayoutPresetId, persist = true): Promise<void> {
  activeLayout = preset;
  const meta = LAYOUT_PRESETS.find((p) => p.id === preset);
  if (meta && !meta.isVerticalPreset) {
    lastLandscapeLayout = preset;
  }

  activeLayoutLabelEl.textContent = meta?.label ?? preset;
  const buttons = layoutGridEl.querySelectorAll<HTMLButtonElement>('.layout-btn');
  buttons.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.layout === preset);
  });

  if (persist) {
    settings = await saveSettings({ defaultLayout: preset });
  }

  if (!obsClient.isConnected || !provisionedSceneName || provisionedSceneItemId === null) {
    return;
  }

  const transform = computeLayoutTransform(preset, obsCanvas);
  try {
    await obsClient.setSceneItemTransform(provisionedSceneName, provisionedSceneItemId, transform);
  } catch (err) {
    setObsLog(err instanceof Error ? err.message : 'Could not update layout.');
  }
}

function setPreviewPausedState(paused: boolean, reasonTitle?: string): void {
  if (previewPaused === paused) return;
  previewPaused = paused;
  pausePreviewBtn.textContent = previewPaused ? 'Resume Preview' : 'Pause Preview';
  sendPlayerCommand({ type: 'setPreviewPaused', paused: previewPaused });
  if (previewPaused) {
    resetPreviewPeer();
    placeholderTitle.textContent = reasonTitle ?? 'Preview paused (low overhead mode)';
    placeholderSub.textContent =
      '100% of Chrome video encoder headroom is dedicated to OBS. Click "Resume Preview" anytime.';
    previewPlaceholder.classList.remove('hidden');
  } else {
    placeholderTitle.textContent = 'Resuming preview...';
    placeholderSub.textContent = '';
  }
}

async function startObsStreaming(): Promise<void> {
  if (!obsClient.isConnected || !ytTabId) return;

  if (provisionedSceneItemId === null) {
    const ok = await provisionObsSceneAndSource();
    if (!ok) return;
  }

  obsStreamRequested = true;
  updateObsUiControls();
  setObsLog('Starting direct localhost WebRTC feed to OBS...');

  if (settings.autoPausePreviewWhenLive) {
    setPreviewPausedState(true, 'Preview auto-paused while OBS is live');
  }

  postPort({
    kind: 'START_OBS_STREAM',
    targetTabId: ytTabId,
    codec: settings.codecPreference,
    maxBitrateOverrideKbps: settings.maxBitrateOverrideKbps,
    adMode: settings.adMode,
    autoSkipAds: settings.autoSkipAds,
    muteLocalDuringAds: settings.muteLocalDuringAds,
  });

  await broadcastToReceiver({
    type: 'config',
    adFreezeEnabled: settings.adMode === 'freeze',
  });

  if (!receiverReady) {
    await broadcastToReceiver({ type: 'ping' });
  }
}

async function stopObsStreaming(): Promise<void> {
  obsStreamRequested = false;
  updateObsUiControls();
  postPort({
    kind: 'STOP_OBS_STREAM',
    targetTabId: ytTabId,
  });
  await broadcastToReceiver({ type: 'stop' });
  if (settings.autoPausePreviewWhenLive && previewPaused) {
    setPreviewPausedState(false);
  }
  setObsLog('Stopped OBS stream.');
}

async function saveLocalReceiverHtmlAndApply(): Promise<void> {
  const html = buildReceiverHtml(getCurrentReceiverConfig());
  const dataUrl = buildReceiverDataUrl(getCurrentReceiverConfig());
  if (!chrome.downloads?.download) {
    setObsLog('Chrome downloads API unavailable.');
    return;
  }

  downloadReceiverBtn.disabled = true;
  setObsLog('Saving video-reactor-receiver.html...');

  try {
    const downloadId = await new Promise<number>((resolve, reject) => {
      chrome.downloads.download(
        {
          url: dataUrl,
          filename: 'video-reactor-receiver.html',
          saveAs: false,
          conflictAction: 'overwrite',
        },
        (id) => {
          if (chrome.runtime.lastError || !id) {
            reject(new Error(chrome.runtime.lastError?.message ?? 'Download failed'));
            return;
          }
          resolve(id);
        }
      );
    });

    // Wait briefly for Chrome to record the resolved absolute path.
    let resolvedPath = '';
    for (let attempt = 0; attempt < 20; attempt++) {
      await new Promise((r) => setTimeout(r, 150));
      const items = await new Promise<chrome.downloads.DownloadItem[]>((resolve) => {
        chrome.downloads.search({ id: downloadId }, (res) => resolve(res ?? []));
      });
      if (items[0]?.filename) {
        resolvedPath = items[0].filename;
        if (items[0].state === 'complete') break;
      }
    }

    if (!resolvedPath) {
      throw new Error(`Saved HTML (${html.length} bytes), but could not read local path.`);
    }

    localPathInput.value = resolvedPath;
    receiverModeSelect.value = 'local-file';
    updateReceiverModeVisibility();
    settings = await saveSettings({
      receiverMode: 'local-file',
      localReceiverPath: resolvedPath,
    });
    setObsLog(`Saved receiver to ${resolvedPath}.`);

    if (obsClient.isConnected) {
      await provisionObsSceneAndSource();
    }
  } catch (err) {
    setObsLog(err instanceof Error ? err.message : 'Failed to save local receiver.');
  } finally {
    downloadReceiverBtn.disabled = false;
  }
}

function updateReceiverModeVisibility(): void {
  const mode = receiverModeSelect.value as ReceiverDeliveryMode;
  localFileBox.classList.toggle('hidden', mode !== 'local-file');
  customUrlBox.classList.toggle('hidden', mode !== 'custom-url');
}

function renderQualityDropdown(state: PlayerStateSnapshot): void {
  const signature = state.availableQualities.map((q) => `${q.quality}:${q.label}`).join('|');
  if (qualitySelect.dataset.sig !== signature) {
    qualitySelect.dataset.sig = signature;
    qualitySelect.innerHTML = '';

    const hasAuto = state.availableQualities.some((q) => q.quality === 'auto');
    if (!hasAuto) {
      const autoOpt = document.createElement('option');
      autoOpt.value = 'auto';
      autoOpt.textContent = 'Auto';
      qualitySelect.appendChild(autoOpt);
    }

    for (const q of state.availableQualities) {
      if (!q.isPlayable) continue;
      const opt = document.createElement('option');
      opt.value = q.quality;
      opt.textContent = q.label;
      qualitySelect.appendChild(opt);
    }
  }

  if (
    state.currentQuality &&
    Array.from(qualitySelect.options).some((opt) => opt.value === state.currentQuality)
  ) {
    qualitySelect.value = state.currentQuality;
  }
  videoQualityBadgeEl.textContent = state.currentQualityLabel || 'Auto';
}

function updatePlayerUi(state: PlayerStateSnapshot): void {
  lastPlayerState = state;

  if (!state.ready) {
    if (!ytTabAlive) {
      pillYtEl.textContent = 'YouTube: Tab Closed';
      pillYtEl.className = 'pill pill-warn';
      placeholderTitle.textContent = 'YouTube tab was closed';
      placeholderSub.textContent = 'Paste a YouTube URL in the top bar to open a new video tab.';
    } else {
      pillYtEl.textContent = 'YouTube: Browsing';
      pillYtEl.className = 'pill pill-warn';
      placeholderTitle.textContent = state.title || 'Waiting for a YouTube video...';
      placeholderSub.textContent = obsStreamRequested
        ? 'OBS feed will resume automatically as soon as you play a video.'
        : 'Open any YouTube video or Short in the linked tab.';
    }
    videoTitleEl.textContent = state.title || 'No video playing';
    previewPlaceholder.classList.remove('hidden');
    return;
  }

  pillYtEl.textContent = 'YouTube: Linked';
  pillYtEl.className = 'pill pill-ok';
  videoTitleEl.textContent = state.title || 'YouTube Video';

  playPauseBtn.textContent = state.paused ? 'Play' : 'Pause';

  if (!isSeeking) {
    const maxVal = state.duration > 0 ? state.duration : 100;
    seekSlider.max = String(maxVal);
    seekSlider.value = String(Math.min(state.currentTime, maxVal));
    timeCurrentEl.textContent = formatTime(state.currentTime);
    timeTotalEl.textContent = state.isLive ? 'LIVE' : formatTime(state.duration);
  }

  const rateVal = String(state.playbackRate);
  if (Array.from(rateSelect.options).some((o) => o.value === rateVal)) {
    rateSelect.value = rateVal;
  }

  renderQualityDropdown(state);

  // Telemetry chips (YouTube native vs actual WebRTC encoded resolution + limit reason)
  statYtResEl.textContent =
    state.videoWidth > 0 && state.videoHeight > 0
      ? `YT: ${state.videoWidth}x${state.videoHeight}`
      : 'YT: --';

  if (state.obsSentWidth > 0 && state.obsSentHeight > 0) {
    statObsResEl.textContent = `OBS: ${state.obsSentWidth}x${state.obsSentHeight}`;
    const downscaled =
      state.videoWidth > 0 &&
      (state.obsSentWidth < state.videoWidth || state.obsSentHeight < state.videoHeight);
    statObsResEl.className = downscaled ? 'stat-chip warn' : 'stat-chip ok';
  } else {
    statObsResEl.textContent = 'OBS: --';
    statObsResEl.className = 'stat-chip';
  }

  statFpsEl.textContent = state.obsFps > 0 ? `${state.obsFps} fps` : '-- fps';
  statCodecEl.textContent = state.activeCodec || settings.codecPreference.toUpperCase();
  statBitrateEl.textContent =
    state.obsBitrateKbps > 0 ? `${(state.obsBitrateKbps / 1000).toFixed(1)} Mbps` : '-- Mbps';

  const limit = state.obsQualityLimit || 'none';
  if (state.obsStreamState === 'connected') {
    statLimitEl.textContent = `Limit: ${limit}`;
    statLimitEl.className = limit !== 'none' ? 'stat-chip warn' : 'stat-chip ok';
  } else {
    statLimitEl.textContent = 'Limit: --';
    statLimitEl.className = 'stat-chip';
  }

  // Stream status pill
  const isLive = state.obsStreamState === 'connected';
  liveDotEl.classList.toggle('live', isLive);
  if (isLive) {
    pillStreamEl.textContent = 'Feed: Live in OBS';
    pillStreamEl.className = 'pill pill-live';
  } else if (state.obsStreamState === 'connecting') {
    pillStreamEl.textContent = 'Feed: Connecting...';
    pillStreamEl.className = 'pill pill-warn';
  } else if (state.obsStreamState === 'failed') {
    pillStreamEl.textContent = 'Feed: Reconnecting';
    pillStreamEl.className = 'pill pill-warn';
  } else {
    pillStreamEl.textContent = 'Feed: Idle';
    pillStreamEl.className = 'pill pill-muted';
  }

  // Ad banner + ad gating state machine
  adBannerEl.classList.toggle('hidden', !state.isAd);
  if (state.isAd) {
    adBannerTextEl.textContent =
      settings.adMode === 'passthrough'
        ? 'YouTube ad playing (pass-through)'
        : settings.adMode === 'hide'
          ? 'YouTube ad playing (OBS hidden)'
          : 'YouTube ad playing (OBS frozen on clean frame)';
    skipAdBtn.classList.toggle('hidden', !state.adSkippable);
  }
  adGate.setAdActive(state.isAd);

  // Auto-sync OBS Browser Source resolution to YouTube native video dimensions
  if (!state.isAd && state.videoWidth > 0 && state.videoHeight > 0) {
    syncObsSourceResolution(state.videoWidth, state.videoHeight).catch(() => {});

    // Auto-adapt layout for YouTube Shorts (9:16)
    const verticalNow = isVerticalVideo(state.videoWidth, state.videoHeight);
    if (settings.autoSwitchShorts && verticalNow !== wasVerticalVideo) {
      wasVerticalVideo = verticalNow;
      if (verticalNow) {
        applyLayoutPreset('shorts-center', false).catch(() => {});
      } else {
        applyLayoutPreset(lastLandscapeLayout, false).catch(() => {});
      }
    }
  }
}

function buildLayoutGrid(): void {
  const thumbStyles: Record<LayoutPresetId, string> = {
    fullscreen: 'inset:2px;',
    'reaction-split': 'top:2px;bottom:2px;right:2px;width:68%;',
    'pip-top-right': 'top:2px;right:2px;width:44%;height:46%;',
    'pip-top-left': 'top:2px;left:2px;width:44%;height:46%;',
    'pip-bottom-right': 'bottom:2px;right:2px;width:44%;height:46%;',
    'pip-bottom-left': 'bottom:2px;left:2px;width:44%;height:46%;',
    'shorts-center': 'top:2px;bottom:2px;left:34%;width:32%;',
    'shorts-right': 'top:2px;bottom:2px;right:3px;width:32%;',
  };

  layoutGridEl.innerHTML = '';
  for (const preset of LAYOUT_PRESETS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'layout-btn';
    btn.dataset.layout = preset.id;
    btn.title = preset.label;
    btn.disabled = true;
    btn.innerHTML = `
      <span class="layout-thumb"><span class="layout-thumb-box" style="${thumbStyles[preset.id]}"></span></span>
      <span>${preset.shortLabel}</span>
    `;
    btn.addEventListener('click', () => {
      applyLayoutPreset(preset.id, true).catch(() => {});
    });
    layoutGridEl.appendChild(btn);
  }
}

function bindUiEvents(): void {
  loadUrlForm.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const url = urlInput.value.trim();
    if (!url || !isYouTubeHostUrl(url)) {
      setObsLog('Enter a valid https://www.youtube.com/... URL.');
      return;
    }
    if (ytTabAlive && ytTabId > 0) {
      sendPlayerCommand({ type: 'loadUrl', url });
      setObsLog('Loading new YouTube video...');
    } else {
      // Previous YouTube tab was closed; ask background to open a fresh one and rebind Studio.
      setObsLog('Opening a new YouTube tab...');
      chrome.runtime.sendMessage(
        { kind: 'OPEN_YOUTUBE_TAB', url } satisfies ExtensionMessage,
        (res?: { ok?: boolean; newTabId?: number; error?: string }) => {
          if (res?.ok && res.newTabId) {
            connectToYouTubeTab(res.newTabId);
            setObsLog('Linked new YouTube tab. Waiting for video to load...');
          } else {
            setObsLog(res?.error || 'Could not open YouTube tab.');
          }
        }
      );
    }
    urlInput.value = '';
  });

  focusYtBtn.addEventListener('click', () => {
    if (ytTabId) postPort({ kind: 'FOCUS_TAB', targetTabId: ytTabId });
  });
  adFocusYtBtn.addEventListener('click', () => {
    if (ytTabId) postPort({ kind: 'FOCUS_TAB', targetTabId: ytTabId });
  });
  skipAdBtn.addEventListener('click', () => {
    sendPlayerCommand({ type: 'skipAdNow' });
  });

  playPauseBtn.addEventListener('click', () => sendPlayerCommand({ type: 'togglePlay' }));
  skipBack10Btn.addEventListener('click', () => sendPlayerCommand({ type: 'skip', deltaSeconds: -10 }));
  skipBack5Btn.addEventListener('click', () => sendPlayerCommand({ type: 'skip', deltaSeconds: -5 }));
  skipFwd5Btn.addEventListener('click', () => sendPlayerCommand({ type: 'skip', deltaSeconds: 5 }));
  skipFwd10Btn.addEventListener('click', () => sendPlayerCommand({ type: 'skip', deltaSeconds: 10 }));

  seekSlider.addEventListener('pointerdown', () => {
    isSeeking = true;
  });
  seekSlider.addEventListener('input', () => {
    timeCurrentEl.textContent = formatTime(Number(seekSlider.value));
  });
  seekSlider.addEventListener('change', () => {
    isSeeking = false;
    sendPlayerCommand({ type: 'seek', time: Number(seekSlider.value) });
  });

  rateSelect.addEventListener('change', () => {
    sendPlayerCommand({ type: 'setRate', rate: Number(rateSelect.value) });
  });

  qualitySelect.addEventListener('change', () => {
    sendPlayerCommand({ type: 'setQuality', quality: qualitySelect.value });
  });

  localMuteBtn.addEventListener('click', () => {
    localMuted = !localMuted;
    localMuteBtn.textContent = localMuted ? 'Local: Muted' : 'Local: On';
    localMuteBtn.classList.toggle('danger', localMuted);
    sendPlayerCommand({ type: 'setLocalVolume', volume: localVolume, muted: localMuted });
  });

  localVolumeSlider.addEventListener('input', () => {
    localVolume = Number(localVolumeSlider.value) / 100;
    localVolumeVal.textContent = `${Math.round(localVolume * 100)}%`;
    sendPlayerCommand({ type: 'setLocalVolume', volume: localVolume, muted: localMuted });
  });

  obsGainSlider.addEventListener('input', () => {
    obsGain = Number(obsGainSlider.value) / 100;
    obsGainVal.textContent = `${Math.round(obsGain * 100)}%`;
    sendPlayerCommand({ type: 'setObsGain', gain: obsGain });
  });

  pausePreviewBtn.addEventListener('click', () => {
    setPreviewPausedState(!previewPaused);
  });

  autoPausePreviewCheck.addEventListener('change', async () => {
    settings = await saveSettings({ autoPausePreviewWhenLive: autoPausePreviewCheck.checked });
    if (obsStreamRequested) {
      setPreviewPausedState(
        settings.autoPausePreviewWhenLive,
        'Preview auto-paused while OBS is live'
      );
    }
  });

  obsConnectBtn.addEventListener('click', () => {
    if (obsClient.isConnected) {
      stopObsStreaming().catch(() => {});
      obsClient.disconnect();
      provisionedSceneItemId = null;
      updateObsUiControls();
      setObsLog('Disconnected from OBS.');
    } else {
      connectObs().catch(() => {});
    }
  });

  provisionBtn.addEventListener('click', () => {
    provisionObsSceneAndSource().catch(() => {});
  });

  streamToggleBtn.addEventListener('click', () => {
    if (obsStreamRequested) {
      stopObsStreaming().catch(() => {});
    } else {
      startObsStreaming().catch(() => {});
    }
  });

  switchSceneBtn.addEventListener('click', async () => {
    if (!obsClient.isConnected || !provisionedSceneName) return;
    try {
      await obsClient.setCurrentProgramScene(provisionedSceneName);
      setObsLog(`Switched OBS program scene to "${provisionedSceneName}".`);
    } catch (err) {
      setObsLog(err instanceof Error ? err.message : 'Could not switch OBS scene.');
    }
  });

  panicHideBtn.addEventListener('click', () => {
    manualHidden = !manualHidden;
    adGate.setManualHidden(manualHidden);
    updateObsUiControls();
  });

  autoShortsCheck.addEventListener('change', async () => {
    settings = await saveSettings({ autoSwitchShorts: autoShortsCheck.checked });
  });

  matchNativeResCheck.addEventListener('change', async () => {
    settings = await saveSettings({ matchNativeResolution: matchNativeResCheck.checked });
    if (settings.matchNativeResolution && lastPlayerState?.videoWidth) {
      syncObsSourceResolution(lastPlayerState.videoWidth, lastPlayerState.videoHeight).catch(
        () => {}
      );
    }
  });

  const pushAdOptions = async () => {
    const mode = adModeSelect.value as AdHandlingMode;
    const autoSkipAds = autoSkipAdsCheck.checked;
    const muteLocalDuringAds = muteLocalAdsCheck.checked;
    settings = await saveSettings({ adMode: mode, autoSkipAds, muteLocalDuringAds });
    adGate.setMode(mode);
    sendPlayerCommand({ type: 'setAdOptions', mode, autoSkipAds, muteLocalDuringAds });
    broadcastToReceiver({
      type: 'config',
      adFreezeEnabled: mode === 'freeze',
    }).catch(() => {});
  };
  adModeSelect.addEventListener('change', () => {
    pushAdOptions().catch(() => {});
  });
  autoSkipAdsCheck.addEventListener('change', () => {
    pushAdOptions().catch(() => {});
  });
  muteLocalAdsCheck.addEventListener('change', () => {
    pushAdOptions().catch(() => {});
  });

  const pushEncodingOptions = async () => {
    const codec = codecSelect.value as VideoCodecPreference;
    const maxBitrateOverrideKbps = Number(bitrateSelect.value) || 0;
    settings = await saveSettings({ codecPreference: codec, maxBitrateOverrideKbps });
    sendPlayerCommand({
      type: 'setEncodingOptions',
      codec,
      maxBitrateOverrideKbps,
    });
  };
  codecSelect.addEventListener('change', () => {
    pushEncodingOptions().catch(() => {});
  });
  bitrateSelect.addEventListener('change', () => {
    pushEncodingOptions().catch(() => {});
  });

  receiverModeSelect.addEventListener('change', async () => {
    updateReceiverModeVisibility();
    settings = await saveSettings({
      receiverMode: receiverModeSelect.value as ReceiverDeliveryMode,
    });
  });

  localPathInput.addEventListener('change', async () => {
    settings = await saveSettings({ localReceiverPath: localPathInput.value.trim() });
  });
  customUrlInput.addEventListener('change', async () => {
    settings = await saveSettings({ customReceiverUrl: customUrlInput.value.trim() });
  });
  showIdleFrameCheck.addEventListener('change', async () => {
    settings = await saveSettings({ showIdleFrame: showIdleFrameCheck.checked });
  });

  downloadReceiverBtn.addEventListener('click', () => {
    saveLocalReceiverHtmlAndApply().catch(() => {});
  });

  // Global keyboard shortcuts when not typing in an input/select.
  window.addEventListener('keydown', (ev) => {
    const tag = (ev.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (ev.metaKey || ev.ctrlKey || ev.altKey) return;

    if (ev.code === 'Space') {
      ev.preventDefault();
      sendPlayerCommand({ type: 'togglePlay' });
    } else if (ev.code === 'ArrowLeft') {
      ev.preventDefault();
      sendPlayerCommand({ type: 'skip', deltaSeconds: -5 });
    } else if (ev.code === 'ArrowRight') {
      ev.preventDefault();
      sendPlayerCommand({ type: 'skip', deltaSeconds: 5 });
    } else if (ev.key === 'j' || ev.key === 'J') {
      sendPlayerCommand({ type: 'skip', deltaSeconds: -10 });
    } else if (ev.key === 'l' || ev.key === 'L') {
      sendPlayerCommand({ type: 'skip', deltaSeconds: 10 });
    } else if (ev.key === 'm' || ev.key === 'M') {
      localMuteBtn.click();
    } else if (ev.key === 'h' || ev.key === 'H') {
      if (!panicHideBtn.disabled) panicHideBtn.click();
    }
  });
}

function resetTelemetryChips(): void {
  statYtResEl.textContent = 'YT: --';
  statObsResEl.textContent = 'OBS: --';
  statObsResEl.className = 'stat-chip';
  statFpsEl.textContent = '-- fps';
  statCodecEl.textContent = '--';
  statBitrateEl.textContent = '-- Mbps';
  statLimitEl.textContent = 'Limit: --';
  statLimitEl.className = 'stat-chip';
  liveDotEl.classList.remove('live');
  pillStreamEl.textContent = 'Feed: Idle';
  pillStreamEl.className = 'pill pill-muted';
}

function stopKeepAliveCapture(): void {
  if (keepAliveStream) {
    keepAliveStream.getTracks().forEach((t) => t.stop());
    keepAliveStream = null;
    keepAliveVideo.srcObject = null;
  }
  pillKeepAliveEl.textContent = 'Keep-Alive: Off';
  pillKeepAliveEl.className = 'pill pill-muted';
}

function scheduleReattachToYouTube(): void {
  if (!ytTabAlive || !ytTabId) return;
  if (reattachDebounceTimer !== null) {
    clearTimeout(reattachDebounceTimer);
  }
  reattachDebounceTimer = setTimeout(() => {
    reattachDebounceTimer = null;
    if (!ytTabAlive || !ytTabId) return;

    postPort({ kind: 'STUDIO_ATTACH', targetTabId: ytTabId });
    sendPlayerCommand({ type: 'setLocalVolume', volume: localVolume, muted: localMuted });
    sendPlayerCommand({ type: 'setObsGain', gain: obsGain });
    sendPlayerCommand({
      type: 'setAdOptions',
      mode: settings.adMode,
      autoSkipAds: settings.autoSkipAds,
      muteLocalDuringAds: settings.muteLocalDuringAds,
    });
    sendPlayerCommand({ type: 'setPreviewPaused', paused: previewPaused });

    if (!previewPaused) {
      postPort({ kind: 'START_PREVIEW', targetTabId: ytTabId });
    }

    if (obsStreamRequested && obsClient.isConnected) {
      setObsLog('YouTube reloaded. Reconnecting OBS stream automatically...');
      postPort({
        kind: 'START_OBS_STREAM',
        targetTabId: ytTabId,
        codec: settings.codecPreference,
        maxBitrateOverrideKbps: settings.maxBitrateOverrideKbps,
        adMode: settings.adMode,
        autoSkipAds: settings.autoSkipAds,
        muteLocalDuringAds: settings.muteLocalDuringAds,
      });
      broadcastToReceiver({
        type: 'config',
        adFreezeEnabled: settings.adMode === 'freeze',
      }).catch(() => {});
    }
  }, 350);
}

function handleYouTubeUnloading(): void {
  resetPreviewPeer();
  adBannerEl.classList.add('hidden');
  adGate.setAdActive(false);
  pillYtEl.textContent = 'YouTube: Reloading...';
  pillYtEl.className = 'pill pill-warn';
  placeholderTitle.textContent = 'YouTube tab is reloading...';
  placeholderSub.textContent = obsStreamRequested
    ? 'OBS feed will reconnect automatically once the video loads.'
    : 'Waiting for YouTube to finish loading.';
  previewPlaceholder.classList.remove('hidden');

  if (obsStreamRequested && obsClient.isConnected) {
    // Clear the old frozen frame in OBS while the page reloads; auto-restarts on CONTENT_READY.
    broadcastToReceiver({ type: 'stop' }).catch(() => {});
    pillStreamEl.textContent = 'Feed: Reconnecting...';
    pillStreamEl.className = 'pill pill-warn';
  }
}

function handleYouTubeLeftSite(): void {
  resetPreviewPeer();
  adBannerEl.classList.add('hidden');
  adGate.setAdActive(false);
  resetTelemetryChips();

  if (obsStreamRequested && obsClient.isConnected) {
    broadcastToReceiver({ type: 'stop' }).catch(() => {});
  }

  pillYtEl.textContent = 'YouTube: Left Site';
  pillYtEl.className = 'pill pill-warn';
  videoTitleEl.textContent = 'Linked tab left YouTube';
  placeholderTitle.textContent = 'Linked tab navigated away from YouTube';
  placeholderSub.textContent =
    'Navigate back to YouTube or paste a YouTube URL in the top bar above.';
  previewPlaceholder.classList.remove('hidden');
  setObsLog('Linked tab left YouTube. OBS feed cleared cleanly.');
}

function handleYouTubeTabClosed(): void {
  ytTabAlive = false;
  obsStreamRequested = false;
  if (reattachDebounceTimer !== null) {
    clearTimeout(reattachDebounceTimer);
    reattachDebounceTimer = null;
  }

  resetPreviewPeer();
  stopKeepAliveCapture();
  adBannerEl.classList.add('hidden');
  adGate.setAdActive(false);
  resetTelemetryChips();

  if (obsClient.isConnected) {
    broadcastToReceiver({ type: 'stop' }).catch(() => {});
  }

  pillYtEl.textContent = 'YouTube: Tab Closed';
  pillYtEl.className = 'pill pill-warn';
  videoTitleEl.textContent = 'YouTube tab closed';
  placeholderTitle.textContent = 'YouTube tab was closed';
  placeholderSub.textContent =
    'OBS feed has been cleared. Paste a YouTube URL in the top bar to open a new tab.';
  previewPlaceholder.classList.remove('hidden');
  updateObsUiControls();
  setObsLog('YouTube tab closed. OBS feed stopped cleanly.');
}

function connectToYouTubeTab(tabId: number): void {
  if (bgPort) {
    try {
      bgPort.disconnect();
    } catch {
      // Ignore.
    }
    bgPort = null;
  }

  ytTabId = tabId;
  ytTabAlive = tabId > 0;
  updateObsUiControls();

  if (!ytTabId) return;

  const updatedParams = new URLSearchParams(location.search);
  updatedParams.set('tabId', String(tabId));
  updatedParams.delete('streamId');
  history.replaceState(null, '', `${location.pathname}?${updatedParams.toString()}`);

  bgPort = chrome.runtime.connect({ name: `studio:${ytTabId}` });
  bgPort.onMessage.addListener((msg: ExtensionMessage) => {
    if (msg.kind === 'YT_TAB_OPENED') {
      connectToYouTubeTab(msg.newTabId);
      setObsLog('Linked new YouTube tab. Waiting for video to load...');
      return;
    }

    if (msg.kind === 'CONTENT_UNLOADING') {
      handleYouTubeUnloading();
      return;
    }

    if (msg.kind === 'CONTENT_READY' || msg.kind === 'YT_TAB_RELOADED') {
      ytTabAlive = true;
      updateObsUiControls();
      scheduleReattachToYouTube();
      return;
    }

    if (msg.kind === 'YT_TAB_LEFT_YOUTUBE') {
      handleYouTubeLeftSite();
      return;
    }

    if (msg.kind === 'YT_TAB_CLOSED') {
      handleYouTubeTabClosed();
      return;
    }

    if (msg.kind === 'PLAYER_STATE') {
      updatePlayerUi(msg.state);
      return;
    }

    if (msg.kind === 'SIGNAL_PREVIEW_FROM_CONTENT') {
      handlePreviewSignalFromContent(msg.payload).catch(() => {});
      return;
    }

    if (msg.kind === 'SIGNAL_OBS_FROM_CONTENT') {
      broadcastToReceiver(msg.payload).catch(() => {});
    }
  });

  scheduleReattachToYouTube();
}

async function init(): Promise<void> {
  settings = await loadSettings();
  activeLayout = settings.defaultLayout;
  if (!LAYOUT_PRESETS.find((p) => p.id === activeLayout)?.isVerticalPreset) {
    lastLandscapeLayout = activeLayout;
  }

  obsHostInput.value = settings.obsHost;
  obsPortInput.value = String(settings.obsPort);
  obsPasswordInput.value = settings.obsPassword;
  sceneNameInput.value = settings.sceneName;
  sourceNameInput.value = settings.sourceName;
  autoShortsCheck.checked = settings.autoSwitchShorts;
  matchNativeResCheck.checked = settings.matchNativeResolution;
  adModeSelect.value = settings.adMode;
  autoSkipAdsCheck.checked = settings.autoSkipAds;
  muteLocalAdsCheck.checked = settings.muteLocalDuringAds;
  codecSelect.value = settings.codecPreference;
  bitrateSelect.value = String(settings.maxBitrateOverrideKbps);
  autoPausePreviewCheck.checked = settings.autoPausePreviewWhenLive;
  receiverModeSelect.value = settings.receiverMode;
  localPathInput.value = settings.localReceiverPath;
  customUrlInput.value = settings.customReceiverUrl;
  showIdleFrameCheck.checked = settings.showIdleFrame;
  updateReceiverModeVisibility();

  buildLayoutGrid();
  const initialMeta = LAYOUT_PRESETS.find((p) => p.id === activeLayout);
  activeLayoutLabelEl.textContent = initialMeta?.label ?? activeLayout;
  layoutGridEl
    .querySelector<HTMLButtonElement>(`.layout-btn[data-layout="${activeLayout}"]`)
    ?.classList.add('active');

  obsClient = new ObsClient({
    onCustomEvent: handleObsCustomEvent,
    onSceneListChanged: () => {
      refreshObsScenes().catch(() => {});
    },
    onDisconnected: (reason) => {
      provisionedSceneItemId = null;
      obsStreamRequested = false;
      receiverReady = false;
      updateObsUiControls();
      setObsLog(`OBS disconnected: ${reason}`);
    },
  });

  adGate = new AdGateController(
    { mode: settings.adMode, settleDelayMs: 200 },
    {
      onChange: (snap) => {
        if (!obsClient.isConnected) return;
        broadcastToReceiver({
          type: 'ad-gate',
          active: snap.receiverGateActive,
          mode: snap.receiverGateMode,
        }).catch(() => {});
        if (provisionedSceneName && provisionedSceneItemId !== null) {
          obsClient
            .setSceneItemEnabled(
              provisionedSceneName,
              provisionedSceneItemId,
              snap.obsSourceVisible
            )
            .catch(() => {});
        }
      },
    }
  );

  bindUiEvents();
  updateObsUiControls();

  if (ytTabId) {
    await startKeepAliveCapture();
    connectToYouTubeTab(ytTabId);
  } else {
    placeholderTitle.textContent = 'No YouTube tab linked';
    placeholderSub.textContent =
      'Paste a YouTube URL in the top bar or launch VideoReactor from a YouTube tab.';
  }

  // Auto-connect to OBS in the background on Studio launch.
  connectObs().catch(() => {});
}

window.addEventListener('beforeunload', () => {
  adGate?.dispose();
  if (keepAliveStream) {
    keepAliveStream.getTracks().forEach((t) => t.stop());
    keepAliveStream = null;
    keepAliveVideo.srcObject = null;
  }
  if (obsStreamRequested) {
    broadcastToReceiver({ type: 'stop' }).catch(() => {});
  }
  obsClient?.disconnect();
});

init().catch(() => {});
