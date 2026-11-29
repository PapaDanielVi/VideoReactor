import type { AdHandlingMode } from './adGate';
import type { VideoCodecPreference } from './webrtcConfig';

export interface QualityOption {
  quality: string;
  label: string;
  isPlayable: boolean;
}

export interface PlayerStateSnapshot {
  tabId?: number;
  ready: boolean;
  title: string;
  videoId: string;
  url: string;
  currentTime: number;
  duration: number;
  paused: boolean;
  playbackRate: number;
  videoWidth: number;
  videoHeight: number;
  currentQuality: string;
  currentQualityLabel: string;
  availableQualities: QualityOption[];
  isAd: boolean;
  adSkippable: boolean;
  isLive: boolean;
  obsStreamState: 'idle' | 'connecting' | 'connected' | 'failed';
  previewState: 'idle' | 'connecting' | 'connected' | 'paused';
  activeCodec: string;
  obsBitrateKbps: number;
  obsFps: number;
  obsSentWidth: number;
  obsSentHeight: number;
  obsQualityLimit: string;
}

export type PlayerCommand =
  | { type: 'play' }
  | { type: 'pause' }
  | { type: 'togglePlay' }
  | { type: 'seek'; time: number }
  | { type: 'skip'; deltaSeconds: number }
  | { type: 'setRate'; rate: number }
  | { type: 'setQuality'; quality: string }
  | { type: 'loadUrl'; url: string }
  | { type: 'setLocalVolume'; volume: number; muted: boolean }
  | { type: 'setObsGain'; gain: number }
  | { type: 'setAdOptions'; mode: AdHandlingMode; autoSkipAds: boolean; muteLocalDuringAds: boolean }
  | { type: 'setPreviewPaused'; paused: boolean }
  | { type: 'setEncodingOptions'; codec: VideoCodecPreference; maxBitrateOverrideKbps: number }
  | { type: 'skipAdNow' };

export interface ObsSignalPayload {
  type: 'ready' | 'ping' | 'offer' | 'answer' | 'ice' | 'stop' | 'ad-gate' | 'config';
  sdp?: string;
  candidate?: RTCIceCandidateInit;
  active?: boolean;
  mode?: 'freeze' | 'hide';
  adFreezeEnabled?: boolean;
}

export interface PreviewSignalPayload {
  type: 'offer' | 'answer' | 'ice' | 'stop';
  sdp?: string;
  candidate?: RTCIceCandidateInit;
}

export type ExtensionMessage =
  | {
      kind: 'LAUNCH_STUDIO';
      targetTabId: number;
      captureKeepAlive: boolean;
    }
  | {
      kind: 'FOCUS_TAB';
      targetTabId: number;
    }
  | {
      kind: 'OPEN_YOUTUBE_TAB';
      url: string;
    }
  | {
      kind: 'YT_TAB_OPENED';
      newTabId: number;
      url: string;
    }
  | {
      kind: 'CONTENT_READY';
      sourceTabId?: number;
      url: string;
    }
  | {
      kind: 'CONTENT_UNLOADING';
      sourceTabId?: number;
    }
  | {
      kind: 'YT_TAB_RELOADED';
      sourceTabId: number;
      url: string;
    }
  | {
      kind: 'YT_TAB_LEFT_YOUTUBE';
      sourceTabId: number;
      url: string;
    }
  | {
      kind: 'YT_TAB_CLOSED';
      sourceTabId: number;
    }
  | {
      kind: 'STUDIO_ATTACH';
      targetTabId: number;
    }
  | {
      kind: 'START_OBS_STREAM';
      targetTabId: number;
      codec: VideoCodecPreference;
      maxBitrateOverrideKbps: number;
      adMode: AdHandlingMode;
      autoSkipAds: boolean;
      muteLocalDuringAds: boolean;
    }
  | {
      kind: 'STOP_OBS_STREAM';
      targetTabId: number;
    }
  | {
      kind: 'START_PREVIEW';
      targetTabId: number;
    }
  | {
      kind: 'STOP_PREVIEW';
      targetTabId: number;
    }
  | {
      kind: 'PLAYER_COMMAND';
      targetTabId: number;
      command: PlayerCommand;
    }
  | {
      kind: 'PLAYER_STATE';
      sourceTabId?: number;
      state: PlayerStateSnapshot;
    }
  | {
      kind: 'SIGNAL_OBS_TO_CONTENT';
      targetTabId: number;
      payload: ObsSignalPayload;
    }
  | {
      kind: 'SIGNAL_OBS_FROM_CONTENT';
      sourceTabId?: number;
      payload: ObsSignalPayload;
    }
  | {
      kind: 'SIGNAL_PREVIEW_TO_CONTENT';
      targetTabId: number;
      payload: PreviewSignalPayload;
    }
  | {
      kind: 'SIGNAL_PREVIEW_FROM_CONTENT';
      sourceTabId?: number;
      payload: PreviewSignalPayload;
    }
  | {
      kind: 'PING_CONTENT';
    };
