// Generates the seamless chat-background pattern tiles as white-on-transparent
// RGBA PNGs (@1x/@2x/@3x), to match the existing dot-grid.png. Patterns are drawn
// subtle (low alpha) so they read like a texture, not a foreground. Run with:
//   node scripts/gen-textures.js
// Uses only Node built-ins (zlib for the IDAT deflate).
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const OUT = path.join(__dirname, '..', 'assets', 'textures');
const CELL = 24; // logical tile size (points); tiles seamlessly at this period
const ALPHA = 46; // subtle white, like the dot-grid

// --- minimal PNG (RGBA, 8-bit) encoder ---
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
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
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace
  // Raw scanlines with filter byte 0.
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, y * stride + stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// --- pattern field functions: return alpha (0..255) for a device pixel ---
const PATTERNS = {
  // Thin lines on the top/bottom + left/right edges → a repeating square grid.
  grid: (x, y, size, t) => (x % size < t || y % size < t ? ALPHA : 0),
  // Diagonal stripes (slope 1), wrapping corner-to-corner.
  diagonal: (x, y, size, t) => ((x + y) % size < t ? ALPHA : 0),
  // A single sine wave per tile, centred so the band never touches the edges.
  waves: (x, y, size, t) => {
    const amp = size * 0.28;
    const yc = size / 2 + amp * Math.sin((2 * Math.PI * x) / size);
    return Math.abs(y - yc) < t ? ALPHA : 0;
  },
  // A small plus sign centred in each tile.
  cross: (x, y, size, t) => {
    const c = size / 2;
    const arm = size * 0.22;
    const onV = Math.abs(x - c) < t && Math.abs(y - c) < arm;
    const onH = Math.abs(y - c) < t && Math.abs(x - c) < arm;
    return onV || onH ? ALPHA : 0;
  },
  // Comic-book halftone: a dense grid of small filled dots (3×3 per tile).
  halftone: (x, y, size) => {
    const cell = size / 3;
    const cx = (Math.floor(x / cell) + 0.5) * cell;
    const cy = (Math.floor(y / cell) + 0.5) * cell;
    const r = cell * 0.24;
    const dx = x - cx;
    const dy = y - cy;
    return dx * dx + dy * dy <= r * r ? ALPHA : 0;
  },
};

function render(fn, scale) {
  const size = CELL * scale;
  const t = Math.max(1, Math.round(1.1 * scale)); // line thickness in px
  const rgba = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const a = fn(x, y, size, t);
      const i = (y * size + x) * 4;
      rgba[i] = 255;
      rgba[i + 1] = 255;
      rgba[i + 2] = 255;
      rgba[i + 3] = a;
    }
  }
  return encodePng(size, size, rgba);
}

fs.mkdirSync(OUT, { recursive: true });
for (const [id, fn] of Object.entries(PATTERNS)) {
  for (const [scale, suffix] of [
    [1, ''],
    [2, '@2x'],
    [3, '@3x'],
  ]) {
    const file = path.join(OUT, `${id}${suffix}.png`);
    fs.writeFileSync(file, render(fn, scale));
    console.log('wrote', path.relative(path.join(__dirname, '..'), file));
  }
}

// A vertical alpha gradient of the app background colour (bg0), opaque at the TOP
// fading to transparent at the bottom. Used for the photo-background edge fades:
// stretched over the fade region it interpolates smoothly (no banding), and flipped
// vertically for the bottom edge. The power curve biases it darker (holds opacity
// longer). Tall + smooth so any stretch stays clean.
const BG0 = [18, 20, 24]; // palette.bg0 #121418
const FADE_POW = 0.6;
function renderFade() {
  const W = 8;
  const H = 256;
  const rgba = Buffer.alloc(W * H * 4);
  for (let y = 0; y < H; y++) {
    const tt = y / (H - 1); // 0 at top → 1 at bottom
    const alpha = Math.round(255 * Math.pow(1 - tt, FADE_POW));
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      rgba[i] = BG0[0];
      rgba[i + 1] = BG0[1];
      rgba[i + 2] = BG0[2];
      rgba[i + 3] = alpha;
    }
  }
  return encodePng(W, H, rgba);
}
{
  const file = path.join(OUT, 'fade.png');
  fs.writeFileSync(file, renderFade());
  console.log('wrote', path.relative(path.join(__dirname, '..'), file));
}
