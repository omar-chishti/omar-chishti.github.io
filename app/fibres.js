// Streamlines drawn as camera-facing ribbons shaded as round fibres.

import * as THREE from 'three';

// Safari on this Intel Mac drew 32-bit indices as 16-bit (26 Dec 2026), so each piece stays within 16 bits.
const PIECE_VERTICES = 65536;

const vertexShader = /* glsl */ `
attribute vec4 aDir;
attribute float aAlong;
uniform float uRadius;
uniform float uPixel;
varying float vAcross;
varying float vAlong;
varying float vPhase;
varying float vCover;
varying float vDepth;
varying vec3 vOut;
varying vec3 vView;
varying vec3 vAxis;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vec3 t = normalize(mat3(modelViewMatrix) * aDir.xyz);
  vec3 v = normalize(-mv.xyz);
  vec3 o = cross(t, v);
  float len = length(o);
  o = len > 1e-4 ? o / len : vec3(1.0, 0.0, 0.0);
  float side = sign(aDir.w);
  float least = -mv.z * uPixel * 0.6;
  float r = max(uRadius, least);
  vCover = uRadius / r;
  vAcross = side;
  vAlong = aAlong;
  vPhase = (abs(aDir.w) - 0.2126) / 0.7874;
  vDepth = -mv.z;
  vOut = o;
  vView = v;
  vAxis = abs(normalize(aDir.xzy));
  mv.xyz += o * side * r;
  gl_Position = projectionMatrix * mv;
}`;

const fragmentShader = /* glsl */ `
precision highp float;
uniform vec3 uColour;
uniform vec3 uGround;
uniform float uDirection;
uniform float uReveal;
uniform float uStagger;
uniform float uPresence;
uniform float uAmbient;
uniform float uNear;
uniform float uFar;
varying float vAcross;
varying float vAlong;
varying float vPhase;
varying float vCover;
varying float vDepth;
varying vec3 vOut;
varying vec3 vView;
varying vec3 vAxis;
void main() {
  float grown = clamp(uReveal * (1.0 + uStagger) - vPhase * uStagger, 0.0, 1.0);
  if (grown <= 0.0 || abs(vAlong - 0.5) * 2.0 > grown) discard;
  float h = sqrt(max(0.0, 1.0 - vAcross * vAcross));
  vec3 n = normalize(vOut * vAcross + vView * h);
  vec3 light = normalize(vec3(-0.35, 0.55, 0.76));
  float diffuse = max(dot(n, light), 0.0);
  float gloss = pow(max(dot(n, normalize(light + vView)), 0.0), 28.0);
  vec3 axis = vAxis / max(max(vAxis.x, vAxis.y), vAxis.z);
  vec3 base = mix(uColour, axis * 0.92, uDirection);
  vec3 colour = base * (uAmbient + (1.0 - uAmbient) * diffuse) + gloss * 0.14;
  float far = smoothstep(uNear, uFar, vDepth);
  float keep = (1.0 - 0.7 * far) * mix(1.0, vCover, 0.45) * uPresence;
  gl_FragColor = vec4(mix(uGround, colour, keep), 1.0);
}`;

/**
 * @param {Float32Array} positions scene-space points of consecutive lines
 * @param {Uint16Array} counts points per line
 * @param {number} first index of the first line
 * @param {number} last index after the last line
 * @param {number} start index of the first point
 */
function buildPiece(positions, counts, first, last, start) {
  let points = 0;
  for (let l = first; l < last; l++) points += counts[l];
  const position = new Float32Array(points * 6);
  const dir = new Int8Array(points * 8);
  const along = new Float32Array(points * 2);
  const index = new Uint16Array((points - (last - first)) * 6);
  const lineEnd = new Uint32Array(last - first);
  let p = 0;
  let i = 0;
  for (let l = first; l < last; l++) {
    const n = counts[l];
    // The sign is the ribbon's side; the size is when this line starts to grow, 27 to 127.
    const phase = 27 + ((Math.imul(l, 2654435761) >>> 0) % 101);
    for (let k = 0; k < n; k++) {
      const a = (start + p + Math.max(k - 1, 0)) * 3;
      const b = (start + p + Math.min(k + 1, n - 1)) * 3;
      const c = (start + p + k) * 3;
      const tx = positions[b] - positions[a];
      const ty = positions[b + 1] - positions[a + 1];
      const tz = positions[b + 2] - positions[a + 2];
      const scale = 127 / (Math.hypot(tx, ty, tz) || 1);
      for (let side = 0; side < 2; side++) {
        const v = (p + k) * 2 + side;
        position[v * 3] = positions[c];
        position[v * 3 + 1] = positions[c + 1];
        position[v * 3 + 2] = positions[c + 2];
        dir[v * 4] = Math.round(tx * scale);
        dir[v * 4 + 1] = Math.round(ty * scale);
        dir[v * 4 + 2] = Math.round(tz * scale);
        dir[v * 4 + 3] = side ? phase : -phase;
        along[v] = k / (n - 1);
      }
      if (k < n - 1) {
        const v = (p + k) * 2;
        index[i++] = v;
        index[i++] = v + 1;
        index[i++] = v + 2;
        index[i++] = v + 1;
        index[i++] = v + 3;
        index[i++] = v + 2;
      }
    }
    p += n;
    lineEnd[l - first] = i;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('aDir', new THREE.BufferAttribute(dir, 4, true));
  geometry.setAttribute('aAlong', new THREE.BufferAttribute(along, 1));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  return { geometry, lineEnd, first, last, points };
}

/**
 * @param {{lineCount: number, pointCount: number, counts: Uint16Array, positions: Float32Array}} data
 * @param {string} colour
 */
export function createFibres(data, colour) {
  const { lineCount, counts, positions } = data;
  const material = new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    side: THREE.DoubleSide,
    uniforms: {
      uColour: { value: new THREE.Color(colour) },
      uGround: { value: new THREE.Color() },
      uRadius: { value: 0.2 },
      uPixel: { value: 0.001 },
      uDirection: { value: 0 },
      uReveal: { value: 0 },
      uStagger: { value: 0.5 },
      uPresence: { value: 1 },
      uAmbient: { value: 0.26 },
      uNear: { value: 300 },
      uFar: { value: 600 },
    },
  });
  const group = new THREE.Group();
  /** @type {Array<ReturnType<typeof buildPiece> & {mesh: THREE.Mesh}>} */
  const pieces = [];
  let first = 0;
  let start = 0;
  while (first < lineCount) {
    let last = first;
    let points = 0;
    while (last < lineCount && (points + counts[last]) * 2 <= PIECE_VERTICES) points += counts[last++];
    if (last === first) throw new Error('a streamline is too long for one piece');
    const piece = buildPiece(positions, counts, first, last, start);
    const mesh = new THREE.Mesh(piece.geometry, material);
    mesh.frustumCulled = false;
    group.add(mesh);
    pieces.push({ ...piece, mesh });
    first = last;
    start += points;
  }
  const sphere = new THREE.Box3().setFromArray(positions).getBoundingSphere(new THREE.Sphere());
  return {
    group,
    uniforms: material.uniforms,
    sphere,
    lineCount,
    /** Draws the first n lines; they are a fair sample of the bundle. @param {number} lines */
    setLines(lines) {
      const n = Math.max(1, Math.min(lineCount, Math.round(lines)));
      for (const piece of pieces) {
        piece.mesh.visible = n > piece.first;
        if (piece.mesh.visible) piece.geometry.setDrawRange(0, piece.lineEnd[Math.min(n, piece.last) - piece.first - 1]);
      }
    },
  };
}
