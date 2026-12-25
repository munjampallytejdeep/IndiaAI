/**
 * The tracking map. Direction and distance between the two pins come from the order's real
 * coordinates. Streets and buildings are illustrated, because no map service is contacted.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { OrderStatus } from '@twiggy/contracts';
import { copies, discard, fuse, group, mat, mesh, paint, puff, random, steam, v3 } from './kit.ts';

export interface Trip {
  id: string;
  name: string;
  from: { lat: number; lng: number };
  to: { lat: number; lng: number };
  status: OrderStatus;
  /** 0 at the restaurant, 1 at the door, on the order clock. */
  progress: () => number;
}
/** The part of the page not covered by panels, in CSS pixels. */
export interface Area { x: number; y: number; w: number; h: number }
export type View = 'route' | 'rider' | 'free';

const G = 2.4; // Street spacing.
const N = 8; // Streets on each side of the centre.
const ROAD = 0.62;
const LENGTH = 12; // Drawn length of every trip, whatever its real distance.

/* ---------- painted surfaces ---------- */

const streets = () => paint(512, 512, (c) => {
  const r = random('street');
  const px = 512 / G;
  c.fillStyle = '#4a4f55';
  c.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 2600; i += 1) {
    c.fillStyle = r() > 0.5 ? 'rgba(255,255,255,.035)' : 'rgba(0,0,0,.06)';
    c.fillRect(r() * 512, r() * 512, 2 + r() * 4, 2 + r() * 4);
  }
  const half = (ROAD / 2) * px;
  for (const turn of [0, 1]) {
    c.save();
    c.translate(256, 256);
    c.rotate((turn * Math.PI) / 2);
    c.fillStyle = 'rgba(255,238,190,.8)';
    for (let d = half + 34; d < 256; d += 34) for (const s of [-1, 1]) c.fillRect(s * d - 9, -2, 18, 4);
    c.fillStyle = 'rgba(240,240,236,.72)';
    for (const s of [-1, 1]) for (let k = -half + 7; k < half - 6; k += 17) c.fillRect(s * (half + 13) - 9, k, 18, 9);
    c.restore();
  }
}, { repeat: [N * 2 + 1, N * 2 + 1] });

/** Painted twice with the same random numbers: walls, then only the light from lit windows. */
const facade = (glow: boolean) => paint(512, 512, (c) => {
  const r = random('facade');
  c.fillStyle = glow ? '#000000' : '#ffffff';
  c.fillRect(0, 0, 512, 512);
  for (let y = 0; y < 4; y += 1) for (let x = 0; x < 4; x += 1) {
    const [a, b] = [x * 128, y * 128];
    const lit = r() > 0.52;
    if (glow) {
      if (lit) { c.fillStyle = r() > 0.25 ? '#ffb14a' : '#ffe2a6'; c.fillRect(a + 32, b + 26, 30, 66); c.fillRect(a + 66, b + 26, 30, 66); } else r();
      for (let k = 0; k < 5; k += 1) r();
      continue;
    }
    r();
    c.fillStyle = 'rgba(0,0,0,.16)';
    c.fillRect(a, b + 121, 128, 7);
    c.fillStyle = '#e9e2d4';
    c.fillRect(a + 26, b + 20, 76, 78);
    const pane = c.createLinearGradient(a, b + 24, a + 60, b + 94);
    pane.addColorStop(0, lit ? '#ffdf94' : '#6f8fa3');
    pane.addColorStop(1, lit ? '#e8a94a' : '#22343f');
    c.fillStyle = pane;
    c.fillRect(a + 32, b + 26, 64, 66);
    c.fillStyle = '#e9e2d4';
    c.fillRect(a + 62, b + 26, 4, 66);
    const [curtain, tint, wide, sill, cooler] = [r(), r(), r(), r(), r()];
    if (curtain > 0.55 && !lit) {
      c.fillStyle = ['rgba(176,60,50,.75)', 'rgba(40,110,110,.75)', 'rgba(214,150,40,.75)'][Math.floor(tint * 3)]!;
      c.fillRect(a + 32, b + 26, 14 + wide * 14, 66);
    }
    c.fillStyle = sill > 0.6 ? '#5b5148' : 'rgba(0,0,0,.22)';
    c.fillRect(a + 18, b + 100, 92, 6);
    if (cooler > 0.72) { c.fillStyle = '#f2f2ee'; c.fillRect(a + 100, b + 60, 24, 20); c.fillStyle = '#77807f'; c.fillRect(a + 104, b + 64, 12, 12); }
  }
});
const board = (text: string) => paint(512, 96, (c) => {
  c.fillStyle = '#8f0f3f';
  c.fillRect(0, 0, 512, 96);
  c.strokeStyle = '#f2b43c';
  c.lineWidth = 6;
  c.strokeRect(6, 6, 500, 84);
  c.fillStyle = '#fff3d3';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.font = '700 46px "Baloo 2", sans-serif';
  c.fillText(text, 256, 52, 470);
});
const stripes = () => paint(256, 32, (c) => {
  for (let i = 0; i < 8; i += 1) { c.fillStyle = i % 2 ? '#fff6e4' : '#c2185b'; c.fillRect(i * 32, 0, 32, 32); }
});

/* ---------- landmarks and vehicles ---------- */

function restaurant(name: string) {
  const awning = mesh(new THREE.BoxGeometry(0.96, 0.02, 0.26), mat('#ffffff', 0.7, 0, { map: stripes() }), 0, 0.36, 0.5);
  awning.rotation.x = 0.42;
  const sign = mesh(new RoundedBoxGeometry(0.94, 0.19, 0.04, 2, 0.012), mat('#8f0f3f'), 0, 0.54, 0.42);
  const face = mesh(new THREE.PlaneGeometry(0.92, 0.17), mat('#ffffff', 0.5, 0, { map: board(name) }), 0, 0.54, 0.443);
  return group(
    mesh(new RoundedBoxGeometry(0.98, 0.72, 0.82, 3, 0.02), mat('#f2dcae', 0.8), 0, 0.36), mesh(new RoundedBoxGeometry(1.04, 0.05, 0.88, 2, 0.015), mat('#a8642f', 0.7), 0, 0.735),
    mesh(new THREE.BoxGeometry(0.42, 0.27, 0.01), mat('#ffcf7a', 0.3, 0, { emissive: '#ff9d2e', emissiveIntensity: 0.55 }), -0.2, 0.17, 0.413), mesh(new THREE.BoxGeometry(0.2, 0.31, 0.012), mat('#5a2c16'), 0.27, 0.155, 0.413),
    mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.26, 16), mat('#b9bec0', 0.3, 0.9), 0.32, 0.86, -0.2), awning, sign, face,
  );
}
function home() {
  const roof = mesh(new THREE.ConeGeometry(0.74, 0.34, 4), mat('#a9452a', 0.8), 0, 0.83);
  roof.rotation.y = Math.PI / 4;
  roof.scale.z = 0.9;
  const pane = () => mat('#ffdc96', 0.3, 0, { emissive: '#ffb347', emissiveIntensity: 0.6 });
  return group(
    mesh(new RoundedBoxGeometry(0.9, 0.66, 0.78, 3, 0.02), mat('#dcebe4', 0.8), 0, 0.33), roof, mesh(new THREE.BoxGeometry(0.19, 0.32, 0.02), mat('#0e6b6b'), 0, 0.16, 0.395), mesh(new RoundedBoxGeometry(0.34, 0.03, 0.16, 2, 0.01), mat('#a9452a'), 0, 0.36, 0.45),
    ...[-0.28, 0.28].map((x) => mesh(new THREE.BoxGeometry(0.17, 0.17, 0.02), pane(), x, 0.24, 0.392)), ...[-0.24, 0.24].map((x) => mesh(new THREE.BoxGeometry(0.2, 0.15, 0.02), pane(), x, 0.51, 0.392)),
  );
}
const wheel = (r: number, x: number, z: number): Parameters<typeof fuse>[0][number] => [new THREE.CylinderGeometry(r, r, 0.035, 18).rotateX(Math.PI / 2), '#17191b', x, r, z];
/** Vehicles face +x. */
const autoRickshaw = () => fuse([
  [new RoundedBoxGeometry(0.34, 0.1, 0.18, 2, 0.03), '#1d7a3c', -0.01, 0.1, 0], [new RoundedBoxGeometry(0.27, 0.045, 0.19, 2, 0.02), '#f4c20d', -0.03, 0.265, 0], [new RoundedBoxGeometry(0.05, 0.13, 0.17, 2, 0.015), '#f4c20d', -0.145, 0.19, 0],
  [new THREE.BoxGeometry(0.015, 0.12, 0.15), '#31424b', 0.1, 0.195, 0, 0.18], [new RoundedBoxGeometry(0.07, 0.09, 0.1, 2, 0.03), '#f4c20d', 0.165, 0.11, 0], wheel(0.042, 0.15, 0), wheel(0.042, -0.11, 0.085), wheel(0.042, -0.11, -0.085),
]);
const car = () => fuse([
  [new RoundedBoxGeometry(0.42, 0.085, 0.19, 3, 0.035), '#ffffff', 0, 0.088, 0], [new RoundedBoxGeometry(0.23, 0.08, 0.165, 3, 0.03), '#2a3942', -0.02, 0.15, 0], [new RoundedBoxGeometry(0.19, 0.014, 0.15, 2, 0.005), '#ffffff', -0.02, 0.192, 0],
  ...[0.13, -0.13].flatMap((x) => [wheel(0.04, x, 0.085), wheel(0.04, x, -0.085)]),
]);
function rider() {
  const paintwork = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.38, clearcoat: 0.7 });
  const teal = '#12a08f';
  const body = mesh(fuse([
    [new RoundedBoxGeometry(0.3, 0.035, 0.13, 3, 0.015), teal, 0.02, 0.12, 0], [new RoundedBoxGeometry(0.24, 0.13, 0.14, 4, 0.05), teal, -0.13, 0.19, 0], [new RoundedBoxGeometry(0.2, 0.035, 0.12, 3, 0.017), '#2a211d', -0.1, 0.265, 0],
    [new RoundedBoxGeometry(0.035, 0.27, 0.15, 3, 0.017), teal, 0.17, 0.23, 0, 0.28], [new THREE.CapsuleGeometry(0.01, 0.2, 4, 10).rotateX(Math.PI / 2), '#17191b', 0.125, 0.385, 0], [new THREE.SphereGeometry(0.03, 16, 12), '#fff3c9', 0.165, 0.35, 0],
    [new THREE.CapsuleGeometry(0.062, 0.13, 6, 16), '#c2185b', -0.08, 0.38, 0, -0.12], [new THREE.CapsuleGeometry(0.03, 0.13, 5, 12).rotateZ(1.35), '#26384c', 0, 0.28, 0.05], [new THREE.CapsuleGeometry(0.03, 0.13, 5, 12).rotateZ(1.35), '#26384c', 0, 0.28, -0.05],
    [new THREE.CapsuleGeometry(0.026, 0.11, 5, 12), '#26384c', 0.075, 0.2, 0.05], [new THREE.CapsuleGeometry(0.026, 0.11, 5, 12), '#26384c', 0.075, 0.2, -0.05],
    [new THREE.CapsuleGeometry(0.02, 0.14, 5, 12).rotateZ(1.25), '#a10f49', 0.03, 0.405, 0.075], [new THREE.CapsuleGeometry(0.02, 0.14, 5, 12).rotateZ(1.25), '#a10f49', 0.03, 0.405, -0.075],
    [new THREE.SphereGeometry(0.068, 24, 18), '#ffc233', -0.055, 0.55, 0], [new THREE.SphereGeometry(0.056, 20, 14), '#1a2328', -0.028, 0.54, 0],
    [new RoundedBoxGeometry(0.19, 0.2, 0.2, 3, 0.02), '#c2185b', -0.26, 0.37, 0], [new RoundedBoxGeometry(0.2, 0.025, 0.21, 2, 0.01), '#ffc233', -0.26, 0.41, 0],
  ]), paintwork);
  const wheels = [0.19, -0.18].map((x) => mesh(fuse([[new THREE.TorusGeometry(0.055, 0.022, 12, 28), '#17191b', 0, 0, 0], [new THREE.CylinderGeometry(0.028, 0.028, 0.03, 6).rotateX(Math.PI / 2), '#c9ced0', 0, 0, 0]]), paintwork, x, 0.075));
  return { root: group(body, ...wheels), wheels };
}

/* ---------- route ---------- */

interface Cell { x: number; z: number }
/** Follow the street grid in a few long runs, like a real ride. */
function plan(trip: Trip): { cells: Cell[]; heading: THREE.Vector3 } {
  const east = (trip.to.lng - trip.from.lng) * Math.cos((trip.from.lat * Math.PI) / 180);
  const north = trip.to.lat - trip.from.lat;
  const size = Math.hypot(east, north);
  const d = size < 1e-6 ? { x: 1, z: 0 } : { x: east / size, z: -north / size };
  const end = { x: Math.round((d.x * LENGTH) / 2 / G), z: Math.round((d.z * LENGTH) / 2 / G) };
  const at = { x: -end.x, z: -end.z };
  const cells = [{ ...at }];
  const r = random(trip.id);
  let along: 'x' | 'z' = Math.abs(d.x) > Math.abs(d.z) ? 'x' : 'z';
  while (at.x !== end.x || at.z !== end.z) {
    if (at[along] === end[along]) along = along === 'x' ? 'z' : 'x';
    const left = end[along] - at[along];
    at[along] += Math.sign(left) * Math.min(Math.abs(left), 1 + Math.floor(r() * 2.4));
    cells.push({ ...at });
    along = along === 'x' ? 'z' : 'x';
  }
  return { cells, heading: v3(d.x, 0, d.z) };
}
function path(cells: Cell[]) {
  const corners = cells.map((c) => v3(c.x * G, 0, c.z * G));
  const line: THREE.Vector3[] = [corners[0]!];
  for (let i = 1; i < corners.length; i += 1) {
    const [a, b, c] = [corners[i - 1]!, corners[i]!, corners[i + 1]];
    const before = b.clone().sub(a).normalize();
    const end = c ? b.clone().addScaledVector(before, -0.3) : b;
    const start = line.at(-1)!.clone();
    const steps = Math.max(1, Math.ceil(start.distanceTo(end) / 0.12));
    for (let k = 1; k <= steps; k += 1) line.push(start.clone().lerp(end, k / steps));
    if (c) {
      const after = b.clone().addScaledVector(c.clone().sub(b).normalize(), 0.3);
      const bend = new THREE.QuadraticBezierCurve3(end, b, after);
      if (after.distanceTo(end) > 0.65 - 0.1) continue;
      for (let k = 1; k <= 5; k += 1) line.push(bend.getPoint(k / 5));
    }
  }
  const marks = [0];
  for (let i = 1; i < line.length; i += 1) marks.push(marks[i - 1]! + line[i]!.distanceTo(line[i - 1]!));
  const total = marks.at(-1)!;
  const at = (t: number) => {
    const s = THREE.MathUtils.clamp(t, 0, 1) * total;
    let i = marks.findIndex((m) => m >= s);
    i = Math.max(1, i < 0 ? marks.length - 1 : i);
    const point = line[i - 1]!.clone().lerp(line[i]!, (s - marks[i - 1]!) / (marks[i]! - marks[i - 1]! || 1));
    return { point, dir: line[i]!.clone().sub(line[i - 1]!).normalize() };
  };
  return { line, total, at };
}
function ribbon(line: THREE.Vector3[], width: number, y: number, material: THREE.Material) {
  const position: number[] = [];
  const index: number[] = [];
  line.forEach((p, i) => {
    const d = line[Math.min(i + 1, line.length - 1)]!.clone().sub(line[Math.max(0, i - 1)]!).normalize();
    for (const s of [-1, 1]) position.push(p.x - d.z * s * width, y, p.z + d.x * s * width);
    if (i) index.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2, i * 2 - 1, i * 2 + 1);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, material);
  m.frustumCulled = false;
  return m;
}

/* ---------- city ---------- */

const WALLS = ['#f3e3c3', '#eebf9a', '#cfe0d4', '#bcd3df', '#f7f2e8', '#dfa184', '#ead08f', '#d9c9dd', '#e9d9c6'];

export function createCity(first: Trip, host: HTMLElement, canvas: HTMLCanvasElement, environment: THREE.Texture, onView: (v: View) => void) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#101c56');
  const fog = new THREE.Fog('#101c56', 17, 34);
  scene.fog = fog;
  scene.environment = environment;
  scene.environmentIntensity = 0.16;
  const sun = new THREE.DirectionalLight('#a9bcff', 1.7);
  sun.position.set(-11, 17, 9);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -17, right: 17, top: 17, bottom: -17, near: 1, far: 50 });
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.02;
  // Buildings do not move, so one shadow pass is enough.
  sun.shadow.autoUpdate = false;
  sun.shadow.needsUpdate = true;
  scene.add(sun, new THREE.HemisphereLight('#6f8cff', '#4a2f55', 1.0));

  const { cells, heading } = plan(first);
  const route = path(cells);
  const r = random(`city ${first.id}`);
  const near = (x: number, z: number, d: number) => route.line.some((p) => Math.abs(p.x - x) < d && Math.abs(p.z - z) < d);

  const size = (N * 2 + 1) * G;
  const ground = mesh(new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2), mat('#ffffff', 0.95, 0, { map: streets() }));
  ground.castShadow = false;
  scene.add(ground);

  const [startCell, endCell] = [cells[0]!, cells.at(-1)!];
  // Landmarks stand on the block corner behind their crossing, where the camera sees their front.
  const lot = ROAD / 2 + 0.47;
  const places = [startCell, endCell].map((c) => v3(c.x * G - lot, 0.05, c.z * G - lot));
  const blocks: { x: number; z: number; park: boolean }[] = [];
  const houses: { x: number; z: number; floors: number }[] = [];
  const trees: [number, number, number][] = [];
  for (let i = -N; i < N; i += 1) for (let j = -N; j < N; j += 1) {
    const [x, z] = [(i + 0.5) * G, (j + 0.5) * G];
    const special = places.some((p) => Math.abs(p.x - x) < G / 2 && Math.abs(p.z - z) < G / 2);
    const park = !special && r() < 0.13;
    blocks.push({ x, z, park });
    if (park) { for (let k = 0; k < 11; k += 1) trees.push([x + (r() - 0.5) * 1.45, z + (r() - 0.5) * 1.45, 0.8 + r() * 0.6]); continue; }
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const [hx, hz] = [x + sx * 0.42, z + sz * 0.42];
      // The two landmark blocks stay open, so nothing hides them.
      if (special) { if (!places.some((p) => Math.abs(p.x - hx) < 0.9 && Math.abs(p.z - hz) < 0.9)) trees.push([hx, hz, 0.8]); continue; }
      if (r() < 0.1) { trees.push([hx, hz, 1.1]); continue; }
      const tall = r();
      houses.push({ x: hx, z: hz, floors: near(hx, hz, 1.6) ? 2 : near(hx, hz, 3) ? (tall > 0.5 ? 3 : 2) : tall > 0.94 ? 9 : tall > 0.6 ? 5 : tall > 0.25 ? 3 : 2 });
    }
    for (const s of [-1, 1]) if (r() > 0.35) trees.push([x + s * 0.82, z + (r() - 0.5) * 1.3, 0.62], [x + (r() - 0.5) * 1.3, z + s * 0.82, 0.62]);
  }
  scene.add(copies(blocks.length, new RoundedBoxGeometry(G - ROAD, 0.05, G - ROAD, 2, 0.02), mat('#ffffff', 0.95), (o, i) => {
    o.position.set(blocks[i]!.x, 0.025, blocks[i]!.z);
    return blocks[i]!.park ? '#7fae5a' : '#cfc8bb';
  }));
  const ponds = blocks.filter((b, i) => b.park && i % 3 === 0);
  if (ponds.length) scene.add(copies(ponds.length, new THREE.CylinderGeometry(0.46, 0.46, 0.012, 40), mat('#4d9fb8', 0.08, 0.2), (o, i) => { o.position.set(ponds[i]!.x, 0.054, ponds[i]!.z); o.scale.z = 0.7; }));

  const front = facade(false);
  const lights = facade(true);
  // Street lamps: a bulb and a pool of light at every block corner.
  const corners = blocks.flatMap((b) => [[b.x - 0.82, b.z + 0.82], [b.x + 0.82, b.z - 0.82]] as const);
  const pools = copies(corners.length, new THREE.PlaneGeometry(1.5, 1.5).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: puff(), color: '#ff9f3a', transparent: true, opacity: 0.42, depthWrite: false, blending: THREE.AdditiveBlending }), (o, i) => { o.position.set(corners[i]![0], 0.056, corners[i]![1]); });
  pools.castShadow = false;
  pools.receiveShadow = false;
  scene.add(pools, copies(corners.length, new THREE.SphereGeometry(0.026, 8, 6), new THREE.MeshBasicMaterial({ color: '#ffe3a8' }), (o, i) => { o.position.set(corners[i]![0], 0.42, corners[i]![1]); }), copies(corners.length, new THREE.CylinderGeometry(0.008, 0.012, 0.38, 6), mat('#2a3050', 0.6), (o, i) => { o.position.set(corners[i]![0], 0.23, corners[i]![1]); }));
  const floor = 0.2;
  for (const floors of [2, 3, 5, 9]) {
    const list = houses.filter((h) => h.floors === floors);
    if (!list.length) continue;
    const box = new THREE.BoxGeometry(0.76, floors * floor, 0.76);
    const uv = box.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i += 1) uv.setXY(i, uv.getX(i) * 0.75, (uv.getY(i) * floors) / 4);
    const wall = mat('#ffffff', 0.85, 0, { map: front, emissive: '#ffffff', emissiveMap: lights, emissiveIntensity: 0.95 });
    const roof = mat('#d8d0c2', 0.95);
    scene.add(copies(list.length, box, [wall, wall, roof, roof, wall, wall], (o, i) => {
      o.position.set(list[i]!.x, 0.05 + (floors * floor) / 2, list[i]!.z);
      o.scale.set(0.86 + r() * 0.16, 1, 0.86 + r() * 0.16);
      return WALLS[Math.floor(r() * WALLS.length)];
    }));
    // Parapets and the black water tanks found on most Indian roofs.
    scene.add(copies(list.length, new THREE.BoxGeometry(0.3, 0.14, 0.24), mat('#e8dfcf', 0.9), (o, i) => { o.position.set(list[i]!.x - 0.16, 0.05 + floors * floor + 0.07, list[i]!.z - 0.18); }));
    scene.add(copies(list.length, new THREE.CylinderGeometry(0.065, 0.065, 0.13, 16), mat('#22262a', 0.45), (o, i) => {
      o.position.set(list[i]!.x + 0.18, 0.05 + floors * floor + 0.065, list[i]!.z + (r() - 0.5) * 0.4);
      if (r() < 0.35) o.scale.setScalar(0.001);
    }));
  }
  scene.add(copies(trees.length, new THREE.CylinderGeometry(0.016, 0.024, 0.2, 6), mat('#6b4a2e', 0.9), (o, i) => { const [x, z, s] = trees[i]!; o.position.set(x, 0.05 + 0.1 * s, z); o.scale.setScalar(s); }));
  const leafy = new THREE.IcosahedronGeometry(0.15, 2);
  const lp = leafy.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < lp.count; i += 1) { const k = 1 + 0.14 * Math.sin(lp.getX(i) * 47 + lp.getY(i) * 61) * Math.cos(lp.getZ(i) * 53); lp.setXYZ(i, lp.getX(i) * k, lp.getY(i) * k, lp.getZ(i) * k); }
  leafy.computeVertexNormals();
  scene.add(copies(trees.length, leafy, mat('#ffffff', 0.9), (o, i) => {
    const [x, z, s] = trees[i]!;
    o.position.set(x, 0.05 + 0.27 * s, z);
    o.scale.set(s, s * (0.9 + r() * 0.4), s);
    o.rotation.y = r() * 6;
    return ['#4f8a3a', '#6ba348', '#3d7334', '#86ad4d'][Math.floor(r() * 4)];
  }));

  /* route, landmarks, rider */
  scene.add(ribbon(route.line, 0.13, 0.012, new THREE.MeshBasicMaterial({ color: '#ffffff' })), ribbon(route.line, 0.095, 0.018, new THREE.MeshBasicMaterial({ color: '#ffb300' })));
  const done = ribbon(route.line, 0.095, 0.024, new THREE.MeshBasicMaterial({ color: '#ff2f78' }));
  scene.add(done);
  // Look so that the trip runs left to right and slightly away from the viewer.
  const forward = v3(heading.z, 0, -heading.x).multiplyScalar(Math.cos(0.42)).addScaledVector(heading, Math.sin(0.42)).normalize();
  const kitchen = restaurant(first.name);
  const house = home();
  for (const landmark of [kitchen, house]) {
    landmark.scale.setScalar(1.3);
    // Face the viewer, squared to the street.
    landmark.rotation.y = Math.round(Math.atan2(-forward.x, -forward.z) / (Math.PI / 2)) * (Math.PI / 2);
  }
  kitchen.position.copy(places[0]!);
  house.position.copy(places[1]!);
  const smoke = steam(6, 1.1, 0.16, 0.55);
  smoke.root.position.copy(v3(0.32, 1, -0.2).multiplyScalar(1.3).applyAxisAngle(v3(0, 1, 0), kitchen.rotation.y)).add(places[0]!);
  const scooter = rider();
  scooter.root.scale.setScalar(1.25);
  const shadow = mesh(new THREE.PlaneGeometry(0.75, 0.42).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: puff(), color: '#000000', transparent: true, opacity: 0.5, depthWrite: false }), 0, 0.028);
  const pulse = mesh(new THREE.RingGeometry(0.3, 0.36, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ff2f78', transparent: true, depthWrite: false }), 0, 0.03);
  for (const m of [shadow, pulse]) { m.castShadow = false; m.receiveShadow = false; }
  const beam = mesh(new THREE.PlaneGeometry(1.1, 0.6).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: puff(), color: '#ffe9b0', transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending }), 0.62, 0.034);
  beam.castShadow = false;
  beam.receiveShadow = false;
  scooter.root.add(shadow, beam);
  scene.add(kitchen, house, smoke.root, scooter.root, pulse);

  /* traffic on streets the route does not use */
  const lanes = Array.from({ length: N * 2 - 1 }, (_, i) => i - N + 1).flatMap((k) => (['x', 'z'] as const).map((axis) => ({ k, axis })))
    .filter(({ k, axis }) => !cells.some((c, i) => i > 0 && (axis === 'x' ? c.z === k && cells[i - 1]!.z === k : c.x === k && cells[i - 1]!.x === k)));
  const vehicles = Array.from({ length: lanes.length ? 44 : 0 }, () => ({ ...lanes[Math.floor(r() * lanes.length)]!, way: r() > 0.5 ? 1 : -1, start: r() * size, speed: 0.5 + r() * 0.5 }));
  const fleet = [autoRickshaw(), car()].map((g, kind) => {
    const list = vehicles.filter((_, i) => i % 2 === kind);
    const m = copies(list.length, g, mat('#ffffff', 0.4, 0, { vertexColors: true }), () => (kind ? ['#ffffff', '#d8dde0', '#b9362c', '#3c5f8a'][Math.floor(r() * 4)] : '#ffffff'));
    m.castShadow = false;
    m.frustumCulled = false;
    scene.add(m);
    return { list, m };
  });
  const dummy = new THREE.Object3D();
  const drive = (time: number) => fleet.forEach(({ list, m }) => {
    list.forEach((v, i) => {
      const s = ((((v.start + time * v.speed * v.way) % size) + size) % size) - size / 2;
      const side = v.k * G + 0.15 * v.way * (v.axis === 'x' ? -1 : 1); // India drives on the left.
      if (v.axis === 'x') { dummy.position.set(s, 0.005, side); dummy.rotation.y = v.way > 0 ? 0 : Math.PI; } else { dummy.position.set(side, 0.005, s); dummy.rotation.y = v.way > 0 ? -Math.PI / 2 : Math.PI / 2; }
      dummy.updateMatrix();
      m.setMatrixAt(i, dummy.matrix);
    });
    m.instanceMatrix.needsUpdate = true;
  });

  /* labels: plain text over the canvas */
  const labels = document.createElement('div');
  labels.className = 'pins';
  const pin = (text: string, kind: string) => {
    const el = document.createElement('span');
    el.className = `pin ${kind}`;
    el.textContent = text;
    labels.append(el);
    return el;
  };
  const pins: [HTMLElement, THREE.Vector3][] = [
    [pin(first.name, 'from'), places[0]!.clone().setY(1.45)], [pin('Your address', 'to'), places[1]!.clone().setY(1.45)], [pin('Rider', 'rider'), v3(0, 0, 0)],
  ];
  const compass = pin('N', 'compass');
  host.append(labels);

  /* camera */
  const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 80);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.minDistance = 3.5;
  controls.maxDistance = 26;
  controls.maxPolarAngle = 1.32;
  controls.minPolarAngle = 0.15;
  controls.enabled = true;
  let view: View = 'route';
  let zoom = 1;
  let shown = first.progress();
  let trip = first;
  const setView = (v: View) => { if (v !== 'free') zoom = 1; if (v !== view) { view = v; onView(v); } };
  controls.addEventListener('start', () => setView('free'));
  const ends = places[0]!.distanceTo(places[1]!);
  const wanted = { target: v3(0, 0, 0), position: v3(0, 10, 10) };
  let settled = false;

  const scooterAt = (t: number) => {
    const { point, dir } = route.at(t);
    return { spot: point.add(v3(dir.z, 0, -dir.x).multiplyScalar(0.12)), dir };
  };
  const draw = (time: number, dt: number, still: boolean, area: Area, width: number, height: number) => {
    const ease = still || dt === 0 ? 1 : 1 - Math.exp(-dt * 3);
    const before = shown;
    const goal = trip.progress();
    shown = still || dt === 0 ? goal : shown + (goal - shown) * Math.min(1, dt * 4);
    const { spot, dir } = scooterAt(shown);
    const moving = Math.abs(shown - before) > 1e-5;
    scooter.root.position.copy(spot).setY(moving ? Math.abs(Math.sin(time * 16)) * 0.008 : 0);
    const turn = Math.atan2(-dir.z, dir.x) - scooter.root.rotation.y;
    scooter.root.rotation.y += Math.atan2(Math.sin(turn), Math.cos(turn)) * (still || dt === 0 ? 1 : Math.min(1, dt * 8));
    scooter.wheels.forEach((w) => { w.rotation.z -= ((shown - before) * route.total) / 0.09; });
    const beat = (time * 0.7) % 1;
    pulse.position.set(spot.x, 0.03, spot.z);
    pulse.scale.setScalar(1 + beat * 1.2);
    (pulse.material as THREE.MeshBasicMaterial).opacity = 1 - beat;
    done.geometry.setDrawRange(0, Math.floor(route.line.length * shown) * 6);
    smoke.move(time, trip.status === 'PREPARING' ? 1 : trip.status === 'ACCEPTED' ? 0.35 : 0);
    drive(time);

    // Frame the free area of the page; the picture continues behind the panels.
    camera.setViewOffset(area.w, area.h, -area.x, -area.y, width, height);
    if (view !== 'free') {
      const slope = view === 'rider' ? 0.7 : 0.98;
      const reach = view === 'rider' ? 6.4 : Math.min(25, Math.max((ends * 0.74) / (Math.tan(0.314) * camera.aspect), ends * 0.95 + 1.5));
      wanted.target.copy(view === 'rider' ? spot : places[0]!.clone().add(places[1]!).multiplyScalar(0.5)).addScaledVector(forward, view === 'rider' ? (area.h < 240 ? 0.9 : -0.2) : -0.7);
      wanted.position.copy(wanted.target).addScaledVector(forward, -Math.cos(slope) * reach * zoom).add(v3(0, Math.sin(slope) * reach * zoom, 0));
      const k = settled ? ease : 1;
      controls.target.lerp(wanted.target, k);
      camera.position.lerp(wanted.position, k);
      camera.lookAt(controls.target);
      settled = true;
    } else controls.update(dt);
    // Haze belongs to the far streets, also when a narrow screen makes the camera stand further back.
    fog.near = Math.max(17, camera.position.distanceTo(controls.target) * 1.2);
    fog.far = fog.near + 17;
    camera.updateMatrixWorld();

    pins[2]![1].copy(spot).setY(0.95);
    pins[2]![0].hidden = !(shown > 0.06 && shown < 0.94);
    for (const [el, at] of pins) {
      const q = at.clone().project(camera);
      const half = el.offsetWidth / 2 + 6;
      // Labels stay readable at the edges instead of being cut off.
      const x = THREE.MathUtils.clamp((q.x * 0.5 + 0.5) * width, area.x + half, Math.max(area.x + half, area.x + area.w - half));
      const y = THREE.MathUtils.clamp((0.5 - q.y * 0.5) * height, area.y + 86, area.y + area.h - 6);
      el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
      el.style.visibility = q.z < 1 ? 'visible' : 'hidden';
    }
    const face = camera.getWorldDirection(v3(0, 0, 0));
    compass.style.transform = `translate(${area.x + 14}px, ${area.y + 10}px) rotate(${Math.atan2(-face.x, -face.z)}rad)`;
  };

  return {
    scene, camera, draw,
    id: first.id,
    update(next: Trip) {
      // Follow the rider once they set off, unless the customer is moving the map.
      if (next.status === 'OUT_FOR_DELIVERY' && trip.status !== 'OUT_FOR_DELIVERY' && view === 'route') setView('rider');
      if (next.status === 'DELIVERED' && trip.status !== 'DELIVERED' && view === 'rider') setView('route');
      trip = next;
    },
    look: setView,
    zoom(by: number) {
      if (view === 'free') camera.position.sub(controls.target).multiplyScalar(by).clampLength(controls.minDistance, controls.maxDistance).add(controls.target);
      else zoom = THREE.MathUtils.clamp(zoom * by, 0.45, 1.8);
    },
    dispose() {
      controls.dispose();
      labels.remove();
      discard(scene);
      sun.dispose();
    },
  };
}
