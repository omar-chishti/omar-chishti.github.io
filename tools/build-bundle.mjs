// Converts one MRtrix .tck streamline file into the viewer's fibre format.
// Usage: node tools/build-bundle.mjs <in.tck> <out.fib> [--max-lines 2500] [--step 1.5] [--seed 1]
// Format and reasoning: docs/reference/FIBRE_FORMAT.md

import { readFileSync, writeFileSync } from 'node:fs';

export const GRID = 64; // units per millimetre
export const ORIGIN = [-180, -220, -80]; // tck space, mm; keeps every coordinate positive

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? fallback : Number(args[i + 1]);
};
const [input, output] = args;
const maxLines = opt('max-lines', 2500);
const step = opt('step', 1.5);
const seed = opt('seed', 1);
const shiftAt = args.indexOf('--shift');
const shift = shiftAt === -1 ? [0, 0, 0] : args[shiftAt + 1].split(',').map(Number);
if (!input || !output) {
  console.error('usage: build-bundle.mjs <in.tck> <out.fib> [--max-lines n] [--step mm] [--seed n]');
  process.exit(2);
}

function readTck(path) {
  const buf = readFileSync(path);
  const head = buf.subarray(0, Math.min(buf.length, 8192)).toString('latin1');
  const m = head.match(/\nfile:\s*\.\s*(\d+)/);
  if (!head.startsWith('mrtrix tracks') || !m) throw new Error(`${path}: not an MRtrix track file`);
  if (!/datatype:\s*Float32LE/.test(head)) throw new Error(`${path}: only Float32LE is handled`);
  const offset = Number(m[1]);
  const n = Math.floor((buf.length - offset) / 12);
  const data = new Float32Array(n * 3);
  const view = new DataView(buf.buffer, buf.byteOffset + offset, n * 12);
  for (let i = 0; i < n * 3; i++) data[i] = view.getFloat32(i * 4, true);
  const lines = [];
  let start = 0;
  for (let i = 0; i < n; i++) {
    const x = data[i * 3];
    if (Number.isNaN(x) || !Number.isFinite(x)) {
      if (i - start >= 2) lines.push(data.subarray(start * 3, i * 3));
      start = i + 1;
      if (!Number.isNaN(x)) break;
    }
  }
  return lines;
}

function mulberry32(a) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function resample(line, spacing) {
  const n = line.length / 3;
  let length = 0;
  const cum = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    length += Math.hypot(line[i * 3] - line[i * 3 - 3], line[i * 3 + 1] - line[i * 3 - 2], line[i * 3 + 2] - line[i * 3 - 1]);
    cum[i] = length;
  }
  const count = Math.max(2, Math.round(length / spacing) + 1);
  const out = new Float64Array(count * 3);
  let j = 0;
  for (let k = 0; k < count; k++) {
    const d = (length * k) / (count - 1);
    while (j < n - 2 && cum[j + 1] < d) j++;
    const span = cum[j + 1] - cum[j];
    const t = span > 0 ? (d - cum[j]) / span : 0;
    for (let c = 0; c < 3; c++) out[k * 3 + c] = line[j * 3 + c] + (line[j * 3 + 3 + c] - line[j * 3 + c]) * t + shift[c];
  }
  return { points: out, length };
}

const all = readTck(input);
const rand = mulberry32(seed);
const order = all.map((_, i) => i);
for (let i = order.length - 1; i > 0; i--) {
  const j = Math.floor(rand() * (i + 1));
  [order[i], order[j]] = [order[j], order[i]];
}
const kept = order.slice(0, maxLines).map((i) => resample(all[i], step));

const counts = new Uint16Array(kept.length);
let total = 0;
kept.forEach((l, i) => {
  const n = l.points.length / 3;
  if (n > 65535) throw new Error('a streamline has more than 65535 points');
  counts[i] = n;
  total += n;
});

// Per line: the first point as three uint16, then int8 steps from the previous decoded point.
const body = Buffer.alloc(kept.length * 6 + (total - kept.length) * 3);
let at = 0;
const lo = [Infinity, Infinity, Infinity];
const hi = [-Infinity, -Infinity, -Infinity];
let meanLength = 0;
for (const { points, length } of kept) {
  meanLength += length / kept.length;
  const prev = [0, 0, 0];
  for (let k = 0; k < points.length / 3; k++) {
    for (let c = 0; c < 3; c++) {
      const q = Math.round((points[k * 3 + c] - ORIGIN[c]) * GRID);
      if (k === 0) {
        if (q < 0 || q > 65535) throw new Error(`coordinate outside the grid: ${points[k * 3 + c]}`);
        body.writeUInt16LE(q, at);
        at += 2;
        prev[c] = q;
      } else {
        const d = q - prev[c];
        if (d < -127 || d > 127) throw new Error(`step of ${d} units does not fit; lower --step`);
        body.writeInt8(d, at);
        at += 1;
        prev[c] = q;
      }
      const mm = prev[c] / GRID + ORIGIN[c];
      if (mm < lo[c]) lo[c] = mm;
      if (mm > hi[c]) hi[c] = mm;
    }
  }
}

const header = Buffer.alloc(36);
header.write('FIB1', 0, 'latin1');
header.writeUInt32LE(kept.length, 4);
header.writeUInt32LE(total, 8);
header.writeFloatLE(GRID, 12);
ORIGIN.forEach((v, c) => header.writeFloatLE(v, 16 + c * 4));
header.writeUInt32LE(all.length, 28);
header.writeFloatLE(step, 32);
const countBytes = Buffer.from(counts.buffer, counts.byteOffset, counts.byteLength);
const pad = Buffer.alloc(countBytes.length % 4 === 0 ? 0 : 2);
writeFileSync(output, Buffer.concat([header, countBytes, pad, body]));

const round = (v) => Math.round(v * 100) / 100;
console.log(
  JSON.stringify({
    file: output.split('/').pop(),
    lines: kept.length,
    sourceLines: all.length,
    points: total,
    bytes: 36 + countBytes.length + pad.length + body.length,
    meanLengthMm: round(meanLength),
    min: lo.map(round),
    max: hi.map(round),
  }),
);
