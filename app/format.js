// Decoders for models/*.fib and models/brain.mesh (docs/reference/FIBRE_FORMAT.md).
// Output is in scene space: millimetres, x to the right, y up, z to the back, centred on the brain.

const CENTRE = [-77, -90, 68];

/** @param {number} x @param {number} y @param {number} z @param {Float32Array} out @param {number} at */
function toScene(x, y, z, out, at) {
  out[at] = x - CENTRE[0];
  out[at + 1] = z - CENTRE[2];
  out[at + 2] = -(y - CENTRE[1]);
}

/** @param {ArrayBuffer} buffer */
export function decodeFibres(buffer) {
  const view = new DataView(buffer);
  if (view.getUint32(0, true) !== 0x31424946) throw new Error('not a fibre file');
  const lineCount = view.getUint32(4, true);
  const pointCount = view.getUint32(8, true);
  const grid = view.getFloat32(12, true);
  const origin = [view.getFloat32(16, true), view.getFloat32(20, true), view.getFloat32(24, true)];
  const counts = new Uint16Array(buffer, 36, lineCount);
  let at = 36 + lineCount * 2 + (lineCount % 2 ? 2 : 0);
  const positions = new Float32Array(pointCount * 3);
  let p = 0;
  for (let l = 0; l < lineCount; l++) {
    let x = view.getUint16(at, true);
    let y = view.getUint16(at + 2, true);
    let z = view.getUint16(at + 4, true);
    at += 6;
    toScene(x / grid + origin[0], y / grid + origin[1], z / grid + origin[2], positions, p);
    p += 3;
    for (let k = 1; k < counts[l]; k++) {
      x += view.getInt8(at);
      y += view.getInt8(at + 1);
      z += view.getInt8(at + 2);
      at += 3;
      toScene(x / grid + origin[0], y / grid + origin[1], z / grid + origin[2], positions, p);
      p += 3;
    }
  }
  return { lineCount, pointCount, counts, positions };
}

/** @param {ArrayBuffer} buffer */
export function decodeMesh(buffer) {
  const view = new DataView(buffer);
  if (view.getUint32(0, true) !== 0x3148534d) throw new Error('not a mesh file');
  const vertexCount = view.getUint32(4, true);
  const indexCount = view.getUint32(8, true);
  const grid = view.getFloat32(12, true);
  const origin = [view.getFloat32(16, true), view.getFloat32(20, true), view.getFloat32(24, true)];
  const positions = new Float32Array(vertexCount * 3);
  for (let i = 0; i < vertexCount; i++) {
    const at = 28 + i * 6;
    toScene(
      view.getUint16(at, true) / grid + origin[0],
      view.getUint16(at + 2, true) / grid + origin[1],
      view.getUint16(at + 4, true) / grid + origin[2],
      positions,
      i * 3,
    );
  }
  const start = 28 + vertexCount * 6 + ((4 - ((vertexCount * 6) % 4)) % 4);
  const indices = vertexCount > 65535 ? new Uint32Array(buffer, start, indexCount) : new Uint16Array(buffer, start, indexCount);
  return { positions, indices };
}
