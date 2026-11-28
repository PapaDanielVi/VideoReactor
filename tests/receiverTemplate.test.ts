import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import {
  buildReceiverDataUrl,
  buildReceiverHashConfig,
  buildReceiverHtml,
} from '../src/shared/receiverTemplate';

describe('receiverTemplate', () => {
  it('builds a compact self-contained data URL that decodes cleanly', () => {
    const cfg = {
      wsUrl: 'ws://127.0.0.1:4455',
      password: 'my-secret</script><img src=x>',
      channelId: 'vr-abc123',
      showIdleFrame: true,
    };

    const html = buildReceiverHtml(cfg);
    const dataUrl = buildReceiverDataUrl(cfg);

    expect(html.length).toBeLessThan(14_000);
    expect(dataUrl.startsWith('data:text/html;charset=utf-8;base64,')).toBe(true);

    const decoded = Buffer.from(
      dataUrl.slice('data:text/html;charset=utf-8;base64,'.length),
      'base64'
    ).toString('utf8');
    expect(decoded).toBe(html);

    // Ensure unsafe </script> sequences are escaped so inline JS cannot break out.
    expect(html).not.toContain('my-secret</script>');
    expect(html).toContain('\\u003c/script\\u003e');

    // Verify async createImageBitmap freeze-frame buffer, display:none hidden canvas, and pacing.
    expect(html).toContain('createImageBitmap');
    expect(html).toContain('#freeze.hidden{display:none}');
    expect(html).toContain('jitterBufferTarget');
    expect(html).toContain('applyAdGate');
    expect(html).toContain('BroadcastCustomEvent');
  });

  it('produces prime-derived SHA-256 hashes inside the receiver matching Node crypto', () => {
    const html = buildReceiverHtml({
      wsUrl: 'ws://127.0.0.1:4455',
      password: '',
      channelId: 'vr-test',
    });

    // Extract the prime-derived SHA-256 functions from the receiver script and run in a sandbox.
    const startIdx = html.indexOf('var HINIT=[],KROUND=[];');
    const endIdx = html.indexOf('var videoEl=document.getElementById("v");');
    expect(startIdx).toBeGreaterThan(0);
    expect(endIdx).toBeGreaterThan(startIdx);

    const snippet = `${html.slice(startIdx, endIdx)}\nsha256B64(input);`;
    const samples = ['', 'abc', 'supersecretpasswordlM1GncleQOaCu9lT1yeUZhFYnqhsLLP1G5lAGo3ixaI='];

    for (const input of samples) {
      const actual = vm.runInNewContext(snippet, { input, TextEncoder, Uint8Array, Uint32Array, DataView, Math });
      const expected = createHash('sha256').update(input, 'utf8').digest('base64');
      expect(actual).toBe(expected);
    }
  });

  it('encodes hash config cleanly for custom URL delivery', () => {
    const hash = buildReceiverHashConfig({
      wsUrl: 'ws://127.0.0.1:4455',
      password: 'p@ss&word',
      channelId: 'vr-123',
      showIdleFrame: false,
    });
    expect(hash.startsWith('#cfg=')).toBe(true);
    const parsed = JSON.parse(decodeURIComponent(hash.slice('#cfg='.length))) as Record<
      string,
      unknown
    >;
    expect(parsed).toEqual({
      wsUrl: 'ws://127.0.0.1:4455',
      password: 'p@ss&word',
      channelId: 'vr-123',
      showIdleFrame: false,
      adFreezeEnabled: true,
    });
  });
});
