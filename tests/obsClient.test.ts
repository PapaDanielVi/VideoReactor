import { describe, expect, it, vi } from 'vitest';
import { buildObsWsUrl, ObsClient } from '../src/shared/obsClient';
import { computeObsAuth } from '../src/shared/sha256';

class MockWebSocket {
  static OPEN = 1;
  static CONNECTING = 0;

  readyState = 1;
  sent: string[] = [];
  onmessage: ((ev: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((ev: { code: number; reason: string }) => void) | null = null;

  constructor(public readonly url: string) {}

  send(payload: string): void {
    this.sent.push(payload);
  }

  close(code = 1000, reason = ''): void {
    this.readyState = 3;
    this.onclose?.({ code, reason });
  }

  emitServer(obj: Record<string, unknown>): void {
    this.onmessage?.({ data: JSON.stringify(obj) });
  }
}

describe('ObsClient', () => {
  it('normalizes OBS WebSocket URLs', () => {
    expect(buildObsWsUrl('127.0.0.1', 4455)).toBe('ws://127.0.0.1:4455');
    expect(buildObsWsUrl('localhost', 4456)).toBe('ws://localhost:4456');
    expect(buildObsWsUrl('ws://192.168.1.5:4455', 4455)).toBe('ws://192.168.1.5:4455');
  });

  it('completes authenticated handshake, correlates RPC responses, and dispatches CustomEvent', async () => {
    const customEvents: Array<Record<string, unknown>> = [];
    let mockWs!: MockWebSocket;

    const client = new ObsClient(
      { onCustomEvent: (data) => customEvents.push(data) },
      (url) => {
        mockWs = new MockWebSocket(url);
        return mockWs as unknown as WebSocket;
      }
    );

    const connectPromise = client.connect({
      host: '127.0.0.1',
      port: 4455,
      password: 'secret',
    });

    const salt = 'salt-value';
    const challenge = 'challenge-value';
    mockWs.emitServer({
      op: 0,
      d: {
        obsStudioVersion: '31.0.0',
        obsWebSocketVersion: '5.5.6',
        rpcVersion: 1,
        authentication: { salt, challenge },
      },
    });

    expect(mockWs.sent.length).toBe(1);
    const identifyMsg = JSON.parse(mockWs.sent[0]) as {
      op: number;
      d: { rpcVersion: number; authentication: string };
    };
    expect(identifyMsg.op).toBe(1);
    expect(identifyMsg.d.rpcVersion).toBe(1);
    expect(identifyMsg.d.authentication).toBe(computeObsAuth('secret', salt, challenge));

    mockWs.emitServer({ op: 2, d: { negotiatedRpcVersion: 1 } });
    const info = await connectPromise;
    expect(info.obsStudioVersion).toBe('31.0.0');
    expect(client.isConnected).toBe(true);

    // Send a typed request and simulate response
    const videoPromise = client.getVideoSettings();
    const reqMsg = JSON.parse(mockWs.sent[1]) as {
      op: number;
      d: { requestType: string; requestId: string };
    };
    expect(reqMsg.op).toBe(6);
    expect(reqMsg.d.requestType).toBe('GetVideoSettings');

    mockWs.emitServer({
      op: 7,
      d: {
        requestType: 'GetVideoSettings',
        requestId: reqMsg.d.requestId,
        requestStatus: { result: true, code: 100 },
        responseData: {
          baseWidth: 2560,
          baseHeight: 1440,
          outputWidth: 1920,
          outputHeight: 1080,
          fpsNumerator: 60,
          fpsDenominator: 1,
        },
      },
    });

    const settings = await videoPromise;
    expect(settings.baseWidth).toBe(2560);
    expect(settings.baseHeight).toBe(1440);

    // Simulate failed RPC response
    const badPromise = client.createScene('Duplicate');
    const badReq = JSON.parse(mockWs.sent[2]) as { d: { requestId: string } };
    mockWs.emitServer({
      op: 7,
      d: {
        requestType: 'CreateScene',
        requestId: badReq.d.requestId,
        requestStatus: { result: false, code: 601, comment: 'Scene already exists' },
      },
    });
    await expect(badPromise).rejects.toThrow('Scene already exists');

    // Simulate CustomEvent from receiver
    mockWs.emitServer({
      op: 5,
      d: {
        eventType: 'CustomEvent',
        eventIntent: 1,
        eventData: { ns: 'videoreactor', channelId: 'vr-1', type: 'ready' },
      },
    });
    expect(customEvents).toEqual([{ ns: 'videoreactor', channelId: 'vr-1', type: 'ready' }]);

    const onDisconnected = vi.fn();
    client.disconnect();
    expect(client.isConnected).toBe(false);
    expect(onDisconnected).not.toHaveBeenCalled();
  });
});
