/**
 * The 3D stage: a genie rising from a steel tiffin, the cart as dishes on the counter, and a
 * scooter that follows the order. Every model is built here from primitives, so nothing is
 * downloaded. The scene is decoration: all information it shows is also in the page as text.
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { OrderStatus } from '@twiggy/contracts';

export type Mood = 'idle' | 'thinking' | 'talking' | 'happy' | 'worried' | 'listening';
export interface StageState { mood: Mood; dishes: { id: string; name: string }[]; order: OrderStatus | null }
export interface Stage { update(state: StageState): void; wave(): void; dispose(): void }

const STEEL = new THREE.Color('#d9dee0');
const GOLD = '#f2a516';
const PINK = '#c2185b';
const SKIN = '#ffb648';

const mat = (color: THREE.ColorRepresentation, roughness = 0.6, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
const mesh = (geometry: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0) => {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
};
const group = (...children: THREE.Object3D[]) => new THREE.Group().add(...children);
const ball = (r: number, color: THREE.ColorRepresentation, x = 0, y = 0, z = 0, roughness = 0.6) => mesh(new THREE.SphereGeometry(r, 24, 18), mat(color, roughness), x, y, z);
const disc = (top: number, bottom: number, h: number, color: THREE.ColorRepresentation, y: number, roughness = 0.6, metalness = 0) =>
  mesh(new THREE.CylinderGeometry(top, bottom, h, 40), mat(color, roughness, metalness), 0, y);

/* ---------- dishes ---------- */

const plate = () => group(disc(0.42, 0.34, 0.05, STEEL, 0.03, 0.28, 0.9), disc(0.37, 0.37, 0.01, '#eef1f1', 0.06, 0.4, 0.6));
const bowl = (filling: THREE.ColorRepresentation) => {
  const wall = new THREE.LatheGeometry([[0.16, 0], [0.3, 0.06], [0.38, 0.2], [0.4, 0.27], [0.37, 0.27], [0.34, 0.2]].map(([x, y]) => new THREE.Vector2(x, y)), 40);
  return group(mesh(wall, new THREE.MeshStandardMaterial({ color: STEEL, roughness: 0.28, metalness: 0.9, side: THREE.DoubleSide })), disc(0.35, 0.33, 0.03, filling, 0.21));
};
/** Evenly spread, repeatable positions, so a dish looks the same each time. */
const scatter = (n: number, radius: number, make: (x: number, z: number, i: number) => THREE.Object3D) =>
  Array.from({ length: n }, (_, i) => {
    const a = i * 2.4;
    const r = radius * Math.sqrt((i + 0.5) / n);
    return make(Math.cos(a) * r, Math.sin(a) * r, i);
  });
const cube = (s: number, color: string, x: number, y: number, z: number) => {
  const m = mesh(new RoundedBoxGeometry(s, s, s, 2, s * 0.15), mat(color), x, y, z);
  m.rotation.set(x * 3, z * 5, x * 2);
  return m;
};

/** Pick a model from the dish name. Unknown names get a thali, never an error. */
function dishModel(name: string): THREE.Group {
  const n = name.toLowerCase();
  if (/dosa/.test(n)) {
    const roll = mesh(new THREE.CylinderGeometry(0.13, 0.15, 1.0, 28, 1, true), new THREE.MeshStandardMaterial({ color: '#d98a2b', roughness: 0.7, side: THREE.DoubleSide }), 0, 0.2);
    roll.rotation.z = Math.PI / 2;
    roll.rotation.y = 0.35;
    const leaf = disc(0.5, 0.5, 0.02, '#3f8f3a', 0.02);
    leaf.scale.z = 0.62;
    const chutney = disc(0.1, 0.08, 0.08, '#f4f0dd', 0.07);
    chutney.position.set(0.3, 0.07, 0.2);
    return group(leaf, roll, chutney);
  }
  if (/biryani|rice|khichdi|upma|noodle/.test(n)) {
    const base = /noodle|schezwan/.test(n) ? '#e0762c' : /khichdi|upma/.test(n) ? '#efcb6a' : '#f3d27c';
    const mound = ball(0.33, base, 0, 0.2);
    mound.scale.y = 0.55;
    const bits = scatter(9, 0.24, (x, z, i) => cube(0.07, /chicken|mutton|egg/.test(n) ? '#a4511f' : ['#4f9a3d', '#d8452e', '#fff6df'][i % 3]!, x, 0.37 - (x * x + z * z) * 1.2, z));
    return group(bowl(base), mound, ...bits);
  }
  if (/jamun|rasmalai|chikki|brownie|custard/.test(n)) {
    if (/brownie|chikki/.test(n)) return group(plate(), ...[0, 1, 2].map((i) => {
      const m = mesh(new RoundedBoxGeometry(0.24, 0.13, 0.24, 2, 0.02), mat(/chikki/.test(n) ? '#c98532' : '#4b2414'), (i - 1) * 0.17, 0.13 + (i === 1 ? 0.13 : 0), 0);
      m.rotation.y = i * 0.5;
      return m;
    }));
    if (/custard/.test(n)) return group(bowl('#f7dc7a'), ...scatter(7, 0.24, (x, z, i) => ball(0.05, ['#d8294a', '#7fb93b', '#f28c28'][i % 3]!, x, 0.25, z, 0.3)));
    const color = /jamun/.test(n) ? '#6e2c12' : '#fff0c9';
    return group(bowl(/jamun/.test(n) ? '#c67a24' : '#fdf3d6'), ...[[-0.14, 0.02], [0.14, 0.04], [0, -0.14], [0.01, 0.16]].map(([x, z]) => ball(0.12, color, x, 0.27, z, 0.25)));
  }
  if (/idli|vada|puri|pav|dabeli|paratha|bhature|chaat|manchurian/.test(n)) {
    const color = /idli/.test(n) ? '#fbf6ea' : /pav|dabeli/.test(n) ? '#cf8436' : /manchurian/.test(n) ? '#7c3316' : '#d99a3e';
    return group(plate(), ...[[-0.15, 0], [0.15, 0.03], [0, 0.16], [0, -0.14]].map(([x, z], i) => {
      const m = /medu/.test(n) ? mesh(new THREE.TorusGeometry(0.09, 0.05, 14, 28), mat(color), x, 0.12, z) : ball(0.13, color, x, 0.12, z);
      if (/medu/.test(n)) m.rotation.x = Math.PI / 2;
      else m.scale.y = 0.6 + (i % 2) * 0.08;
      return m;
    }));
  }
  if (/roll|fish|crab|prawn/.test(n)) {
    return group(plate(), ...[-0.12, 0.12].map((z) => {
      const m = mesh(new THREE.CapsuleGeometry(0.09, 0.36, 8, 20), mat(/roll/.test(n) ? '#e3b46a' : '#e2673a'), 0, 0.15, z);
      m.rotation.z = Math.PI / 2;
      return m;
    }));
  }
  if (/salad|sprout/.test(n)) return group(bowl('#6fa83c'), ...scatter(13, 0.28, (x, z, i) => ball(0.07, ['#58a32f', '#e23c36', '#f7f3e4', '#8cc63e'][i % 4]!, x, 0.27, z)));
  if (/paneer|chicken|masala|makhani|josh|curry/.test(n)) {
    const gravy = /makhani|josh/.test(n) ? '#8c2f16' : '#d6561f';
    return group(bowl(gravy), ...scatter(6, 0.23, (x, z) => cube(0.13, /paneer/.test(n) ? '#fff3d3' : '#a8481d', x, 0.26, z)));
  }
  return group(plate(), ...[['#d6561f', -0.17, 0.05], ['#f3d27c', 0.13, 0.12], ['#58a32f', 0.05, -0.17]].map(([c, x, z]) => {
    const m = ball(0.12, c as string, x as number, 0.1, z as number);
    m.scale.y = 0.6;
    return m;
  }));
}

/* ---------- genie ---------- */

function buildTiffin() {
  const steel = mat(STEEL, 0.22, 0.95);
  steel.side = THREE.DoubleSide;
  const tiers = [0, 1, 2].map((i) => {
    const profile = [[0, 0], [0.5, 0], [0.55, 0.03], [0.55, 0.25], [0.58, 0.27], [0.58, 0.3], [0.5, 0.3]].map(([x, y]) => new THREE.Vector2(x, y));
    return mesh(new THREE.LatheGeometry(profile, 56), steel, 0, i * 0.3);
  });
  const brass = mat('#c9912f', 0.3, 0.9);
  const clamps = [-1, 1].map((s) => mesh(new RoundedBoxGeometry(0.05, 0.98, 0.14, 2, 0.02), brass, s * 0.6, 0.48));
  const lid = group(
    mesh(new THREE.LatheGeometry([[0, 0.12], [0.3, 0.1], [0.55, 0.04], [0.58, 0]].map(([x, y]) => new THREE.Vector2(x, y)), 56), new THREE.MeshStandardMaterial({ color: STEEL, roughness: 0.22, metalness: 0.95, side: THREE.DoubleSide })),
    ball(0.07, '#c9912f', 0, 0.16, 0, 0.3),
  );
  lid.position.set(1.02, 0.42, 0.1);
  lid.rotation.z = -1.25;
  return group(...tiers, ...clamps, lid);
}

function buildGenie() {
  const body = new THREE.Group();
  const shape = [[0.05, 0], [0.13, 0.15], [0.17, 0.35], [0.3, 0.55], [0.44, 0.8], [0.47, 1.0], [0.4, 1.18], [0.22, 1.3], [0.12, 1.36], [0, 1.38]];
  const curve = new THREE.SplineCurve(shape.map(([x, y]) => new THREE.Vector2(x, y)));
  const tail = mesh(new THREE.LatheGeometry(curve.getPoints(28), 36), mat('#f7e6c4', 0.75));
  const rest = Float32Array.from(tail.geometry.attributes.position!.array);
  const sash = mesh(new THREE.TorusGeometry(0.4, 0.055, 14, 44), mat(PINK), 0, 0.76);
  sash.rotation.x = Math.PI / 2;
  const necklace = mesh(new THREE.TorusGeometry(0.27, 0.03, 12, 40), mat(GOLD, 0.3, 0.8), 0, 1.25);
  necklace.rotation.x = Math.PI / 2;

  const head = new THREE.Group();
  head.position.y = 1.68;
  const skull = ball(0.45, SKIN, 0, 0, 0, 0.7);
  skull.scale.set(1, 0.94, 0.95);
  const eye = (x: number) => {
    const e = ball(0.062, '#26140c', x, 0.05, 0.4, 0.2);
    e.scale.y = 1.35;
    return e.add(ball(0.02, '#ffffff', 0.02, 0.025, 0.052)) as THREE.Mesh;
  };
  const eyes = [eye(-0.15), eye(0.15)];
  const brows = [-1, 1].map((s) => {
    const b = mesh(new THREE.CapsuleGeometry(0.018, 0.1, 6, 12), mat('#5a2d12'), s * 0.15, 0.2, 0.39);
    b.rotation.z = Math.PI / 2 - s * 0.15;
    return b;
  });
  const smile = mesh(new THREE.TorusGeometry(0.1, 0.02, 10, 24, Math.PI), mat('#8a2c1a'), 0, -0.13, 0.41);
  const mouth = ball(0.075, '#7a1f1a', 0, -0.17, 0.375);
  const cheeks = [-1, 1].map((s) => { const c = ball(0.06, '#f4845f', s * 0.27, -0.08, 0.325); c.scale.z = 0.4; return c; });
  const ears = [-1, 1].flatMap((s) => {
    const ring = mesh(new THREE.TorusGeometry(0.055, 0.014, 10, 24), mat(GOLD, 0.25, 0.9), s * 0.46, -0.16, 0);
    ring.rotation.y = Math.PI / 2;
    return [ball(0.09, SKIN, s * 0.44, -0.01, 0), ring];
  });
  const turban = [[0.43, 0.13, 0.25], [0.37, 0.12, 0.39], [0.25, 0.11, 0.5]].map(([r, tube, y], i) => {
    const t = mesh(new THREE.TorusGeometry(r! * 0.72, tube! * 1.35, 18, 44), mat(i === 1 ? '#d92f74' : PINK), 0, y);
    t.rotation.x = Math.PI / 2 + (i - 1) * 0.12;
    return t;
  });
  const cap = ball(0.19, PINK, 0, 0.55);
  const jewel = mesh(new THREE.OctahedronGeometry(0.085), mat('#27b5a8', 0.15, 0.2), 0, 0.33, 0.49);
  const feather = mesh(new THREE.ConeGeometry(0.06, 0.34, 14), mat(GOLD), 0, 0.57, 0.36);
  feather.rotation.x = -0.12;
  head.add(skull, ...eyes, ...brows, smile, mouth, ...cheeks, ...ears, ...turban, cap, jewel, feather);

  const hands = [-1, 1].map(() => group(ball(0.13, SKIN, 0, 0, 0, 0.7), mesh(new THREE.TorusGeometry(0.1, 0.035, 12, 28), mat(GOLD, 0.3, 0.8), 0, -0.1, 0)));
  hands.forEach((h) => { h.children[1]!.rotation.x = Math.PI / 2; });
  const spices = ['#d8452e', '#58a32f', GOLD].map((c) => ball(0.055, c, 0, 0, 0, 0.4));
  body.add(tail, sash, necklace, head, ...hands, ...spices);
  return { body, tail, rest, head, eyes, brows, smile, mouth, hands, spices };
}

/* ---------- delivery ---------- */

function buildDelivery() {
  const road = mesh(new RoundedBoxGeometry(4.6, 0.04, 0.62, 2, 0.02), mat('#41474c', 0.9), 0, 0.02);
  const dashes = Array.from({ length: 8 }, (_, i) => mesh(new THREE.BoxGeometry(0.26, 0.01, 0.04), mat('#f4efdf'), -1.95 + i * 0.56, 0.05));
  const house = (x: number, wall: string, roof: string) => {
    const top = mesh(new THREE.ConeGeometry(0.42, 0.3, 4), mat(roof), 0, 0.65);
    top.rotation.y = Math.PI / 4;
    const g = group(mesh(new RoundedBoxGeometry(0.52, 0.5, 0.46, 2, 0.03), mat(wall), 0, 0.25), top, mesh(new THREE.BoxGeometry(0.14, 0.26, 0.02), mat('#5c3420'), 0, 0.13, 0.235));
    g.position.set(x, 0, -0.55);
    return g;
  };
  const wheels = [-0.2, 0.22].map((x) => {
    const w = mesh(new THREE.TorusGeometry(0.085, 0.035, 12, 26), mat('#202326', 0.8), x, 0.12, 0);
    return w.add(mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.05, 6), mat(STEEL, 0.3, 0.9)).rotateX(Math.PI / 2)) as THREE.Mesh;
  });
  const shield = mesh(new RoundedBoxGeometry(0.05, 0.3, 0.17, 2, 0.02), mat('#27b5a8', 0.35), 0.2, 0.32);
  shield.rotation.z = 0.25;
  const bar = mesh(new THREE.CapsuleGeometry(0.015, 0.22, 6, 10), mat('#202326'), 0.15, 0.48);
  bar.rotation.x = Math.PI / 2;
  const scooter = group(
    ...wheels, shield, bar, mesh(new RoundedBoxGeometry(0.4, 0.06, 0.15, 2, 0.02), mat('#27b5a8', 0.35), 0, 0.17), mesh(new RoundedBoxGeometry(0.24, 0.16, 0.16, 2, 0.05), mat('#27b5a8', 0.35), -0.13, 0.25),
    mesh(new RoundedBoxGeometry(0.22, 0.22, 0.24, 2, 0.02), mat(PINK), -0.3, 0.45), mesh(new THREE.CapsuleGeometry(0.07, 0.15, 8, 16), mat(GOLD), -0.08, 0.46), ball(0.09, '#f7f3e4', -0.06, 0.66, 0, 0.3),
  );
  scooter.position.y = 0.04;
  const all = group(road, ...dashes, house(-1.95, '#f7d9a1', '#c2185b'), house(1.95, '#e9f0ee', '#0e6b6b'), scooter);
  all.visible = false;
  return { all, scooter, wheels };
}
const TRAVEL: Record<OrderStatus, number> = { PLACED: 0, ACCEPTED: 0.03, PREPARING: 0.08, OUT_FOR_DELIVERY: 0.82, DELIVERED: 1, CANCELLED: 0 };

/* ---------- stage ---------- */

export function createStage(host: HTMLElement): Stage {
  // Throws when WebGL is unavailable; the caller keeps the page usable without it.
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
  renderer.shadowMap.enabled = true;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const environment = pmrem.fromScene(new RoomEnvironment(), 0.04);
  scene.environment = environment.texture;
  scene.environmentIntensity = 0.55;
  const sun = new THREE.DirectionalLight('#fff1d8', 2.6);
  sun.position.set(-3, 6, 5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.radius = 5;
  Object.assign(sun.shadow.camera, { left: -5, right: 5, top: 5, bottom: -2 });
  scene.add(sun);
  const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 40);

  const counter = group(
    mesh(new RoundedBoxGeometry(16, 0.3, 3.4, 3, 0.08), mat('#f3ead7', 0.55), 0, -0.15, 0.6), mesh(new THREE.BoxGeometry(16, 3, 3.1), mat('#0a5557', 0.8), 0, -1.8, 0.6),
  );
  scene.add(counter);
  const performer = new THREE.Group();
  const g = buildGenie();
  g.body.position.y = 0.86;
  performer.add(buildTiffin(), g.body);
  scene.add(performer);
  const table = new THREE.Group();
  const delivery = buildDelivery();
  scene.add(table, delivery.all);

  const still = window.matchMedia('(prefers-reduced-motion: reduce)');
  const look = new THREE.Vector2();
  const shown = new Map<string, THREE.Group>();
  let state: StageState = { mood: 'idle', dishes: [], order: null };
  let halfWidth = 2;
  const free = { x: 0, width: 3 };
  let waveUntil = 0;
  let travel = 0;
  let visible = true;
  let frame = 0;
  let last = 0;
  let time = 1;
  const pose = { handL: new THREE.Vector3(-0.72, 0.8, 0.2), handR: new THREE.Vector3(0.72, 0.8, 0.2), tilt: 0, open: 0, brow: 0, hop: 0 };

  const disposeTree = (root: THREE.Object3D) => root.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      (o.geometry as THREE.BufferGeometry).dispose();
      (o.material as THREE.Material).dispose();
    }
  });

  function layout() {
    const { clientWidth: w, clientHeight: h } = host;
    if (!w || !h) return;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.position.set(0, 3.3, 9.4);
    camera.lookAt(0, 1.32, 0);
    camera.updateProjectionMatrix();
    halfWidth = Math.tan((14 * Math.PI) / 180) * 9.4 * camera.aspect;
    // The speech bubble sits on the left, so the genie stands on the right.
    performer.position.x = Math.min(halfWidth * 0.46, halfWidth - 1.6);
    // Dishes and the road use the free counter to the genie's left.
    const right = performer.position.x - 0.5;
    free.width = right + halfWidth * 0.86;
    free.x = right - free.width / 2;
    delivery.all.scale.setScalar(Math.min(1.15, free.width / 4.7));
    delivery.all.position.set(free.x, 0, 1.25);
    placeDishes();
    draw(0);
  }

  function placeDishes() {
    const list = state.dishes.slice(0, 5);
    const step = Math.min(1.1, free.width / Math.max(1, list.length));
    list.forEach((d, i) => shown.get(d.id)?.position.set((i - (list.length - 1) / 2) * step + free.x, 0, 1.25));
  }

  function draw(dt: number) {
    const t = time;
    const ease = still.matches || dt === 0 ? 1 : 1 - Math.exp(-dt * 7);
    const waving = t < waveUntil;
    const mood = state.mood;

    // Steam-like sway, strongest mid-tail, still where it meets the tiffin.
    const p = g.tail.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i += 1) {
      const y = g.rest[i * 3 + 1]!;
      p.setX(i, g.rest[i * 3]! + Math.sin(t * 1.9 + y * 4) * 0.13 * y * Math.max(0, 1 - y));
    }
    p.needsUpdate = true;

    const L = new THREE.Vector3(-0.72, 0.82 + Math.sin(t * 2) * 0.04, 0.22);
    const R = new THREE.Vector3(0.72, 0.82 + Math.sin(t * 2 + 1) * 0.04, 0.22);
    let [tilt, open, brow, hop] = [Math.sin(t * 0.8) * 0.04, 0, 0, 0];
    if (mood === 'thinking') { R.set(0.24, 1.2, 0.5); tilt = 0.16; brow = 0.05; }
    if (mood === 'talking') { open = 0.35 + 0.65 * Math.abs(Math.sin(t * 9) * Math.sin(t * 5.3)); R.set(0.8, 1.05 + Math.sin(t * 4) * 0.12, 0.35); }
    if (mood === 'happy') { L.set(-0.72, 1.75 + Math.sin(t * 8) * 0.1, 0.1); R.set(0.72, 1.75 - Math.sin(t * 8) * 0.1, 0.1); open = 0.7; hop = Math.abs(Math.sin(t * 5)) * 0.12; brow = 0.05; }
    if (mood === 'worried') { L.set(-0.42, 0.95, 0.5); R.set(0.42, 0.95, 0.5); tilt = -0.1; brow = -0.03; }
    if (mood === 'listening') { R.set(0.62, 1.68, 0.12); tilt = -0.2; brow = 0.05; }
    if (waving) R.set(0.82 + Math.sin(t * 11) * 0.12, 1.75, 0.2);
    pose.handL.lerp(L, ease);
    pose.handR.lerp(R, ease);
    pose.tilt += (tilt - pose.tilt) * ease;
    pose.open += (open - pose.open) * (dt === 0 ? 1 : Math.min(1, ease * 2.5));
    pose.brow += (brow - pose.brow) * ease;
    pose.hop += (hop - pose.hop) * ease;

    g.hands[0]!.position.copy(pose.handL);
    g.hands[1]!.position.copy(pose.handR);
    g.body.position.y = 0.86 + Math.sin(t * 1.6) * 0.035 + pose.hop;
    g.head.rotation.set((mood === 'thinking' ? -0.18 : 0) + look.y * 0.14, -0.2 + look.x * 0.4, pose.tilt);
    const blink = t % 3.7 < 0.12 ? 0.1 : 1.35;
    g.eyes.forEach((e, i) => { e.scale.y = blink; e.position.x = (i ? 0.15 : -0.15) + look.x * 0.025; e.position.y = 0.05 - look.y * 0.02 + (mood === 'thinking' ? 0.03 : 0); });
    g.brows.forEach((b, i) => { b.position.y = 0.2 + pose.brow; b.rotation.z = Math.PI / 2 + (i ? -1 : 1) * (mood === 'worried' ? -0.35 : 0.15); });
    g.smile.rotation.z = mood === 'worried' ? 0 : Math.PI;
    g.smile.position.y = mood === 'worried' ? -0.21 : -0.13;
    g.smile.visible = pose.open < 0.15;
    g.mouth.visible = !g.smile.visible;
    g.mouth.scale.set(1.1, Math.max(0.15, pose.open), 0.6);
    g.spices.forEach((s, i) => {
      const a = t * 2.6 + (i * Math.PI * 2) / 3;
      s.visible = mood === 'thinking';
      s.position.set(Math.cos(a) * 0.72, 2.3 + Math.sin(a * 2) * 0.05, Math.sin(a) * 0.5);
    });

    for (const [id, model] of shown) {
      const wanted = state.dishes.slice(0, 5).some((d) => d.id === id) && !delivery.all.visible ? 1 : 0;
      const s = model.scale.x + (wanted - model.scale.x) * ease;
      model.scale.setScalar(Math.max(0.0001, s));
      model.rotation.y += dt * 0.35;
      if (!wanted && s < 0.02) { table.remove(model); disposeTree(model); shown.delete(id); }
    }
    if (state.order) {
      const goal = TRAVEL[state.order];
      const before = travel;
      if (still.matches || dt === 0) travel = goal;
      else travel += state.order === 'OUT_FOR_DELIVERY' ? Math.min(goal - travel, dt * 0.018) : (goal - travel) * Math.min(1, dt * 1.5);
      delivery.scooter.position.x = -1.45 + travel * 2.9;
      delivery.scooter.position.y = 0.04 + (Math.abs(travel - before) > 0.00005 ? Math.abs(Math.sin(t * 14)) * 0.012 : 0);
      delivery.wheels.forEach((w) => { w.rotation.z -= (travel - before) * 34; });
    }
    renderer.render(scene, camera);
  }

  const loop = (now: number) => {
    frame = requestAnimationFrame(loop);
    // 40 fps is smooth enough here and spares phone batteries.
    if (!visible || document.hidden || now - last < 24) return;
    const dt = Math.min(0.06, (now - last) / 1000);
    last = now;
    time += dt;
    draw(dt);
  };
  const start = () => {
    cancelAnimationFrame(frame);
    if (still.matches) draw(0);
    else frame = requestAnimationFrame(loop);
  };
  const follow = (e: PointerEvent) => {
    const box = host.getBoundingClientRect();
    look.set(THREE.MathUtils.clamp((e.clientX - box.left - box.width * 0.72) / 500, -1, 1), THREE.MathUtils.clamp((e.clientY - box.top - box.height * 0.4) / 400, -1, 1));
  };
  const size = new ResizeObserver(layout);
  size.observe(host);
  const sight = new IntersectionObserver(([entry]) => { visible = entry?.isIntersecting ?? true; });
  sight.observe(host);
  window.addEventListener('pointermove', follow, { passive: true });
  still.addEventListener('change', start);
  layout();
  start();

  return {
    update(next) {
      const wasDriving = state.order !== null;
      state = next;
      delivery.all.visible = next.order !== null;
      if (next.order && !wasDriving) travel = TRAVEL[next.order] === 1 ? 1 : 0;
      if (!next.order) {
        for (const d of next.dishes.slice(0, 5)) {
          if (shown.has(d.id)) continue;
          const model = dishModel(d.name);
          model.scale.setScalar(0.0001);
          shown.set(d.id, model);
          table.add(model);
        }
      }
      placeDishes();
      if (still.matches) draw(0);
    },
    wave() { waveUntil = time + 1.8; },
    dispose() {
      cancelAnimationFrame(frame);
      size.disconnect();
      sight.disconnect();
      window.removeEventListener('pointermove', follow);
      still.removeEventListener('change', start);
      disposeTree(scene);
      environment.dispose();
      pmrem.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    },
  };
}
