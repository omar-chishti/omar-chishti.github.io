// The glass brain: a shell that shows only where its surface turns away from the eye.

import * as THREE from 'three';

const vertexShader = /* glsl */ `
varying vec3 vNormal;
varying vec3 vView;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vNormal = normalize(normalMatrix * normal);
  vView = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`;

const fragmentShader = /* glsl */ `
precision highp float;
uniform vec3 uInk;
uniform float uStrength;
varying vec3 vNormal;
varying vec3 vView;
void main() {
  float toward = dot(normalize(vNormal), normalize(vView));
  float rim = pow(1.0 - abs(toward), 3.6);
  gl_FragColor = vec4(uInk, rim * uStrength * (toward > 0.0 ? 0.4 : 1.0));
}`;

/** @param {{positions: Float32Array, indices: Uint16Array | Uint32Array}} data */
export function createBrain(data) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
  geometry.setIndex(new THREE.BufferAttribute(data.indices, 1));
  geometry.computeVertexNormals();
  const material = new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: { uInk: { value: new THREE.Color(1, 1, 1) }, uStrength: { value: 0 } },
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = 2;
  return mesh;
}
