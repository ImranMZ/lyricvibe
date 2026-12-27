// Pure-Node icon generator: renders the Kinetic Lyrics mark (amber->vermilion rounded tile with three
// lyric bars) at 16/32/48/128 px and writes PNGs to src/assets/icons. No image libraries needed.
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'src', 'assets', 'icons');
mkdirSync(outDir, { recursive: true });

// ------------------------------------------------------------------ PNG encoding
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodePng(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0; // filter: None
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ------------------------------------------------------------------ Signed distance helpers
function sdRoundedBox(px, py, cx, cy, hx, hy, r) {
  const qx = Math.abs(px - cx) - (hx - r);
  const qy = Math.abs(py - cy) - (hy - r);
  const ax = Math.max(qx, 0);
  const ay = Math.max(qy, 0);
  return Math.hypot(ax, ay) + Math.min(Math.max(qx, qy), 0) - r;
}

/** Capsule = thick line segment from (x0, y) to (x1, y) with radius r. */
function sdCapsule(px, py, x0, x1, y, r) {
  const cx = Math.min(Math.max(px, x0), x1);
  return Math.hypot(px - cx, py - y) - r;
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function mix(a, b, t) {
  return a + (b - a) * t;
}

// ------------------------------------------------------------------ Scene
const TOP = [255, 205, 70];
const BOTTOM = [255, 82, 48];
const INK = [27, 18, 6];
const HIGHLIGHT = [255, 255, 255];

/** Returns straight RGBA (0..255, alpha 0..1) at normalized coords u,v in [0,1]^2. */
function sample(u, v) {
  const aa = 0.012; // anti-alias width in normalized units

  // Subtle drop shadow / halo under the tile for large sizes.
  const tileDist = sdRoundedBox(u, v, 0.5, 0.5, 0.455, 0.455, 0.215);
  const tileAlpha = clamp01(0.5 - tileDist / (2 * aa));

  if (tileAlpha <= 0) return [0, 0, 0, 0];

  // Gradient fill (diagonal from top-left amber to bottom-right vermilion).
  const t = clamp01((u * 0.55 + v * 0.85 - 0.18) / 1.0);
  let r = mix(TOP[0], BOTTOM[0], t);
  let g = mix(TOP[1], BOTTOM[1], t);
  let b = mix(TOP[2], BOTTOM[2], t);

  // Soft top gloss.
  const gloss = clamp01((0.42 - v) * 2.2) * 0.16 * (1 - clamp01(Math.abs(u - 0.5) * 1.3));
  r = mix(r, HIGHLIGHT[0], gloss);
  g = mix(g, HIGHLIGHT[1], gloss);
  b = mix(b, HIGHLIGHT[2], gloss);

  // Three lyric bars (rounded capsules) in dark ink; the middle one is the "current" long line.
  const barR = 0.046;
  const bars = [
    { y: 0.33, x0: 0.3, x1: 0.56 },
    { y: 0.5, x0: 0.26, x1: 0.74 },
    { y: 0.67, x0: 0.26, x1: 0.6 },
  ];
  let inkAlpha = 0;
  for (const bar of bars) {
    const d = sdCapsule(u, v, bar.x0, bar.x1, bar.y, barR);
    inkAlpha = Math.max(inkAlpha, clamp01(0.5 - d / (2 * aa)));
  }
  // Small bright dot at the end of the third bar (karaoke cursor).
  const dot = Math.hypot(u - 0.7, v - 0.67) - 0.058;
  const dotAlpha = clamp01(0.5 - dot / (2 * aa));

  if (dotAlpha > 0) {
    r = mix(r, 255, dotAlpha);
    g = mix(g, 250, dotAlpha);
    b = mix(b, 235, dotAlpha);
  }
  if (inkAlpha > 0) {
    r = mix(r, INK[0], inkAlpha);
    g = mix(g, INK[1], inkAlpha);
    b = mix(b, INK[2], inkAlpha);
  }

  return [r, g, b, tileAlpha];
}

function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const sup = size <= 32 ? 4 : 3; // supersampling grid per axis
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < sup; sy++) {
        for (let sx = 0; sx < sup; sx++) {
          const u = (x + (sx + 0.5) / sup) / size;
          const v = (y + (sy + 0.5) / sup) / size;
          const c = sample(u, v);
          // premultiply for correct edge blending
          r += c[0] * c[3];
          g += c[1] * c[3];
          b += c[2] * c[3];
          a += c[3];
        }
      }
      const n = sup * sup;
      const alpha = a / n;
      const idx = (y * size + x) * 4;
      if (alpha > 0.0001) {
        rgba[idx] = Math.round(r / a);
        rgba[idx + 1] = Math.round(g / a);
        rgba[idx + 2] = Math.round(b / a);
        rgba[idx + 3] = Math.round(clamp01(alpha) * 255);
      }
    }
  }
  return encodePng(size, size, rgba);
}

for (const size of [16, 32, 48, 128]) {
  const png = renderIcon(size);
  const file = path.join(outDir, `icon${size}.png`);
  writeFileSync(file, png);
  console.log(`[icons] wrote ${path.relative(root, file)} (${png.length} bytes)`);
}
