// Renderer, camera and the render-on-demand loop. Nothing draws unless something changed.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/OrbitControls.js';

const FOV = 26;
const HALF_HEIGHT = 112;
const HALF_WIDTH = 118;

export const VIEWS = {
  left: [-1, 0, 0],
  right: [1, 0, 0],
  front: [0, 0, -1],
  back: [0, 0, 1],
  top: [0, 1, 0.001],
  bottom: [0, -1, -0.001],
};

const settle = (/** @type {number} */ t) => 1 - Math.pow(1 - t, 4);

/** @param {HTMLCanvasElement} canvas @param {{reducedMotion: boolean}} options */
export function createStage(canvas, options) {
  // Colours are written in display values and leave the shaders unchanged.
  THREE.ColorManagement.enabled = false;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, 1, 10, 2000);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.09;
  controls.rotateSpeed = 0.75;
  controls.zoomSpeed = 0.8;
  controls.minDistance = 90;
  controls.maxDistance = 1100;

  /** @type {Set<(now: number) => boolean>} */
  const running = new Set();
  /** @type {Array<(camera: THREE.PerspectiveCamera, pixel: number) => void>} */
  const beforeRender = [];
  let queued = false;
  let offset = new THREE.Vector2();

  const distanceFor = () => {
    const tan = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    return Math.max(HALF_HEIGHT / tan, HALF_WIDTH / (tan * camera.aspect));
  };

  function frame(/** @type {number} */ now) {
    queued = false;
    for (const step of running) if (!step(now)) running.delete(step);
    const moving = controls.update();
    const pixel = (2 * Math.tan(THREE.MathUtils.degToRad(FOV / 2))) / canvas.clientHeight;
    for (const fn of beforeRender) fn(camera, pixel);
    renderer.render(scene, camera);
    if (running.size || moving) invalidate();
  }

  function invalidate() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(frame);
  }

  function resize() {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.setViewOffset(w, h, -offset.x * w, -offset.y * h, w, h);
    camera.updateProjectionMatrix();
    invalidate();
  }

  /** @param {number} duration @param {(t: number) => void} apply */
  function animate(duration, apply) {
    if (options.reducedMotion || duration <= 0) {
      apply(1);
      invalidate();
      return () => {};
    }
    let start = 0;
    const step = (/** @type {number} */ now) => {
      if (!start) start = now;
      const t = Math.min(1, (now - start) / duration);
      apply(settle(t));
      return t < 1;
    };
    running.add(step);
    invalidate();
    return () => running.delete(step);
  }

  let cancelView = () => {};
  /** @param {keyof typeof VIEWS} name @param {boolean} [instant] */
  function setView(name, instant) {
    cancelView();
    const from = camera.position.clone().sub(controls.target);
    const to = new THREE.Vector3(...VIEWS[name]).normalize().multiplyScalar(distanceFor());
    const fromTarget = controls.target.clone();
    const a = new THREE.Spherical().setFromVector3(from);
    const b = new THREE.Spherical().setFromVector3(to);
    let dTheta = b.theta - a.theta;
    if (dTheta > Math.PI) dTheta -= 2 * Math.PI;
    if (dTheta < -Math.PI) dTheta += 2 * Math.PI;
    const s = new THREE.Spherical();
    cancelView = animate(instant ? 0 : 700, (t) => {
      s.set(a.radius + (b.radius - a.radius) * t, a.phi + (b.phi - a.phi) * t, a.theta + dTheta * t);
      controls.target.copy(fromTarget).multiplyScalar(1 - t);
      camera.position.setFromSpherical(s).add(controls.target);
      camera.lookAt(controls.target);
    });
  }

  controls.addEventListener('change', invalidate);
  controls.addEventListener('start', () => cancelView());
  new ResizeObserver(resize).observe(canvas);
  document.addEventListener('visibilitychange', () => document.hidden || invalidate());

  return {
    scene,
    camera,
    renderer,
    invalidate,
    animate,
    setView,
    /** @param {(camera: THREE.PerspectiveCamera, pixel: number) => void} fn */
    onRender: (fn) => beforeRender.push(fn),
    /** Shifts the picture so its centre sits clear of the panels. @param {number} x @param {number} y */
    setOffset(x, y) {
      offset.set(x, y);
      resize();
    },
    /** @param {string} css */
    setGround(css) {
      renderer.setClearColor(new THREE.Color(css), 1);
      invalidate();
    },
  };
}
