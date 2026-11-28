import type { AdHandlingMode } from './adGate';
import type { LayoutPresetId } from './layouts';
import type { VideoCodecPreference } from './webrtcConfig';

export type ReceiverDeliveryMode = 'data-url' | 'local-file' | 'custom-url';

export interface StoredSettings {
  obsHost: string;
  obsPort: number;
  obsPassword: string;
  sceneName: string;
  sourceName: string;
  channelId: string;
  receiverMode: ReceiverDeliveryMode;
  localReceiverPath: string;
  customReceiverUrl: string;
  showIdleFrame: boolean;
  defaultLayout: LayoutPresetId;
  autoSwitchShorts: boolean;
  adMode: AdHandlingMode;
  autoSkipAds: boolean;
  muteLocalDuringAds: boolean;
  codecPreference: VideoCodecPreference;
  maxBitrateOverrideKbps: number; // 0 = auto scale to YouTube resolution
  matchNativeResolution: boolean;
  autoPausePreviewWhenLive: boolean;
}

const STORAGE_KEY = 'videoreactor_settings_v1';

function generateChannelId(): string {
  const bytes = new Uint8Array(6);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export const DEFAULT_SETTINGS: StoredSettings = {
  obsHost: '127.0.0.1',
  obsPort: 4455,
  obsPassword: '',
  sceneName: 'VideoReactor',
  sourceName: 'VideoReactor Feed',
  channelId: 'vr-default',
  receiverMode: 'data-url',
  localReceiverPath: '',
  customReceiverUrl: '',
  showIdleFrame: false,
  defaultLayout: 'fullscreen',
  autoSwitchShorts: true,
  adMode: 'freeze',
  autoSkipAds: true,
  muteLocalDuringAds: true,
  codecPreference: 'h264',
  maxBitrateOverrideKbps: 0,
  matchNativeResolution: true,
  autoPausePreviewWhenLive: true,
};

export async function loadSettings(): Promise<StoredSettings> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) {
    return { ...DEFAULT_SETTINGS };
  }
  const result = await chrome.storage.local.get(STORAGE_KEY);
  const raw = (result[STORAGE_KEY] as Partial<StoredSettings> | undefined) ?? {};
  const merged: StoredSettings = {
    ...DEFAULT_SETTINGS,
    ...raw,
  };
  if (!raw.channelId || raw.channelId === 'vr-default') {
    merged.channelId = `vr-${generateChannelId()}`;
    await saveSettings({ channelId: merged.channelId });
  }
  return merged;
}

export async function saveSettings(patch: Partial<StoredSettings>): Promise<StoredSettings> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) {
    return { ...DEFAULT_SETTINGS, ...patch };
  }
  const currentResult = await chrome.storage.local.get(STORAGE_KEY);
  const current = (currentResult[STORAGE_KEY] as Partial<StoredSettings> | undefined) ?? {};
  const next: StoredSettings = {
    ...DEFAULT_SETTINGS,
    ...current,
    ...patch,
  };
  await chrome.storage.local.set({ [STORAGE_KEY]: next });
  return next;
}
