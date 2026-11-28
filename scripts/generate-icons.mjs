import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { deflateSync } from 'node:zlib';

const SIZES = [16, 32, 48, 128];
const OUT_DIR = resolve(process.cwd(), 'public/icons');

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  const compressed = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function inTriangle(px, py, ax, ay, bx, by, cx, cy) {
  const v0x = cx - ax;
  const v0y = cy - ay;
  const v1x = bx - ax;
  const v1y = by - ay;
  const v2x = px - ax;
  const v2y = py - ay;
  const dot00 = v0x * v0x + v0y * v0y;
  const dot01 = v0x * v1x + v0y * v1y;
  const dot02 = v0x * v2x + v0y * v2y;
  const dot11 = v1x * v1x + v1y * v1y;
  const dot12 = v1x * v2x + v1y * v2y;
  const denom = dot00 * dot11 - dot01 * dot01;
  if (denom === 0) return false;
  const u = (dot11 * dot02 - dot01 * dot12) / denom;
  const v = (dot00 * dot12 - dot01 * dot02) / denom;
  return u >= 0 && v >= 0 && u + v <= 1;
}

function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const radius = size * 0.22;
  const cx = size / 2;
  const cy = size / 2;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      const dx = Math.max(Math.abs(px - cx) - (size / 2 - radius), 0);
      const dy = Math.max(Math.abs(py - cy) - (size / 2 - radius), 0);
      const cornerDist = Math.hypot(dx, dy);

      const idx = (y * size + x) * 4;
      if (cornerDist > radius) {
        rgba[idx] = 0;
        rgba[idx + 1] = 0;
        rgba[idx + 2] = 0;
        rgba[idx + 3] = 0;
        continue;
      }

      // Smooth rounded-corner alpha edge
      const edgeAlpha = Math.max(0, Math.min(1, radius - cornerDist + 0.5));

      // Dark studio gradient background (#11131a -> #1e1628)
      const t = (px + py) / (2 * size);
      let r = Math.round(17 + t * 18);
      let g = Math.round(19 + t * 8);
      let b = Math.round(28 + t * 24);

      // Broadcast ring around center
      const dist = Math.hypot(px - cx, py - cy);
      const ringR = size * 0.36;
      const ringW = Math.max(1.2, size * 0.055);
      if (Math.abs(dist - ringR) <= ringW / 2) {
        r = 255;
        g = 62;
        b = 85;
      }

      // Live dot in top-right corner
      const dotDist = Math.hypot(px - size * 0.77, py - size * 0.23);
      if (dotDist <= size * 0.075) {
        r = 255;
        g = 62;
        b = 85;
      }

      // Clean white play triangle in center
      if (
        inTriangle(
          px,
          py,
          size * 0.41,
          size * 0.34,
          size * 0.41,
          size * 0.66,
          size * 0.67,
          size * 0.5
        )
      ) {
        r = 248;
        g = 250;
        b = 252;
      }

      rgba[idx] = r;
      rgba[idx + 1] = g;
      rgba[idx + 2] = b;
      rgba[idx + 3] = Math.round(edgeAlpha * 255);
    }
  }

  return encodePng(size, size, rgba);
}

mkdirSync(OUT_DIR, { recursive: true });
for (const size of SIZES) {
  const buf = renderIcon(size);
  writeFileSync(resolve(OUT_DIR, `icon${size}.png`), buf);
}
console.log(`Generated ${SIZES.length} PNG icons in ${OUT_DIR}`);
