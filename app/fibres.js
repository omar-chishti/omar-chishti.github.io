// Streamlines drawn as camera-facing ribbons shaded as round fibres.

import * as THREE from 'three';

const vertexShader = /* glsl */ `
attribute vec4 aDir;
attribute float aAlong;
uniform float uRadius;
uniform float uPixel;
varying float vAcross;
varying float vAlong;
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
  float least = -mv.z * uPixel * 0.6;
  float r = max(uRadius, least);
  vCover = uRadius / r;
  vAcross = aDir.w;
  vAlong = aAlong;
  vDepth = -mv.z;
  vOut = o;
  vView = v;
  vAxis = abs(aDir.xzy);
  mv.xyz += o * aDir.w * r;
  gl_Position = projectionMatrix * mv;
}`;

const fragmentShader = /* glsl */ `
precision highp float;
uniform vec3 uColour;
uniform vec3 uGround;
uniform float uDirection;
uniform float uReveal;
uniform float uPresence;
uniform float uAmbient;
uniform float uNear;
uniform float uFar;
varying float vAcross;
varying float vAlong;
varying float vCover;
varying float vDepth;
varying vec3 vOut;
varying vec3 vView;
varying vec3 vAxis;
void main() {
  if (abs(vAlong - 0.5) * 2.0 > uReveal) discard;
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
 * @param {{lineCount: number, pointCount: number, counts: Uint16Array, positions: Float32Array}} data
 * @param {string} colour
 */
export function createFibres(data, colour) {
  const { lineCount, pointCount, counts, positions } = data;
  const position = new Float32Array(pointCount * 6);
  const dir = new Int8Array(pointCount * 8);
  const along = new Float32Array(pointCount * 2);
  const index = new Uint32Array((pointCount - lineCount) * 6);
  const lineEnd = new Uint32Array(lineCount);
  let p = 0;
  let i = 0;
  for (let l = 0; l < lineCount; l++) {
    const n = counts[l];
    for (let k = 0; k < n; k++) {
      const a = (p + Math.max(k - 1, 0)) * 3;
      const b = (p + Math.min(k + 1, n - 1)) * 3;
      let tx = positions[b] - positions[a];
      let ty = positions[b + 1] - positions[a + 1];
      let tz = positions[b + 2] - positions[a + 2];
      const len = Math.hypot(tx, ty, tz) || 1;
      tx = Math.round((tx / len) * 127);
      ty = Math.round((ty / len) * 127);
      tz = Math.round((tz / len) * 127);
      const s = k / (n - 1);
      for (let side = 0; side < 2; side++) {
        const v = (p + k) * 2 + side;
        position.set(positions.subarray((p + k) * 3, (p + k) * 3 + 3), v * 3);
        dir[v * 4] = tx;
        dir[v * 4 + 1] = ty;
        dir[v * 4 + 2] = tz;
        dir[v * 4 + 3] = side ? 127 : -127;
        along[v] = s;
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
    lineEnd[l] = i;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('aDir', new THREE.BufferAttribute(dir, 4, true));
  geometry.setAttribute('aAlong', new THREE.BufferAttribute(along, 1));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  geometry.computeBoundingSphere();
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
      uPresence: { value: 1 },
      uAmbient: { value: 0.26 },
      uNear: { value: 300 },
      uFar: { value: 600 },
    },
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  return {
    mesh,
    lineCount,
    /** @param {number} lines */
    setLines(lines) {
      const n = Math.max(1, Math.min(lineCount, Math.round(lines)));
      geometry.setDrawRange(0, lineEnd[n - 1]);
    },
  };
}
