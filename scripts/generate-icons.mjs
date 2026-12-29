import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const __dirname = dirname(fileURLToPath(import.meta.url));
const iconsDir = join(__dirname, '..', 'icons');

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter type None
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }

  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function roundedRectSdf(x, y, cx, cy, halfW, halfH, radius) {
  const qx = Math.abs(x - cx) - (halfW - radius);
  const qy = Math.abs(y - cy) - (halfH - radius);
  const ox = Math.max(qx, 0);
  const oy = Math.max(qy, 0);
  return Math.hypot(ox, oy) + Math.min(Math.max(qx, qy), 0) - radius;
}

function segmentDist(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const lenSq = vx * vx + vy * vy;
  const t = lenSq === 0 ? 0 : clamp01((wx * vx + wy * vy) / lenSq);
  return Math.hypot(px - (ax + vx * t), py - (ay + vy * t));
}

function blendPixel(buf, idx, r, g, b, alpha) {
  const a = clamp01(alpha);
  if (a <= 0) return;
  const dstA = buf[idx + 3] / 255;
  const outA = a + dstA * (1 - a);
  if (outA <= 0) return;
  buf[idx] = Math.round((r * a + buf[idx] * dstA * (1 - a)) / outA);
  buf[idx + 1] = Math.round((g * a + buf[idx + 1] * dstA * (1 - a)) / outA);
  buf[idx + 2] = Math.round((b * a + buf[idx + 2] * dstA * (1 - a)) / outA);
  buf[idx + 3] = Math.round(outA * 255);
}

function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const aa = 1 / size;

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const u = (px + 0.5) / size;
      const v = (py + 0.5) / size;
      const idx = (py * size + px) * 4;

      // Obsidian rounded square background (#0B0D14 -> #1B1633)
      const bgSdf = roundedRectSdf(u, v, 0.5, 0.5, 0.46, 0.46, 0.22);
      const bgAlpha = clamp01(0.5 - bgSdf / aa);

      if (bgAlpha > 0) {
        const grad = clamp01(u * 0.5 + v * 0.8);
        const r = lerp(11, 29, grad);
        const g = lerp(13, 21, grad);
        const b = lerp(22, 54, grad);
        blendPixel(rgba, idx, r, g, b, bgAlpha);

        // Soft top-left violet aurora glow
        const glowDist = Math.hypot(u - 0.3, v - 0.25);
        const glow = Math.max(0, 1 - glowDist / 0.7);
        blendPixel(rgba, idx, 139, 92, 246, glow * glow * 0.34 * bgAlpha);

        // Soft bottom-right cyan-indigo rim glow
        const glow2Dist = Math.hypot(u - 0.78, v - 0.82);
        const glow2 = Math.max(0, 1 - glow2Dist / 0.6);
        blendPixel(rgba, idx, 99, 102, 241, glow2 * glow2 * 0.24 * bgAlpha);

        // Crisp inner hairline border
        const borderDist = Math.abs(bgSdf + 0.018);
        const borderAlpha = clamp01(0.5 - (borderDist - 0.012) / aa) * 0.48 * bgAlpha;
        blendPixel(rgba, idx, 196, 181, 253, borderAlpha);
      }

      const stroke = size <= 16 ? 0.068 : 0.052;
      const edge = Math.max(aa, 0.012);

      // Top arrow (left -> right): bright violet -> lavender
      const dTopShaft = segmentDist(u, v, 0.23, 0.37, 0.73, 0.37);
      const dTopHead1 = segmentDist(u, v, 0.58, 0.22, 0.75, 0.37);
      const dTopHead2 = segmentDist(u, v, 0.58, 0.52, 0.75, 0.37);
      const dTop = Math.min(dTopShaft, dTopHead1, dTopHead2);

      // Subtle glow behind top arrow
      const topGlow = Math.max(0, 1 - dTop / 0.17) * 0.18 * bgAlpha;
      if (topGlow > 0) blendPixel(rgba, idx, 167, 139, 250, topGlow);

      const topAlpha = clamp01(0.5 - (dTop - stroke) / edge) * bgAlpha;
      if (topAlpha > 0) {
        const tg = clamp01((u - 0.2) / 0.6);
        blendPixel(
          rgba,
          idx,
          lerp(139, 224, tg),
          lerp(92, 210, tg),
          lerp(246, 255, tg),
          topAlpha
        );
      }

      // Bottom arrow (right -> left): indigo -> electric violet
      const dBotShaft = segmentDist(u, v, 0.27, 0.65, 0.77, 0.65);
      const dBotHead1 = segmentDist(u, v, 0.42, 0.5, 0.25, 0.65);
      const dBotHead2 = segmentDist(u, v, 0.42, 0.8, 0.25, 0.65);
      const dBot = Math.min(dBotShaft, dBotHead1, dBotHead2);

      const botGlow = Math.max(0, 1 - dBot / 0.17) * 0.16 * bgAlpha;
      if (botGlow > 0) blendPixel(rgba, idx, 99, 102, 241, botGlow);

      const botAlpha = clamp01(0.5 - (dBot - stroke) / edge) * bgAlpha;
      if (botAlpha > 0) {
        const bg = clamp01((0.8 - u) / 0.6);
        blendPixel(
          rgba,
          idx,
          lerp(96, 167, bg),
          lerp(165, 139, bg),
          lerp(250, 250, bg),
          botAlpha
        );
      }
    }
  }

  return encodePng(size, size, rgba);
}

mkdirSync(iconsDir, { recursive: true });
for (const size of [16, 32, 48, 128]) {
  const png = renderIcon(size);
  writeFileSync(join(iconsDir, `icon${size}.png`), png);
  console.log(`Generated icons/icon${size}.png (${png.length} bytes)`);
}
