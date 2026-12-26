// Converts an uncompressed single-mesh .glb of the glass brain into the viewer's mesh format,
// in the same space and on the same grid as the fibres.
// Usage: node tools/build-brain.mjs <in.glb> <out.mesh>
// The input is YBA_Glass.glb after `gltf-transform weld` and `simplify` (docs/reference/FIBRE_FORMAT.md).

import { readFileSync, writeFileSync } from 'node:fs';

const GRID = 64;
const ORIGIN = [-180, -220, -80];

const [input, output] = process.argv.slice(2);
const glb = readFileSync(input);
const jsonLength = glb.readUInt32LE(12);
const json = JSON.parse(glb.subarray(20, 20 + jsonLength).toString('utf8'));
const bin = glb.subarray(20 + jsonLength + 8);

const node = json.nodes.find((n) => n.mesh !== undefined);
const prim = json.meshes[node.mesh].primitives[0];
const read = (accessorIndex) => {
  const a = json.accessors[accessorIndex];
  const v = json.bufferViews[a.bufferView];
  const offset = (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
  const width = { SCALAR: 1, VEC3: 3 }[a.type];
  const out = new Array(a.count * width);
  for (let i = 0; i < out.length; i++) {
    if (a.componentType === 5126) out[i] = bin.readFloatLE(offset + i * 4);
    else if (a.componentType === 5125) out[i] = bin.readUInt32LE(offset + i * 4);
    else if (a.componentType === 5123) out[i] = bin.readUInt16LE(offset + i * 2);
    else throw new Error(`component type ${a.componentType} is not handled`);
  }
  return out;
};
const pos = read(prim.attributes.POSITION);
const idx = read(prim.indices);

const [qx, qy, qz, qw] = node.rotation ?? [0, 0, 0, 1];
const t = node.translation ?? [0, 0, 0];
const rotate = (x, y, z) => {
  const ix = qw * x + qy * z - qz * y;
  const iy = qw * y + qz * x - qx * z;
  const iz = qw * z + qx * y - qy * x;
  const iw = -qx * x - qy * y - qz * z;
  return [
    ix * qw + iw * -qx + iy * -qz - iz * -qy,
    iy * qw + iw * -qy + iz * -qx - ix * -qz,
    iz * qw + iw * -qz + ix * -qy - iy * -qx,
  ];
};

const count = pos.length / 3;
const wide = count > 65535;
const verts = Buffer.alloc(count * 6);
const lo = [Infinity, Infinity, Infinity];
const hi = [-Infinity, -Infinity, -Infinity];
for (let i = 0; i < count; i++) {
  const [gx, gy, gz] = rotate(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]).map((v, c) => v + t[c]);
  const p = [gx, -gz, gy]; // glTF (y up) back to streamline space (z up)
  for (let c = 0; c < 3; c++) {
    verts.writeUInt16LE(Math.round((p[c] - ORIGIN[c]) * GRID), i * 6 + c * 2);
    lo[c] = Math.min(lo[c], p[c]);
    hi[c] = Math.max(hi[c], p[c]);
  }
}
const indices = Buffer.alloc(idx.length * (wide ? 4 : 2));
idx.forEach((v, i) => (wide ? indices.writeUInt32LE(v, i * 4) : indices.writeUInt16LE(v, i * 2)));

const header = Buffer.alloc(28);
header.write('MSH1', 0, 'latin1');
header.writeUInt32LE(count, 4);
header.writeUInt32LE(idx.length, 8);
header.writeFloatLE(GRID, 12);
ORIGIN.forEach((v, c) => header.writeFloatLE(v, 16 + c * 4));
const pad = Buffer.alloc((4 - (verts.length % 4)) % 4);
writeFileSync(output, Buffer.concat([header, verts, pad, indices]));
const round = (v) => Math.round(v * 100) / 100;
console.log(JSON.stringify({ vertices: count, triangles: idx.length / 3, bytes: 28 + verts.length + pad.length + indices.length, min: lo.map(round), max: hi.map(round) }));
