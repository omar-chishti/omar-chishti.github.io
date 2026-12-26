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

/** @typedef {keyof typeof VIEWS} ViewName */

const settle = (/** @type {number} */ t) => 1 - Math.pow(1 - t, 4);
const glide = (/** @type {number} */ t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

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
  controls.dampingFactor = 0.08;
  controls.rotateSpeed = 0.75;
  controls.zoomSpeed = 0.8;
  controls.minDistance = 90;
  controls.maxDistance = 1100;

  /** @type {Set<(now: number) => boolean>} */
  const running = new Set();
  /** @type {Array<(camera: THREE.PerspectiveCamera, pixel: number) => void>} */
  const beforeRender = [];
  /** @type {Array<(view: ViewName | null) => void>} */
  const viewListeners = [];
  const offset = new THREE.Vector2();
  const half = new THREE.Vector2(HALF_WIDTH, HALF_HEIGHT);
  let fitted = 0;
  let queued = false;

  const distanceFor = () => {
    const tan = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    return Math.max(half.y / tan, half.x / (tan * camera.aspect));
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
    const fit = distanceFor();
    if (fitted && fit !== fitted) camera.position.sub(controls.target).multiplyScalar(fit / fitted).add(controls.target);
    fitted = fit;
    invalidate();
  }

  /**
   * @param {number} duration
   * @param {(t: number) => void} apply called with eased progress, ending on exactly 1
   * @param {{delay?: number, ease?: (t: number) => number}} [timing]
   * @returns {() => void} cancels the animation where it stands
   */
  function animate(duration, apply, timing = {}) {
    if (options.reducedMotion || duration <= 0) {
      apply(1);
      invalidate();
      return () => {};
    }
    const ease = timing.ease ?? settle;
    const delay = timing.delay ?? 0;
    let start = 0;
    const step = (/** @type {number} */ now) => {
      if (!start) start = now + delay;
      if (now < start) return true;
      const t = Math.min(1, (now - start) / duration);
      apply(t >= 1 ? 1 : ease(t));
      return t < 1;
    };
    running.add(step);
    invalidate();
    return () => running.delete(step);
  }

  let cancelView = () => {};
  const announce = (/** @type {ViewName | null} */ view) => viewListeners.forEach((fn) => fn(view));

  /** @param {ViewName} name @param {{duration?: number, ease?: (t: number) => number}} [timing] */
  function setView(name, timing = {}) {
    cancelView();
    const from = camera.position.clone().sub(controls.target);
    const to = new THREE.Vector3(...VIEWS[name]).normalize();
    from.divideScalar(distanceFor());
    const fromTarget = controls.target.clone();
    const a = new THREE.Spherical().setFromVector3(from);
    const b = new THREE.Spherical().setFromVector3(to);
    let turn = b.theta - a.theta;
    if (turn > Math.PI) turn -= 2 * Math.PI;
    if (turn < -Math.PI) turn += 2 * Math.PI;
    const s = new THREE.Spherical();
    announce(name);
    cancelView = animate(
      timing.duration ?? 800,
      (t) => {
        s.set((a.radius + (b.radius - a.radius) * t) * distanceFor(),a.phi + (b.phi - a.phi) * t, a.theta + turn * t);
        controls.target.copy(fromTarget).multiplyScalar(1 - t);
        camera.position.setFromSpherical(s).add(controls.target);
        camera.lookAt(controls.target);
      },
      { ease: timing.ease },
    );
  }

  /** Places the camera off the left view, then glides to it. */
  function open() {
    const s = new THREE.Spherical().setFromVector3(new THREE.Vector3(...VIEWS.left));
    s.radius = distanceFor() * 1.22;
    s.theta -= 0.62;
    s.phi -= 0.16;
    camera.position.setFromSpherical(s);
    camera.lookAt(controls.target);
    setView('left', { duration: 3200, ease: glide });
  }

  controls.addEventListener('change', invalidate);
  controls.addEventListener('start', () => {
    cancelView();
    announce(null);
    canvas.classList.add('held');
  });
  controls.addEventListener('end', () => canvas.classList.remove('held'));
  new ResizeObserver(resize).observe(canvas);
  document.addEventListener('visibilitychange', () => document.hidden || invalidate());

  return {
    scene,
    camera,
    renderer,
    invalidate,
    animate,
    setView,
    open,
    /** @param {(camera: THREE.PerspectiveCamera, pixel: number) => void} fn */
    onRender: (fn) => beforeRender.push(fn),
    /** @param {(view: ViewName | null) => void} fn */
    onView: (fn) => viewListeners.push(fn),
    /**
     * Shifts the picture so its centre sits clear of the panels, and sets the half extents (mm) a view must fit.
     * @param {number} x @param {number} y @param {number} [halfHeight] @param {number} [halfWidth]
     */
    setOffset(x, y, halfHeight = HALF_HEIGHT, halfWidth = HALF_WIDTH) {
      offset.set(x, y);
      half.set(halfWidth, halfHeight);
      resize();
    },
  };
}
