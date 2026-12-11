// Pure Node.js PNG generator (zero native deps) for Chrome MV3 extension icons (16/48/128px)
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = resolve(__dirname, '..', 'chrome-extension', 'icons');
mkdirSync(OUT_DIR, { recursive: true });

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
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

  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0; // filter None
    rgba.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }
  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function renderSailIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const s = 128;

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const x = ((px + 0.5) / size) * s;
      const y = ((py + 0.5) / size) * s;

      // Rounded rect background [12..116], rx=26
      const bx = Math.max(0, Math.abs(x - 64) - 26);
      const by = Math.max(0, Math.abs(y - 64) - 26);
      const distBg = Math.hypot(bx, by) - 26;
      if (distBg > 0.7) continue;

      let r = 22 + (y / s) * 8;
      let g = 27 + (y / s) * 8;
      let b = 45 + (y / s) * 10;
      let a = distBg < -0.5 ? 255 : Math.round((0.7 - distBg) / 1.2 * 255);

      // Subtle border
      if (distBg > -2.8) {
        r = 100;
        g = 116;
        b = 139;
      }

      // Main right sail: x in [58..88], y in [29..83], curved hypotenuse
      if (x >= 58 && y >= 29 && y <= 83) {
        const t = (y - 29) / 54;
        const maxX = 58 + 30 * Math.pow(t, 0.72);
        if (x <= maxX) {
          r = Math.round(248 - t * 90);
          g = Math.round(250 - t * 50);
          b = Math.round(252 - t * 4);
        }
      }

      // Front left sail: x in [33..53], y in [41..83]
      if (x <= 53 && y >= 41 && y <= 83) {
        const t = (y - 41) / 42;
        const minX = 53 - 20 * Math.pow(t, 0.78);
        if (x >= minX) {
          r = Math.round(56 + t * 43);
          g = Math.round(189 - t * 87);
          b = Math.round(248 - t * 7);
        }
      }

      // Hull: y in [88..100]
      if (y >= 88 && y <= 100) {
        const t = (y - 88) / 12;
        const left = 27 + t * 18;
        const right = 101 - t * 18;
        if (x >= left && x <= right) {
          const u = (x - 27) / 74;
          r = Math.round(56 + u * 189);
          g = Math.round(189 - u * 31);
          b = Math.round(248 - u * 237);
        }
      }

      // Compass star at (90, 36)
      const dx = Math.abs(x - 90);
      const dy = Math.abs(y - 36);
      if (Math.pow(dx / 8.5, 0.55) + Math.pow(dy / 8.5, 0.55) <= 1.0) {
        r = 251;
        g = 191;
        b = 36;
      }

      const idx = (py * size + px) * 4;
      rgba[idx] = r;
      rgba[idx + 1] = g;
      rgba[idx + 2] = b;
      rgba[idx + 3] = Math.max(0, Math.min(255, a));
    }
  }
  return encodePng(size, size, rgba);
}

for (const sz of [16, 48, 128]) {
  writeFileSync(join(OUT_DIR, `icon${sz}.png`), renderSailIcon(sz));
}
console.log('Generated Chrome extension PNG icons (16/48/128) in', OUT_DIR);
