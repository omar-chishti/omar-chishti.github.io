import * as THREE from 'three';
import { createBrain } from './brain.js';
import { createFibres } from './fibres.js';
import { decodeFibres, decodeMesh } from './format.js';
import { createStage, VIEWS } from './stage.js';

const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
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
    throw new Error('WebGL is unavailable');
  }
}
const stage = openStage();

const data = await (await fetch('./data/tracts.json')).json();
/** @type {Map<string, any>} */
const tracts = new Map(data.tracts.map((/** @type {any} */ t) => [t.id, t]));
tracts.set('whole', data.whole);
const order = data.tracts.map((/** @type {any} */ t) => t.id);

const state = {
  /** @type {string[]} */ shown: [],
  focus: '',
  /** @type {Set<string>} */ hidden: new Set(),
  brain: false,
  direction: false,
  paper: localStorage.getItem('ground') === 'paper',
};

/** @type {Map<string, {fibres?: ReturnType<typeof createFibres>, wanted: boolean, stop: () => void}>} */
const bundles = new Map();
/** @type {THREE.Mesh | null} */
let brain = null;
let brainStop = () => {};

const ground = () => (state.paper ? GROUNDS.paper : GROUNDS.ink);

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
  for (const b of live) b.fibres?.setLines((b.fibres.lineCount ?? 0) * share);
}

/** @param {string} id @param {string} colour */
async function loadBundle(id, colour) {
  const entry = { wanted: true, stop: () => {} };
  bundles.set(id, entry);
  const response = await fetch(`./models/${id}.fib`);
  if (!response.ok) throw new Error(`models/${id}.fib: ${response.status}`);
  const fibres = createFibres(decodeFibres(await response.arrayBuffer()), colour);
  fibres.mesh.visible = false;
  stage.scene.add(fibres.mesh);
  /** @type {any} */ (entry).fibres = fibres;
  return entry;
}

function syncScene() {
  const want = wantedBundles();
  for (const [id, entry] of bundles) {
    const wanted = want.has(id);
    if (entry.wanted === wanted && (!wanted || entry.fibres?.mesh.visible)) continue;
    entry.wanted = wanted;
    if (entry.fibres) wanted ? reveal(entry) : dismiss(entry);
  }
  for (const [id, colour] of want) {
    if (bundles.has(id)) continue;
    loadBundle(id, colour).then((entry) => {
      if (entry.wanted) reveal(entry);
    });
  }
  applyBudget();
  stage.invalidate();
}

/** @param {{fibres?: ReturnType<typeof createFibres>, stop: () => void}} entry */
function reveal(entry) {
  if (!entry.fibres) return;
  const u = entry.fibres.mesh.material.uniforms;
  entry.stop();
  u.uGround.value.set(ground());
  u.uAmbient.value = state.paper ? 0.52 : 0.26;
  u.uDirection.value = state.direction || entry === bundles.get('whole') ? 1 : 0;
  u.uPresence.value = 1;
  const from = entry.fibres.mesh.visible ? u.uReveal.value : 0;
  entry.fibres.mesh.visible = true;
  applyBudget();
  entry.stop = stage.animate(1100, (t) => (u.uReveal.value = from + (1.001 - from) * t));
}

/** @param {{fibres?: ReturnType<typeof createFibres>, stop: () => void}} entry */
function dismiss(entry) {
  if (!entry.fibres) return;
  const { mesh } = entry.fibres;
  const u = mesh.material.uniforms;
  entry.stop();
  const from = u.uPresence.value;
  entry.stop = stage.animate(200, (t) => {
    u.uPresence.value = from * (1 - t);
    if (t >= 1) mesh.visible = false;
  });
}

async function syncBrain() {
  if (state.brain && !brain) {
    const pending = (brain = /** @type {any} */ ({}));
    const response = await fetch('./models/brain.mesh');
    const mesh = createBrain(decodeMesh(await response.arrayBuffer()));
    if (brain === pending) brain = mesh;
    stage.scene.add(mesh);
  }
  if (!brain || !brain.material) return;
  const u = /** @type {THREE.ShaderMaterial} */ (brain.material).uniforms;
  const mesh = brain;
  u.uInk.value.set(state.paper ? '#1b1a17' : '#ffffff');
  brainStop();
  const from = u.uStrength.value;
  const to = state.brain ? (state.paper ? 0.26 : 0.28) : 0;
  if (to) mesh.visible = true;
  brainStop = stage.animate(to ? 600 : 220, (t) => {
    u.uStrength.value = from + (to - from) * t;
    if (t >= 1 && !to) mesh.visible = false;
  });
}

function applyGround() {
  document.documentElement.dataset.ground = state.paper ? 'paper' : 'ink';
  stage.setGround(ground());
  for (const entry of bundles.values()) {
    if (!entry.fibres) continue;
    entry.fibres.mesh.material.uniforms.uGround.value.set(ground());
    entry.fibres.mesh.material.uniforms.uAmbient.value = state.paper ? 0.52 : 0.26;
  }
}

let directionStop = () => {};
function applyDirection() {
  directionStop();
  const to = state.direction ? 1 : 0;
  const live = [...bundles.entries()].filter(([id, b]) => b.fibres && id !== 'whole').map(([, b]) => b);
  const from = live.map((b) => b.fibres?.mesh.material.uniforms.uDirection.value ?? 0);
  directionStop = stage.animate(260, (t) => {
    live.forEach((b, i) => {
      if (b.fibres) b.fibres.mesh.material.uniforms.uDirection.value = from[i] + (to - from[i]) * t;
    });
  });
}

/** @param {string | null} emphasis */
function setEmphasis(emphasis) {
  const keep = emphasis ? new Set(tracts.get(emphasis).bundles.map((/** @type {any} */ b) => b.id)) : null;
  for (const [id, entry] of bundles) {
    if (!entry.fibres || !entry.wanted) continue;
    entry.fibres.mesh.material.uniforms.uPresence.value = !keep || keep.has(id) ? 1 : 0.22;
  }
  stage.invalidate();
}

// Index

const index = $('index');
/** @type {Map<string, {row: HTMLElement, key: HTMLButtonElement, name: HTMLButtonElement}>} */
const rows = new Map();

/** @param {any} tract */
function addRow(tract, /** @type {HTMLElement} */ list) {
  const row = document.createElement('li');
  const key = document.createElement('button');
  key.type = 'button';
  key.className = 'key';
  key.style.setProperty('--tract', tract.bundles[0].colour);
  key.innerHTML = '<span></span>';
  const name = document.createElement('button');
  name.type = 'button';
  name.className = 'name';
  name.textContent = tract.name;
  key.addEventListener('click', () => toggle(tract.id));
  name.addEventListener('click', () => solo(tract.id));
  row.addEventListener('pointerenter', () => state.shown.length > 1 && state.shown.includes(tract.id) && setEmphasis(tract.id));
  row.addEventListener('pointerleave', () => setEmphasis(null));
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

// Caption

const caption = $('caption');
function renderCaption() {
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
  meta.textContent = [tract.abbr, group && `${group.name} tract`, tract.side].filter(Boolean).join(' · ');
  const text = document.createElement('p');
  text.className = 'text';
  text.textContent = tract.text;
  caption.replaceChildren(title, meta, text);
  if (tract.bundles.length > 1) {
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
}

// State changes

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

/** @param {'brain' | 'direction' | 'paper'} name */
function flip(name) {
  state[name] = !state[name];
  $(`tool-${name}`).setAttribute('aria-pressed', String(state[name]));
  if (name === 'brain') syncBrain();
  if (name === 'direction') applyDirection();
  if (name === 'paper') {
    localStorage.setItem('ground', state.paper ? 'paper' : 'ink');
    applyGround();
    syncBrain();
  }
  writeUrl();
}

// Address

function writeUrl() {
  const url = new URL(location.href);
  url.search = '';
  if (state.shown.length && state.shown.length < order.length) url.searchParams.set('tract', state.shown.join(' '));
  if (state.shown.length === order.length) url.searchParams.set('tract', 'all');
  if (state.brain) url.searchParams.set('brain', '1');
  if (state.direction) url.searchParams.set('colour', 'direction');
  history.replaceState(null, '', url.href.replace(/%20|\+/g, '+'));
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
const AXES = [
  { letter: 'R', v: new THREE.Vector3(1, 0, 0) },
  { letter: 'L', v: new THREE.Vector3(-1, 0, 0) },
  { letter: 'S', v: new THREE.Vector3(0, 1, 0) },
  { letter: 'I', v: new THREE.Vector3(0, -1, 0) },
  { letter: 'P', v: new THREE.Vector3(0, 0, 1) },
  { letter: 'A', v: new THREE.Vector3(0, 0, -1) },
];
const NS = 'http://www.w3.org/2000/svg';
const marks = AXES.map(({ letter }) => {
  const line = document.createElementNS(NS, 'line');
  const text = document.createElementNS(NS, 'text');
  text.textContent = letter;
  compass.append(line, text);
  return { line, text };
});
const scratch = new THREE.Vector3();
const extent = new THREE.Box3();
const box = new THREE.Box3();
const reach = new THREE.Sphere();

stage.onRender((camera, pixel) => {
  const live = [...bundles.values()].filter((b) => b.fibres?.mesh.visible && b.wanted);
  extent.makeEmpty();
  for (const entry of live) {
    const sphere = entry.fibres?.mesh.geometry.boundingSphere;
    if (sphere) extent.union(box.setFromCenterAndSize(sphere.center, scratch.setScalar(sphere.radius * 1.3)));
  }
  extent.getBoundingSphere(reach);
  const depth = scratch.copy(reach.center).applyMatrix4(camera.matrixWorldInverse).z * -1;
  for (const entry of bundles.values()) {
    if (!entry.fibres?.mesh.visible) continue;
    const u = entry.fibres.mesh.material.uniforms;
    u.uPixel.value = pixel;
    u.uNear.value = depth - reach.radius * 0.75;
    u.uFar.value = depth + reach.radius * 0.95;
  }
  AXES.forEach(({ v }, i) => {
    scratch.copy(v).transformDirection(camera.matrixWorldInverse);
    const x = scratch.x * 30;
    const y = -scratch.y * 30;
    const depth = 0.42 + 0.58 * ((scratch.z + 1) / 2);
    marks[i].line.setAttribute('x2', x.toFixed(1));
    marks[i].line.setAttribute('y2', y.toFixed(1));
    marks[i].line.style.opacity = String(depth * 0.6);
    marks[i].text.setAttribute('x', (x * 1.38).toFixed(1));
    marks[i].text.setAttribute('y', (y * 1.38).toFixed(1));
    marks[i].text.style.opacity = String(depth);
  });
});

// Wiring

const about = /** @type {HTMLDialogElement} */ ($('about'));
$('tool-brain').addEventListener('click', () => flip('brain'));
$('tool-direction').addEventListener('click', () => flip('direction'));
$('tool-paper').addEventListener('click', () => flip('paper'));
$('tool-about').addEventListener('click', () => about.showModal());
about.addEventListener('click', (event) => event.target === about && about.close());
for (const button of document.querySelectorAll('[data-view]')) {
  button.addEventListener('click', () => stage.setView(/** @type {any} */ (/** @type {HTMLElement} */ (button).dataset.view)));
}

document.addEventListener('keydown', (event) => {
  if (event.metaKey || event.ctrlKey || event.altKey || about.open) return;
  const key = event.key.toLowerCase();
  const views = /** @type {Array<keyof typeof VIEWS>} */ (Object.keys(VIEWS));
  if (key === 'arrowdown' || key === 'arrowup') {
    event.preventDefault();
    step(key === 'arrowdown' ? 1 : -1);
  } else if (key === 'b') flip('brain');
  else if (key === 'c') flip('direction');
  else if (key === 'd') flip('paper');
  else if (key === 'i' || key === '?') about.showModal();
  else if (key >= '1' && key <= '6') stage.setView(views[Number(key) - 1]);
});

const wide = matchMedia('(min-width: 1033px)');
const place = () => stage.setOffset(wide.matches ? Math.min(0.07, 110 / window.innerWidth) : 0, wide.matches ? -0.03 : 0);
wide.addEventListener('change', place);

buildIndex();
const first = readUrl();
$('tool-brain').setAttribute('aria-pressed', String(state.brain));
$('tool-direction').setAttribute('aria-pressed', String(state.direction));
$('tool-paper').setAttribute('aria-pressed', String(state.paper));
applyGround();
place();
stage.setView('left', true);
set(first, first.length === order.length ? '' : first[first.length - 1]);
if (state.brain) syncBrain();
document.documentElement.classList.add('ready');
