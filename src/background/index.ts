import type { ExtensionMessage } from '../shared/messages';
import { isYouTubeHostUrl } from '../shared/streamLifecycle';

const studioPortsByYtTab = new Map<number, Set<chrome.runtime.Port>>();
const ytTabByStudioPort = new Map<chrome.runtime.Port, number>();
const studioTabByYtTab = new Map<number, number>();

function registerPort(ytTabId: number, port: chrome.runtime.Port): void {
  let set = studioPortsByYtTab.get(ytTabId);
  if (!set) {
    set = new Set();
    studioPortsByYtTab.set(ytTabId, set);
  }
  set.add(port);
  ytTabByStudioPort.set(port, ytTabId);
  if (port.sender?.tab?.id) {
    studioTabByYtTab.set(ytTabId, port.sender.tab.id);
  }
}

function unregisterPort(port: chrome.runtime.Port): void {
  const ytTabId = ytTabByStudioPort.get(port);
  if (ytTabId === undefined) return;
  ytTabByStudioPort.delete(port);

  const set = studioPortsByYtTab.get(ytTabId);
  if (set) {
    set.delete(port);
    if (set.size === 0) {
      studioPortsByYtTab.delete(ytTabId);
      studioTabByYtTab.delete(ytTabId);
      // Stop capture streams cleanly when the last Studio tab for this video closes.
      chrome.tabs
        .sendMessage(ytTabId, { kind: 'STOP_OBS_STREAM', targetTabId: ytTabId } satisfies ExtensionMessage)
        .catch(() => {});
      chrome.tabs
        .sendMessage(ytTabId, { kind: 'STOP_PREVIEW', targetTabId: ytTabId } satisfies ExtensionMessage)
        .catch(() => {});
    }
  }
}

async function ensureContentScripts(tabId: number): Promise<void> {
  try {
    await chrome.tabs.sendMessage(tabId, { kind: 'PING_CONTENT' } satisfies ExtensionMessage);
    return;
  } catch {
    // Tab was likely open before the extension loaded/reloaded; inject both scripts.
  }

  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['pageBridge.js'],
      world: 'MAIN',
    });
  } catch {
    // Ignore if already injected or tab navigated away.
  }

  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['content.js'],
      world: 'ISOLATED',
    });
  } catch {
    // Caller will report if messaging still fails.
  }
}

async function getKeepAliveStreamId(targetTabId: number): Promise<string | null> {
  if (!chrome.tabCapture?.getMediaStreamId) {
    return null;
  }
  return new Promise<string | null>((resolve) => {
    try {
      chrome.tabCapture.getMediaStreamId({ targetTabId }, (streamId) => {
        if (chrome.runtime.lastError || !streamId) {
          resolve(null);
          return;
        }
        resolve(streamId);
      });
    } catch {
      resolve(null);
    }
  });
}

async function launchStudioForTab(targetTabId: number, captureKeepAlive: boolean): Promise<number> {
  await ensureContentScripts(targetTabId);

  const streamId = captureKeepAlive ? await getKeepAliveStreamId(targetTabId) : null;
  const params = new URLSearchParams({ tabId: String(targetTabId) });
  if (streamId) {
    params.set('streamId', streamId);
  }
  const studioUrl = `${chrome.runtime.getURL('studio.html')}?${params.toString()}`;

  const existingStudioTabId = studioTabByYtTab.get(targetTabId);
  if (existingStudioTabId !== undefined) {
    try {
      const existingTab = await chrome.tabs.get(existingStudioTabId);
      if (existingTab.id !== undefined) {
        if (streamId) {
          await chrome.tabs.update(existingTab.id, { url: studioUrl, active: true });
        } else {
          await chrome.tabs.update(existingTab.id, { active: true });
        }
        if (existingTab.windowId !== undefined) {
          await chrome.windows.update(existingTab.windowId, { focused: true });
        }
        return existingTab.id;
      }
    } catch {
      studioTabByYtTab.delete(targetTabId);
    }
  }

  const created = await chrome.tabs.create({ url: studioUrl, active: true });
  if (created.id !== undefined) {
    studioTabByYtTab.set(targetTabId, created.id);
    return created.id;
  }
  return -1;
}

function forwardToStudioPorts(ytTabId: number, msg: ExtensionMessage): void {
  const ports = studioPortsByYtTab.get(ytTabId);
  if (!ports) return;
  for (const port of ports) {
    try {
      port.postMessage(msg);
    } catch {
      unregisterPort(port);
    }
  }
}

chrome.runtime.onConnect.addListener((port) => {
  if (!port.name.startsWith('studio:')) return;
  const ytTabId = Number(port.name.slice('studio:'.length));
  if (!Number.isFinite(ytTabId) || ytTabId <= 0) {
    port.disconnect();
    return;
  }

  registerPort(ytTabId, port);

  port.onMessage.addListener((msg: ExtensionMessage) => {
    if (msg.kind === 'FOCUS_TAB') {
      chrome.tabs
        .update(msg.targetTabId, { active: true })
        .then((tab) => {
          if (tab?.windowId !== undefined) {
            chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
          }
        })
        .catch(() => {});
      return;
    }

    if (msg.kind === 'OPEN_YOUTUBE_TAB') {
      if (!isYouTubeHostUrl(msg.url)) return;
      chrome.tabs
        .create({ url: msg.url, active: false })
        .then((tab) => {
          if (tab.id !== undefined) {
            port.postMessage({
              kind: 'YT_TAB_OPENED',
              newTabId: tab.id,
              url: msg.url,
            } satisfies ExtensionMessage);
          }
        })
        .catch(() => {});
      return;
    }

    if (
      msg.kind === 'STUDIO_ATTACH' ||
      msg.kind === 'START_OBS_STREAM' ||
      msg.kind === 'STOP_OBS_STREAM' ||
      msg.kind === 'START_PREVIEW' ||
      msg.kind === 'STOP_PREVIEW' ||
      msg.kind === 'PLAYER_COMMAND' ||
      msg.kind === 'SIGNAL_OBS_TO_CONTENT' ||
      msg.kind === 'SIGNAL_PREVIEW_TO_CONTENT'
    ) {
      ensureContentScripts(msg.targetTabId)
        .then(() => chrome.tabs.sendMessage(msg.targetTabId, msg))
        .catch(() => {
          // Notify Studio that target YouTube tab is unavailable.
          port.postMessage({
            kind: 'PLAYER_STATE',
            sourceTabId: msg.targetTabId,
            state: {
              tabId: msg.targetTabId,
              ready: false,
              title: 'YouTube tab disconnected',
              videoId: '',
              url: '',
              currentTime: 0,
              duration: 0,
              paused: true,
              playbackRate: 1,
              videoWidth: 0,
              videoHeight: 0,
              currentQuality: 'auto',
              currentQualityLabel: 'Auto',
              availableQualities: [],
              isAd: false,
              adSkippable: false,
              isLive: false,
              obsStreamState: 'idle',
              previewState: 'idle',
              activeCodec: '',
              obsBitrateKbps: 0,
              obsFps: 0,
              obsSentWidth: 0,
              obsSentHeight: 0,
              obsQualityLimit: 'none',
            },
          } satisfies ExtensionMessage);
        });
    }
  });

  port.onDisconnect.addListener(() => {
    unregisterPort(port);
  });
});

chrome.runtime.onMessage.addListener((msg: ExtensionMessage, sender, sendResponse) => {
  if (msg.kind === 'OPEN_YOUTUBE_TAB') {
    if (!isYouTubeHostUrl(msg.url)) {
      sendResponse({ ok: false, error: 'Invalid YouTube URL' });
      return false;
    }
    chrome.tabs
      .create({ url: msg.url, active: false })
      .then((tab) => sendResponse({ ok: true, newTabId: tab.id ?? 0 }))
      .catch((err: unknown) =>
        sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) })
      );
    return true;
  }

  if (msg.kind === 'LAUNCH_STUDIO') {
    const targetTabId = msg.targetTabId > 0 ? msg.targetTabId : sender.tab?.id;
    if (!targetTabId) {
      sendResponse({ ok: false, error: 'No YouTube tab found' });
      return false;
    }
    launchStudioForTab(targetTabId, msg.captureKeepAlive)
      .then((studioTabId) => sendResponse({ ok: true, studioTabId }))
      .catch((err: unknown) =>
        sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) })
      );
    return true;
  }

  if (
    msg.kind === 'PLAYER_STATE' ||
    msg.kind === 'SIGNAL_OBS_FROM_CONTENT' ||
    msg.kind === 'SIGNAL_PREVIEW_FROM_CONTENT' ||
    msg.kind === 'CONTENT_READY' ||
    msg.kind === 'CONTENT_UNLOADING'
  ) {
    const sourceTabId = sender.tab?.id ?? msg.sourceTabId;
    if (sourceTabId !== undefined) {
      forwardToStudioPorts(sourceTabId, { ...msg, sourceTabId });
    }
    return false;
  }

  return false;
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (!studioPortsByYtTab.has(tabId)) return;
  const currentUrl = changeInfo.url ?? tab.url;

  if (changeInfo.status === 'loading' && currentUrl && !isYouTubeHostUrl(currentUrl)) {
    forwardToStudioPorts(tabId, {
      kind: 'YT_TAB_LEFT_YOUTUBE',
      sourceTabId: tabId,
      url: currentUrl,
    });
    return;
  }

  if (changeInfo.status === 'complete' && currentUrl) {
    if (isYouTubeHostUrl(currentUrl)) {
      ensureContentScripts(tabId)
        .then(() => {
          forwardToStudioPorts(tabId, {
            kind: 'YT_TAB_RELOADED',
            sourceTabId: tabId,
            url: currentUrl,
          });
        })
        .catch(() => {});
    } else {
      forwardToStudioPorts(tabId, {
        kind: 'YT_TAB_LEFT_YOUTUBE',
        sourceTabId: tabId,
        url: currentUrl,
      });
    }
  }
});

chrome.tabs.onRemoved.addListener((closedTabId) => {
  studioTabByYtTab.delete(closedTabId);
  const ports = studioPortsByYtTab.get(closedTabId);
  if (ports) {
    forwardToStudioPorts(closedTabId, {
      kind: 'YT_TAB_CLOSED',
      sourceTabId: closedTabId,
    });
  }
});
