import { computeObsAuth } from './sha256';
import type { ObsCanvasSize, ObsSceneItemTransform } from './layouts';

export interface ObsConnectionConfig {
  host: string;
  port: number;
  password?: string;
}

export interface ObsBrowserSourceSettings {
  url?: string;
  is_local_file?: boolean;
  local_file?: string;
  width?: number;
  height?: number;
  fps?: number;
  fps_custom?: boolean;
  reroute_audio?: boolean;
  shutdown?: boolean;
  restart_when_active?: boolean;
  css?: string;
}

export interface ObsSceneSummary {
  sceneName: string;
  sceneIndex: number;
}

export interface ObsInputSummary {
  inputName: string;
  inputKind: string;
  inputUuid?: string;
}

export interface ObsSceneItemSummary {
  sceneItemId: number;
  sourceName: string;
  sceneItemEnabled: boolean;
}

export interface ObsVideoSettings extends ObsCanvasSize {
  outputWidth: number;
  outputHeight: number;
  fpsNumerator: number;
  fpsDenominator: number;
}

export interface ObsHelloInfo {
  obsStudioVersion: string;
  obsWebSocketVersion: string;
  rpcVersion: number;
}

export interface ObsClientEvents {
  onCustomEvent?: (eventData: Record<string, unknown>) => void;
  onCurrentSceneChanged?: (sceneName: string) => void;
  onSceneListChanged?: () => void;
  onDisconnected?: (reason: string) => void;
}

export type WebSocketFactory = (url: string) => WebSocket;

interface PendingRequest {
  resolve: (data: Record<string, unknown>) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const OBS_OP_HELLO = 0;
const OBS_OP_IDENTIFY = 1;
const OBS_OP_IDENTIFIED = 2;
const OBS_OP_EVENT = 5;
const OBS_OP_REQUEST = 6;
const OBS_OP_REQUEST_RESPONSE = 7;

export function buildObsWsUrl(host: string, port: number): string {
  const trimmed = host.trim() || '127.0.0.1';
  if (trimmed.startsWith('ws://') || trimmed.startsWith('wss://')) {
    return trimmed;
  }
  return `ws://${trimmed}:${port}`;
}

export class ObsClient {
  private ws: WebSocket | null = null;
  private connected = false;
  private helloInfo: ObsHelloInfo | null = null;
  private nextRequestSeq = 1;
  private readonly pending = new Map<string, PendingRequest>();
  private readonly events: ObsClientEvents;
  private readonly wsFactory: WebSocketFactory;

  constructor(events: ObsClientEvents = {}, wsFactory?: WebSocketFactory) {
    this.events = events;
    this.wsFactory = wsFactory ?? ((url) => new WebSocket(url));
  }

  get isConnected(): boolean {
    return this.connected;
  }

  get serverInfo(): ObsHelloInfo | null {
    return this.helloInfo;
  }

  connect(config: ObsConnectionConfig, timeoutMs = 8000): Promise<ObsHelloInfo> {
    this.disconnect();
    const url = buildObsWsUrl(config.host, config.port);

    return new Promise<ObsHelloInfo>((resolve, reject) => {
      let settled = false;
      const ws = this.wsFactory(url);
      this.ws = ws;

      const handshakeTimer = setTimeout(() => {
        if (!settled) {
          settled = true;
          this.disconnect();
          reject(new Error(`Timed out connecting to OBS WebSocket at ${url}`));
        }
      }, timeoutMs);

      const failHandshake = (err: Error) => {
        if (!settled) {
          settled = true;
          clearTimeout(handshakeTimer);
          this.cleanupSocket();
          reject(err);
        }
      };

      ws.onerror = () => {
        failHandshake(
          new Error(
            `Could not connect to OBS WebSocket at ${url}. Confirm OBS is running and WebSocket Server is enabled.`
          )
        );
      };

      ws.onclose = (ev) => {
        const wasConnected = this.connected;
        const reason = ev.reason || `Socket closed (code ${ev.code})`;
        if (!settled) {
          failHandshake(new Error(`OBS WebSocket closed during handshake: ${reason}`));
        } else {
          this.cleanupSocket();
          if (wasConnected) {
            this.events.onDisconnected?.(reason);
          }
        }
      };

      ws.onmessage = (ev) => {
        let msg: { op: number; d?: Record<string, unknown> };
        try {
          msg = JSON.parse(String(ev.data)) as { op: number; d?: Record<string, unknown> };
        } catch {
          return;
        }

        if (msg.op === OBS_OP_HELLO && msg.d) {
          const hello = msg.d;
          this.helloInfo = {
            obsStudioVersion: String(hello.obsStudioVersion ?? 'unknown'),
            obsWebSocketVersion: String(hello.obsWebSocketVersion ?? 'unknown'),
            rpcVersion: Number(hello.rpcVersion ?? 1),
          };

          const identifyPayload: Record<string, unknown> = {
            rpcVersion: 1,
          };

          const auth = hello.authentication as
            | { challenge?: string; salt?: string }
            | undefined;
          if (auth && auth.challenge && auth.salt) {
            identifyPayload.authentication = computeObsAuth(
              config.password ?? '',
              auth.salt,
              auth.challenge
            );
          }

          ws.send(JSON.stringify({ op: OBS_OP_IDENTIFY, d: identifyPayload }));
          return;
        }

        if (msg.op === OBS_OP_IDENTIFIED) {
          if (!settled) {
            settled = true;
            clearTimeout(handshakeTimer);
            this.connected = true;
            resolve(
              this.helloInfo ?? {
                obsStudioVersion: 'unknown',
                obsWebSocketVersion: 'unknown',
                rpcVersion: 1,
              }
            );
          }
          return;
        }

        if (msg.op === OBS_OP_REQUEST_RESPONSE && msg.d) {
          const reqId = String(msg.d.requestId ?? '');
          const pending = this.pending.get(reqId);
          if (!pending) return;
          this.pending.delete(reqId);
          clearTimeout(pending.timer);

          const status = msg.d.requestStatus as
            | { result?: boolean; code?: number; comment?: string }
            | undefined;
          if (status?.result) {
            pending.resolve((msg.d.responseData as Record<string, unknown>) ?? {});
          } else {
            const detail = status?.comment || `OBS error code ${status?.code ?? 'unknown'}`;
            pending.reject(new Error(detail));
          }
          return;
        }

        if (msg.op === OBS_OP_EVENT && msg.d) {
          const eventType = String(msg.d.eventType ?? '');
          const eventData = (msg.d.eventData as Record<string, unknown>) ?? {};
          if (eventType === 'CustomEvent') {
            this.events.onCustomEvent?.(eventData);
          } else if (eventType === 'CurrentProgramSceneChanged') {
            this.events.onCurrentSceneChanged?.(String(eventData.sceneName ?? ''));
          } else if (
            eventType === 'SceneCreated' ||
            eventType === 'SceneRemoved' ||
            eventType === 'SceneNameChanged'
          ) {
            this.events.onSceneListChanged?.();
          }
        }
      };
    });
  }

  disconnect(): void {
    const ws = this.ws;
    this.cleanupSocket();
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
      ws.close(1000, 'Client disconnected');
    }
  }

  request<T extends Record<string, unknown> = Record<string, unknown>>(
    requestType: string,
    requestData?: Record<string, unknown>,
    timeoutMs = 10_000
  ): Promise<T> {
    if (!this.ws || !this.connected) {
      return Promise.reject(new Error('Not connected to OBS WebSocket'));
    }

    const requestId = `vr-${this.nextRequestSeq++}`;
    const payload: Record<string, unknown> = {
      op: OBS_OP_REQUEST,
      d: {
        requestType,
        requestId,
        ...(requestData ? { requestData } : {}),
      },
    };

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        reject(new Error(`OBS request ${requestType} timed out`));
      }, timeoutMs);

      this.pending.set(requestId, {
        resolve: (data) => resolve(data as T),
        reject,
        timer,
      });

      this.ws!.send(JSON.stringify(payload));
    });
  }

  async getVideoSettings(): Promise<ObsVideoSettings> {
    const res = await this.request<Record<string, unknown>>('GetVideoSettings');
    return {
      baseWidth: Number(res.baseWidth ?? 1920),
      baseHeight: Number(res.baseHeight ?? 1080),
      outputWidth: Number(res.outputWidth ?? 1920),
      outputHeight: Number(res.outputHeight ?? 1080),
      fpsNumerator: Number(res.fpsNumerator ?? 60),
      fpsDenominator: Number(res.fpsDenominator ?? 1),
    };
  }

  async getSceneList(): Promise<{ currentProgramSceneName: string; scenes: ObsSceneSummary[] }> {
    const res = await this.request<Record<string, unknown>>('GetSceneList');
    const rawScenes = Array.isArray(res.scenes) ? res.scenes : [];
    const scenes: ObsSceneSummary[] = rawScenes.map((entry) => {
      const obj = entry as Record<string, unknown>;
      return {
        sceneName: String(obj.sceneName ?? ''),
        sceneIndex: Number(obj.sceneIndex ?? 0),
      };
    });
    return {
      currentProgramSceneName: String(res.currentProgramSceneName ?? ''),
      scenes,
    };
  }

  async createScene(sceneName: string): Promise<void> {
    await this.request('CreateScene', { sceneName });
  }

  async setCurrentProgramScene(sceneName: string): Promise<void> {
    await this.request('SetCurrentProgramScene', { sceneName });
  }

  async getInputList(inputKind?: string): Promise<ObsInputSummary[]> {
    const res = await this.request<Record<string, unknown>>(
      'GetInputList',
      inputKind ? { inputKind } : undefined
    );
    const rawInputs = Array.isArray(res.inputs) ? res.inputs : [];
    return rawInputs.map((entry) => {
      const obj = entry as Record<string, unknown>;
      return {
        inputName: String(obj.inputName ?? ''),
        inputKind: String(obj.inputKind ?? ''),
        inputUuid: obj.inputUuid ? String(obj.inputUuid) : undefined,
      };
    });
  }

  async getSceneItemList(sceneName: string): Promise<ObsSceneItemSummary[]> {
    const res = await this.request<Record<string, unknown>>('GetSceneItemList', { sceneName });
    const rawItems = Array.isArray(res.sceneItems) ? res.sceneItems : [];
    return rawItems.map((entry) => {
      const obj = entry as Record<string, unknown>;
      return {
        sceneItemId: Number(obj.sceneItemId ?? 0),
        sourceName: String(obj.sourceName ?? ''),
        sceneItemEnabled: Boolean(obj.sceneItemEnabled ?? true),
      };
    });
  }

  async createBrowserSource(
    sceneName: string,
    inputName: string,
    inputSettings: ObsBrowserSourceSettings
  ): Promise<{ inputUuid: string; sceneItemId: number }> {
    const res = await this.request<Record<string, unknown>>('CreateInput', {
      sceneName,
      inputName,
      inputKind: 'browser_source',
      inputSettings,
      sceneItemEnabled: true,
    });
    return {
      inputUuid: String(res.inputUuid ?? ''),
      sceneItemId: Number(res.sceneItemId ?? 0),
    };
  }

  async setInputSettings(
    inputName: string,
    inputSettings: ObsBrowserSourceSettings,
    overlay = true
  ): Promise<void> {
    await this.request('SetInputSettings', {
      inputName,
      inputSettings,
      overlay,
    });
  }

  async createSceneItem(sceneName: string, sourceName: string): Promise<number> {
    const res = await this.request<Record<string, unknown>>('CreateSceneItem', {
      sceneName,
      sourceName,
      sceneItemEnabled: true,
    });
    return Number(res.sceneItemId ?? 0);
  }

  async setSceneItemTransform(
    sceneName: string,
    sceneItemId: number,
    sceneItemTransform: ObsSceneItemTransform
  ): Promise<void> {
    await this.request('SetSceneItemTransform', {
      sceneName,
      sceneItemId,
      sceneItemTransform,
    });
  }

  async setSceneItemEnabled(
    sceneName: string,
    sceneItemId: number,
    sceneItemEnabled: boolean
  ): Promise<void> {
    await this.request('SetSceneItemEnabled', {
      sceneName,
      sceneItemId,
      sceneItemEnabled,
    });
  }

  async broadcastCustomEvent(eventData: Record<string, unknown>): Promise<void> {
    await this.request('BroadcastCustomEvent', { eventData });
  }

  private cleanupSocket(): void {
    this.connected = false;
    this.ws = null;
    for (const [reqId, item] of this.pending) {
      clearTimeout(item.timer);
      item.reject(new Error(`OBS WebSocket disconnected before ${reqId} completed`));
    }
    this.pending.clear();
  }
}
