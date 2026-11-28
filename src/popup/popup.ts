import type { ExtensionMessage } from '../shared/messages';
import { ObsClient } from '../shared/obsClient';
import { loadSettings, saveSettings } from '../shared/storage';

const tabTitleEl = document.getElementById('tab-title') as HTMLDivElement;
const tabHintEl = document.getElementById('tab-hint') as HTMLDivElement;
const launchBtn = document.getElementById('launch-btn') as HTMLButtonElement;
const obsHostInput = document.getElementById('obs-host') as HTMLInputElement;
const obsPortInput = document.getElementById('obs-port') as HTMLInputElement;
const obsPasswordInput = document.getElementById('obs-password') as HTMLInputElement;
const testObsBtn = document.getElementById('test-obs-btn') as HTMLButtonElement;
const testStatusEl = document.getElementById('test-status') as HTMLSpanElement;
const obsPillEl = document.getElementById('obs-pill') as HTMLSpanElement;

let activeYouTubeTabId: number | null = null;

function isYouTubeVideoUrl(url?: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return (
      (parsed.hostname === 'www.youtube.com' ||
        parsed.hostname === 'youtube.com' ||
        parsed.hostname === 'm.youtube.com') &&
      (parsed.pathname === '/watch' || parsed.pathname.startsWith('/shorts/'))
    );
  } catch {
    return false;
  }
}

async function testObsConnection(host: string, port: number, password: string): Promise<void> {
  testStatusEl.textContent = 'Testing...';
  const client = new ObsClient();
  try {
    const info = await client.connect({ host, port, password }, 4000);
    obsPillEl.textContent = `OBS ${info.obsStudioVersion}`;
    obsPillEl.className = 'pill pill-ok';
    testStatusEl.textContent = 'Connected and saved';
  } catch (err) {
    obsPillEl.textContent = 'OBS Offline';
    obsPillEl.className = 'pill pill-err';
    testStatusEl.textContent = err instanceof Error ? err.message : 'Connection failed';
  } finally {
    client.disconnect();
  }
}

async function init(): Promise<void> {
  const settings = await loadSettings();
  obsHostInput.value = settings.obsHost;
  obsPortInput.value = String(settings.obsPort);
  obsPasswordInput.value = settings.obsPassword;

  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (activeTab?.id && isYouTubeVideoUrl(activeTab.url)) {
    activeYouTubeTabId = activeTab.id;
    tabTitleEl.textContent = (activeTab.title ?? 'YouTube Video').replace(/\s*-\s*YouTube\s*$/i, '');
    tabHintEl.textContent = 'Launches Reactor Studio with background anti-throttling enabled.';
    launchBtn.disabled = false;
  } else {
    tabTitleEl.textContent = 'No YouTube video detected';
    tabHintEl.textContent = 'Open any YouTube video or Short, then click here to start.';
    launchBtn.disabled = true;
  }

  // Quick non-blocking OBS reachability check.
  testObsConnection(settings.obsHost, settings.obsPort, settings.obsPassword).catch(() => {});
}

testObsBtn.addEventListener('click', async () => {
  const host = obsHostInput.value.trim() || '127.0.0.1';
  const port = Number(obsPortInput.value) || 4455;
  const password = obsPasswordInput.value;
  await saveSettings({ obsHost: host, obsPort: port, obsPassword: password });
  await testObsConnection(host, port, password);
});

launchBtn.addEventListener('click', async () => {
  if (!activeYouTubeTabId) return;
  launchBtn.disabled = true;
  launchBtn.textContent = 'Opening Studio...';

  const host = obsHostInput.value.trim() || '127.0.0.1';
  const port = Number(obsPortInput.value) || 4455;
  const password = obsPasswordInput.value;
  await saveSettings({ obsHost: host, obsPort: port, obsPassword: password });

  chrome.runtime.sendMessage(
    {
      kind: 'LAUNCH_STUDIO',
      targetTabId: activeYouTubeTabId,
      captureKeepAlive: true,
    } satisfies ExtensionMessage,
    () => {
      window.close();
    }
  );
});

init().catch(() => {});
