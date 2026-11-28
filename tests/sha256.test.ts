import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { computeObsAuth, sha256Base64, sha256Bytes } from '../src/shared/sha256';

function nodeSha256Base64(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('base64');
}

describe('sha256', () => {
  it('matches Node crypto sha256 across empty, ASCII, multi-block, and UTF-8 strings', () => {
    const samples = [
      '',
      'abc',
      'hello world',
      'a'.repeat(55),
      'a'.repeat(56),
      'a'.repeat(64),
      'a'.repeat(130),
      'VideoReactor 🎥 UTF-8 test — café 日本語',
    ];

    for (const sample of samples) {
      expect(sha256Base64(sample)).toBe(nodeSha256Base64(sample));
      const raw = sha256Bytes(sample);
      expect(raw.length).toBe(32);
    }
  });

  it('matches the OBS WebSocket v5 authentication spec formula', () => {
    const password = 'supersecretpassword';
    const salt = 'lM1GncleQOaCu9lT1yeUZhFYnqhsLLP1G5lAGo3ixaI=';
    const challenge = '+IxH4CnCiqpX1rM9scsNynZzbOe4KhDeYcTNS3PDaeY=';

    const expectedSecret = nodeSha256Base64(password + salt);
    const expectedAuth = nodeSha256Base64(expectedSecret + challenge);

    expect(computeObsAuth(password, salt, challenge)).toBe(expectedAuth);
  });
});
