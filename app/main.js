import * as THREE from 'three';
import { createBrain } from './brain.js';
import { createFibres } from './fibres.js';
import { decodeFibres, decodeMesh } from './format.js';
import { createStage, VIEWS } from './stage.js';

/** @typedef {import('./stage.js').ViewName} ViewName */
/** @typedef {{fibres?: ReturnType<typeof createFibres>, wanted: boolean, stop: () => void, loaded: Promise<void>}} Bundle */

const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
const root = document.documentElement;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const coarse = matchMedia('(pointer: coarse)').matches;
const LINE_BUDGET = coarse ? 7000 : 16000;
const GROUNDS = { ink: '#000000', paper: '#f1ece0' };

const canvas = /** @type {HTMLCanvasElement} */ ($('stage'));
function openStage() {
  try {
    return createStage(canvas, { reducedMotion });
  } catch {
    document.body.classList.add('no-webgl');
    $('caption').innerHTML = '<p>This viewer needs WebGL, which this browser has turned off or lacks.</p>';
    root.classList.add('ready');
    throw new Error('WebGL is unavailable');
  }
}
const stage = openStage();
stage.renderer.setClearColor(root.dataset.ground === 'ink' ? GROUNDS.ink : GROUNDS.paper, 1);

const data = await (await fetch('./data/tracts.json')).json();
/** @type {Map<string, any>} */
const tracts = new Map(data.tracts.map((/** @type {any} */ t) => [t.id, t]));
tracts.set('whole', data.whole);
/** @type {string[]} */
const order = data.tracts.map((/** @type {any} */ t) => t.id);

const state = {
  /** @type {string[]} */ shown: [],
  focus: '',
  /** @type {Set<string>} */ hidden: new Set(),
  brain: false,
  direction: false,
  paper: root.dataset.ground !== 'ink',
};

/** @type {Map<string, Bundle>} */
const bundles = new Map();
/** @type {THREE.Mesh | null} */
let brain = null;
let brainLoading = false;
let brainStop = () => {};
let opening = true;

const groundNow = new THREE.Color(state.paper ? GROUNDS.paper : GROUNDS.ink);
const ambient = () => (state.paper ? 0.52 : 0.26);

// Scene

function wantedBundles() {
  /** @type {Map<string, string>} */
  const want = new Map();
  for (const id of state.shown) {
    for (const b of tracts.get(id).bundles) if (!state.hidden.has(b.id)) want.set(b.id, b.colour);
  }
  return want;
}

function applyBudget() {
  const live = [...bundles.values()].filter((b) => b.wanted && b.fibres);
  const total = live.reduce((sum, b) => sum + (b.fibres?.lineCount ?? 0), 0);
  const share = Math.min(1, LINE_BUDGET / Math.max(total, 1));
  for (const b of live) b.fibres?.setLines(b.fibres.lineCount * share);
}

/** @param {string} id @param {string} colour @param {boolean} wanted */
function load(id, colour, wanted) {
  /** @type {Bundle} */
  const entry = { wanted, stop: () => {}, loaded: Promise.resolve() };
  bundles.set(id, entry);
  entry.loaded = fetch(`./models/${id}.fib`)
    .then((response) => {
      if (!response.ok) throw new Error(`models/${id}.fib: ${response.status}`);
      return response.arrayBuffer();
    })
    .then((buffer) => {
      const fibres = createFibres(decodeFibres(buffer), colour);
      fibres.group.visible = false;
      fibres.uniforms.uGround.value.copy(groundNow);
      stage.scene.add(fibres.group);
      entry.fibres = fibres;
    });
  return entry;
}

function syncScene() {
  const want = wantedBundles();
  let leaving = false;
  for (const [id, entry] of bundles) {
    const wanted = want.has(id);
    if (entry.wanted === wanted) continue;
    entry.wanted = wanted;
    if (!entry.fibres) continue;
    if (wanted) continue;
    leaving = dismiss(entry) || leaving;
  }
  const delay = leaving ? 200 : 0;
  for (const [id, colour] of want) {
    const entry = bundles.get(id) ?? load(id, colour, true);
    if (entry.fibres) {
      if (!entry.fibres.group.visible || entry.fibres.uniforms.uReveal.value < 1) reveal(id, entry, delay);
    } else {
      entry.loaded.then(() => {
        if (entry.wanted) reveal(id, entry, 0);
        markLoading();
      });
    }
  }
  applyBudget();
  markLoading();
  stage.invalidate();
}

/** @param {string} id @param {Bundle} entry @param {number} delay */
function reveal(id, entry, delay) {
  if (!entry.fibres) return;
  const u = entry.fibres.uniforms;
  entry.stop();
  u.uAmbient.value = ambient();
  u.uDirection.value = state.direction || id === 'whole' ? 1 : 0;
  u.uPresence.value = 1;
  u.uStagger.value = opening ? 1.1 : 0.5;
  const from = entry.fibres.group.visible ? u.uReveal.value : 0;
  u.uReveal.value = from;
  entry.fibres.group.visible = true;
  applyBudget();
  entry.stop = stage.animate(opening ? 3000 : 1100, (t) => (u.uReveal.value = from + (1 - from) * t), {
    delay: opening ? 250 : delay,
    ease: opening ? (t) => 1 - Math.pow(1 - t, 2.4) : undefined,
  });
}

/** @param {Bundle} entry @returns {boolean} whether anything was on screen to leave */
function dismiss(entry) {
  if (!entry.fibres || !entry.fibres.group.visible) return false;
  const { group, uniforms: u } = entry.fibres;
  entry.stop();
  const from = u.uReveal.value;
  entry.stop = stage.animate(
    220,
    (t) => {
      u.uReveal.value = from * (1 - t);
      if (t >= 1) group.visible = false;
    },
    { ease: (t) => t * t },
  );
  return true;
}

async function syncBrain() {
  if (state.brain && !brain && !brainLoading) {
    brainLoading = true;
    const response = await fetch('./models/brain.mesh');
    brain = createBrain(decodeMesh(await response.arrayBuffer()));
    stage.scene.add(brain);
  }
  if (!brain) return;
  const mesh = brain;
  const u = /** @type {THREE.ShaderMaterial} */ (mesh.material).uniforms;
  u.uInk.value.set(state.paper ? '#1b1a17' : '#ffffff');
  brainStop();
  const from = u.uStrength.value;
  const to = state.brain ? (state.paper ? 0.26 : 0.28) : 0;
  if (to) mesh.visible = true;
  brainStop = stage.animate(to ? 900 : 260, (t) => {
    u.uStrength.value = from + (to - from) * t;
    if (t >= 1 && !to) mesh.visible = false;
  });
}

let groundStop = () => {};
/** @param {boolean} instant */
function applyGround(instant) {
  root.dataset.ground = state.paper ? 'paper' : 'ink';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', state.paper ? GROUNDS.paper : GROUNDS.ink);
  const from = groundNow.clone();
  const to = new THREE.Color(state.paper ? GROUNDS.paper : GROUNDS.ink);
  const fromAmbient = state.paper ? 0.26 : 0.52;
  groundStop();
  groundStop = stage.animate(instant ? 0 : 360, (t) => {
    groundNow.copy(from).lerp(to, t);
    stage.renderer.setClearColor(groundNow, 1);
    for (const entry of bundles.values()) {
      if (!entry.fibres) continue;
      entry.fibres.uniforms.uGround.value.copy(groundNow);
      entry.fibres.uniforms.uAmbient.value = instant ? ambient() : fromAmbient + (ambient() - fromAmbient) * t;
    }
  });
}

let directionStop = () => {};
function applyDirection() {
  directionStop();
  const to = state.direction ? 1 : 0;
  const live = [...bundles.entries()].filter(([id, b]) => b.fibres && id !== 'whole').map(([, b]) => b);
  const from = live.map((b) => b.fibres?.uniforms.uDirection.value ?? 0);
  directionStop = stage.animate(320, (t) => {
    live.forEach((b, i) => {
      if (b.fibres) b.fibres.uniforms.uDirection.value = from[i] + (to - from[i]) * t;
    });
  });
}

let emphasisStop = () => {};
/** Dims every shown tract but one. @param {string | null} id */
function setEmphasis(id) {
  const keep = id ? new Set(tracts.get(id).bundles.map((/** @type {any} */ b) => b.id)) : null;
  const live = [...bundles.entries()].filter(([, b]) => b.fibres && b.wanted);
  const from = live.map(([, b]) => b.fibres?.uniforms.uPresence.value ?? 1);
  const to = live.map(([bundleId]) => (!keep || keep.has(bundleId) ? 1 : 0.2));
  emphasisStop();
  emphasisStop = stage.animate(180, (t) => {
    live.forEach(([, b], i) => {
      if (b.fibres) b.fibres.uniforms.uPresence.value = from[i] + (to[i] - from[i]) * t;
    });
  });
}

// Index

const index = $('index');
/** @type {Map<string, {row: HTMLElement, key: HTMLButtonElement, name: HTMLButtonElement}>} */
const rows = new Map();
let dwell = 0;

/** @param {any} tract @param {HTMLElement} list */
function addRow(tract, list) {
  const row = document.createElement('li');
  const key = document.createElement('button');
  key.type = 'button';
  key.className = 'key';
  key.style.setProperty('--tract', tract.id === 'whole' ? 'var(--ink-1)' : tract.bundles[0].colour);
  key.innerHTML = '<span></span>';
  const name = document.createElement('button');
  name.type = 'button';
  name.className = 'name';
  name.textContent = tract.name;
  key.addEventListener('click', () => toggle(tract.id));
  name.addEventListener('click', () => solo(tract.id));
  row.addEventListener('pointerenter', (event) => {
    if (event.pointerType !== 'mouse') return;
    if (state.shown.length > 1 && state.shown.includes(tract.id)) setEmphasis(tract.id);
    clearTimeout(dwell);
    dwell = window.setTimeout(() => {
      for (const b of tract.bundles) if (!bundles.has(b.id)) load(b.id, b.colour, false);
    }, 140);
  });
  row.addEventListener('pointerleave', () => {
    clearTimeout(dwell);
    if (state.shown.length > 1) setEmphasis(null);
  });
  row.append(key, name);
  list.append(row);
  rows.set(tract.id, { row, key, name });
}

function buildIndex() {
  const top = document.createElement('ul');
  const all = document.createElement('li');
  const allName = document.createElement('button');
  allName.type = 'button';
  allName.className = 'name';
  allName.id = 'show-all';
  allName.textContent = 'All tracts';
  allName.addEventListener('click', () => set(order.slice(), ''));
  all.append(Object.assign(document.createElement('span'), { className: 'key-space' }), allName);
  top.append(all);
  addRow(data.whole, top);
  index.append(top);
  for (const group of data.groups) {
    const heading = document.createElement('h2');
    heading.textContent = group.name;
    const list = document.createElement('ul');
    for (const tract of data.tracts) if (tract.group === group.id) addRow(tract, list);
    index.append(heading, list);
  }
}

function renderIndex() {
  for (const [id, { row, key, name }] of rows) {
    const on = state.shown.includes(id);
    row.classList.toggle('on', on);
    key.setAttribute('aria-pressed', String(on));
    key.setAttribute('aria-label', `${on ? 'Hide' : 'Add'} ${tracts.get(id).name.toLowerCase()}`);
    name.setAttribute('aria-current', String(on && state.focus === id));
  }
  $('show-all').setAttribute('aria-current', String(state.shown.length === order.length));
}

function markLoading() {
  for (const [id, { row }] of rows) {
    const waiting = state.shown.includes(id) && tracts.get(id).bundles.some((/** @type {any} */ b) => !bundles.get(b.id)?.fibres && !state.hidden.has(b.id));
    row.classList.toggle('loading', waiting);
  }
}

// Caption

const caption = $('caption');
let captionTurn = 0;
let captionFor = '';

function buildCaption() {
  const tract = tracts.get(state.focus);
  if (!tract) {
    caption.replaceChildren();
    return;
  }
  const title = document.createElement('h2');
  title.textContent = tract.name;
  const meta = document.createElement('p');
  meta.className = 'meta';
  const group = data.groups.find((/** @type {any} */ g) => g.id === tract.group);
  const facts = [tract.abbr, group && `${group.name} tract`, tract.side].filter(Boolean);
  facts.forEach((fact, i) => {
    const part = document.createElement('span');
    part.textContent = i < facts.length - 1 ? `${fact} · ` : fact;
    meta.append(part);
  });
  const text = document.createElement('p');
  text.className = 'text';
  text.textContent = tract.text;
  caption.replaceChildren(title, meta, text);
  if (tract.bundles.length < 2) return;
  const list = document.createElement('ul');
  list.className = 'parts';
  for (const b of tract.bundles) {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.style.setProperty('--tract', b.colour);
    button.setAttribute('aria-pressed', String(!state.hidden.has(b.id)));
    button.innerHTML = '<span class="key"><span></span></span>';
    button.append(b.name);
    button.addEventListener('click', () => {
      state.hidden.has(b.id) ? state.hidden.delete(b.id) : state.hidden.add(b.id);
      button.setAttribute('aria-pressed', String(!state.hidden.has(b.id)));
      syncScene();
    });
    item.append(button);
    list.append(item);
  }
  caption.append(list);
}

/** Rebuilds the caption; in the scrolled sheet the index below it keeps its place under the finger. */
function changeCaption() {
  const sheet = $('sheet');
  const before = index.offsetTop;
  buildCaption();
  if (sheet.scrollTop > 0) sheet.scrollTop += index.offsetTop - before;
}

// The text changes only while the caption is hidden, so Safari never shows the old and the new together.
function renderCaption() {
  if (captionFor === state.focus) return;
  captionFor = state.focus;
  const turn = ++captionTurn;
  if (reducedMotion) {
    changeCaption();
    return;
  }
  caption.classList.add('out');
  setTimeout(
    () => {
      if (turn !== captionTurn) return;
      caption.style.visibility = 'hidden';
      changeCaption();
      void caption.offsetWidth;
      caption.style.visibility = '';
      caption.classList.remove('out');
    },
    turn === 1 ? 1900 : 170,
  );
}

// State

/** @param {string[]} shown @param {string} focus */
function set(shown, focus) {
  state.shown = shown;
  state.focus = shown.includes(focus) ? focus : '';
  renderIndex();
  renderCaption();
  syncScene();
  writeUrl();
  document.title = state.shown.length === 1 ? `${tracts.get(state.focus).name} · White Matter Tract Explorer` : 'White Matter Tract Explorer';
}

/** @param {string} id */
function solo(id) {
  for (const b of tracts.get(id).bundles) state.hidden.delete(b.id);
  set([id], id);
}

/** @param {string} id */
function toggle(id) {
  const rest = state.shown.filter((s) => s !== id);
  if (state.shown.includes(id)) set(rest, state.focus === id ? (rest[rest.length - 1] ?? '') : state.focus);
  else set([...state.shown.filter((s) => s !== 'whole' && id !== 'whole'), id], id);
}

/** @param {number} by */
function step(by) {
  const at = order.indexOf(state.focus);
  const next = order[(at + by + order.length) % order.length] ?? order[0];
  solo(next);
  rows.get(next)?.name.scrollIntoView({ block: 'nearest' });
}

// Controls

/**
 * A row of exclusive options with a marker that slides to the chosen one.
 * @param {HTMLElement} el @param {(value: string) => void} pick
 * @returns {(value: string | null) => void} shows a value as chosen
 */
function bindSwitch(el, pick) {
  const options = /** @type {HTMLButtonElement[]} */ ([...el.querySelectorAll('button')]);
  el.style.setProperty('--n', String(options.length));
  options.forEach((option) => option.addEventListener('click', () => pick(option.dataset.value ?? '')));
  el.addEventListener('keydown', (event) => {
    const at = options.indexOf(/** @type {HTMLButtonElement} */ (document.activeElement));
    const by = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (at < 0 || !by) return;
    event.preventDefault();
    event.stopPropagation();
    const next = options[(at + by + options.length) % options.length];
    next.focus();
    next.click();
  });
  return (value) => {
    let chosen = -1;
    options.forEach((option, i) => {
      const on = option.dataset.value === value;
      option.setAttribute('aria-checked', String(on));
      if (on) chosen = i;
    });
    if (chosen >= 0) el.style.setProperty('--p', String(chosen));
    el.toggleAttribute('data-none', chosen < 0);
  };
}

const showColour = bindSwitch($('tool-colour'), (value) => setDirection(value === 'direction'));
const showGround = bindSwitch($('tool-ground'), (value) => setPaper(value === 'paper'));
const showView = bindSwitch($('tool-view'), (value) => stage.setView(/** @type {ViewName} */ (value)));
stage.onView(showView);

/** @param {boolean} on */
function setBrain(on) {
  state.brain = on;
  $('tool-brain').setAttribute('aria-pressed', String(on));
  syncBrain();
  writeUrl();
}

/** @param {boolean} on */
function setDirection(on) {
  state.direction = on;
  showColour(on ? 'direction' : 'tract');
  applyDirection();
  writeUrl();
}

/** @param {boolean} on */
function setPaper(on) {
  state.paper = on;
  showGround(on ? 'paper' : 'ink');
  localStorage.setItem('ground', on ? 'paper' : 'ink');
  applyGround(false);
  syncBrain();
}

// Address

function writeUrl() {
  const url = new URL(location.href);
  url.search = '';
  if (state.shown.length === order.length) url.searchParams.set('tract', 'all');
  else if (state.shown.length) url.searchParams.set('tract', state.shown.join(' '));
  if (state.brain) url.searchParams.set('brain', '1');
  if (state.direction) url.searchParams.set('colour', 'direction');
  history.replaceState(null, '', url.href.replace(/%20/g, '+'));
}

function readUrl() {
  const params = new URLSearchParams(location.search);
  const legacy = new Map([...tracts.values()].map((t) => [t.legacy, t.id]));
  const asked = (params.get('tract') ?? '').split(/[\s,+]+/).filter(Boolean);
  let shown = asked.map((a) => legacy.get(a) ?? legacy.get(a.replace('.glb_glass.glb', '.glb')) ?? a.toLowerCase()).filter((id) => tracts.has(id));
  if (asked.includes('all')) shown = order.slice();
  if (asked.some((a) => a.endsWith('_glass.glb')) || params.get('brain') === '1') state.brain = true;
  if (params.get('colour') === 'direction') state.direction = true;
  return shown.length ? shown : ['whole'];
}

// Compass

const compass = $('compass');
/** @type {Array<{letter: string, view: ViewName, v: THREE.Vector3}>} */
const AXES = [
  { letter: 'R', view: 'right', v: new THREE.Vector3(1, 0, 0) },
  { letter: 'L', view: 'left', v: new THREE.Vector3(-1, 0, 0) },
  { letter: 'S', view: 'top', v: new THREE.Vector3(0, 1, 0) },
  { letter: 'I', view: 'bottom', v: new THREE.Vector3(0, -1, 0) },
  { letter: 'P', view: 'back', v: new THREE.Vector3(0, 0, 1) },
  { letter: 'A', view: 'front', v: new THREE.Vector3(0, 0, -1) },
];
const NS = 'http://www.w3.org/2000/svg';
const marks = AXES.map(({ letter, view }) => {
  const line = document.createElementNS(NS, 'line');
  const mark = document.createElementNS(NS, 'g');
  const hit = document.createElementNS(NS, 'circle');
  const text = document.createElementNS(NS, 'text');
  hit.setAttribute('r', '9');
  text.textContent = letter;
  mark.append(hit, text);
  mark.addEventListener('click', () => stage.setView(view));
  compass.append(line, mark);
  return { line, mark };
});
const scratch = new THREE.Vector3();
const extent = new THREE.Box3();
const box = new THREE.Box3();
const reach = new THREE.Sphere();

stage.onRender((camera, pixel) => {
  const live = [...bundles.values()].filter((b) => b.fibres?.group.visible && b.wanted);
  extent.makeEmpty();
  for (const entry of live) {
    const sphere = entry.fibres?.sphere;
    if (sphere) extent.union(box.setFromCenterAndSize(sphere.center, scratch.setScalar(sphere.radius * 1.3)));
  }
  extent.getBoundingSphere(reach);
  const depth = -scratch.copy(reach.center).applyMatrix4(camera.matrixWorldInverse).z;
  for (const entry of bundles.values()) {
    if (!entry.fibres?.group.visible) continue;
    const u = entry.fibres.uniforms;
    u.uPixel.value = pixel;
    u.uNear.value = depth - reach.radius * 0.75;
    u.uFar.value = depth + reach.radius * 0.95;
  }
  AXES.forEach(({ v }, i) => {
    scratch.copy(v).transformDirection(camera.matrixWorldInverse);
    const x = scratch.x * 30;
    const y = -scratch.y * 30;
    const near = (scratch.z + 1) / 2;
    marks[i].line.setAttribute('x2', x.toFixed(1));
    marks[i].line.setAttribute('y2', y.toFixed(1));
    marks[i].line.style.opacity = String(0.2 + 0.4 * near);
    marks[i].mark.setAttribute('transform', `translate(${(x * 1.36).toFixed(1)} ${(y * 1.36).toFixed(1)})`);
    marks[i].mark.style.opacity = String(Math.hypot(x, y) < 7 ? 0 : 0.42 + 0.58 * near);
  });
});

// Wiring

const about = /** @type {HTMLDialogElement} */ ($('about'));
$('tool-brain').addEventListener('click', () => setBrain(!state.brain));
$('tool-about').addEventListener('click', () => about.showModal());
about.addEventListener('click', (event) => event.target === about && about.close());
canvas.addEventListener('dblclick', () => stage.setView('left'));

document.addEventListener('keydown', (event) => {
  if (event.metaKey || event.ctrlKey || event.altKey || about.open) return;
  const key = event.key.toLowerCase();
  const views = /** @type {ViewName[]} */ (Object.keys(VIEWS));
  if (key === 'arrowdown' || key === 'arrowup') {
    event.preventDefault();
    step(key === 'arrowdown' ? 1 : -1);
  } else if (key === 'b') setBrain(!state.brain);
  else if (key === 'c') setDirection(!state.direction);
  else if (key === 'd') setPaper(!state.paper);
  else if (key === 'i' || key === '?') about.showModal();
  else if (key >= '1' && key <= '6') stage.setView(views[Number(key) - 1]);
});

const wide = matchMedia('(min-width: 1033px)');
const place = () => (wide.matches ? stage.setOffset(Math.min(0.07, 110 / window.innerWidth), -0.03) : stage.setOffset(0, 0.03, 104, 98));
wide.addEventListener('change', place);

// Opening: the camera glides to the left view while the fibres grow, then the words arrive.

buildIndex();
const first = readUrl();
$('tool-brain').setAttribute('aria-pressed', String(state.brain));
showColour(state.direction ? 'direction' : 'tract');
showGround(state.paper ? 'paper' : 'ink');
applyGround(true);
place();
stage.open();
set(first, first.length === order.length ? '' : first[first.length - 1]);
if (state.brain) syncBrain();
root.classList.add('ready');
requestAnimationFrame(() => document.querySelectorAll('.switch').forEach((el) => el.setAttribute('data-ready', '')));
setTimeout(() => (opening = false), reducedMotion ? 0 : 3400);
