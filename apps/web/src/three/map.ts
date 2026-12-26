/**
 * Live delivery map. Streets, water and parks are real (OpenStreetMap, built into /maps) and the demo
 * rider follows real roads. Buildings are illustrative: they fill the blocks next to those roads.
 * One unit is 100 metres, x points east and z points south.
 */
import * as THREE from 'three';
import { MapControls } from 'three/addons/controls/MapControls.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { OrderStatus } from '@twiggy/contracts';
import { softwareGraphics, copies, discard, fuse, group, mesh, puff, random, v3 } from './kit.ts';

export type View = 'route' | 'rider' | 'free';
interface Point { lat: number; lng: number }
export interface Trip { id: string; name: string; from: Point; to: Point; status: OrderStatus; /** 0 at the restaurant, 1 at the door. */ progress: () => number }
export interface LiveMap { update(trip: Trip): void; look(view: View): void; zoom(by: number): void; dispose(): void }

/** Flat number lists, so a whole city stays small. Roads: class, name, one-way, then point numbers. */
interface CityData { c: [number, number]; b: [number, number, number, number]; n: string[]; p: number[]; r: number[][]; w: number[][]; l: number[][]; g: number[][] }
const M = 0.01;

/* ---------- route on real roads ---------- */

function findRoute(city: CityData, from: [number, number], to: [number, number]): number[] | null {
  const count = city.p.length / 2;
  const [x, y] = [(i: number) => city.p[i * 2]!, (i: number) => city.p[i * 2 + 1]!];
  const nearest = ([a, b]: [number, number]) => {
    let best = 0;
    let gap = Infinity;
    for (let i = 0; i < count; i += 1) { const d = (x(i) - a) ** 2 + (y(i) - b) ** 2; if (d < gap) { gap = d; best = i; } }
    return gap < 2500 ** 2 ? best : -1;
  };
  const [start, end] = [nearest(from), nearest(to)];
  if (start < 0 || end < 0 || start === end) return null;
  // Bigger roads are quicker. A few trips would be cut off by one-way streets, so try again without them.
  for (const strict of [true, false]) {
    const next: [number, number][][] = Array.from({ length: count }, () => []);
    for (const [kind, , oneWay, ...ids] of city.r) {
      const slow = [0.75, 0.85, 1, 1.12][kind! % 4]!;
      for (let k = 1; k < ids.length; k += 1) {
        const [a, b] = [ids[k - 1]!, ids[k]!];
        const cost = Math.hypot(x(a) - x(b), y(a) - y(b)) * slow;
        next[a]!.push([b, cost]);
        if (!strict || !oneWay) next[b]!.push([a, cost]);
      }
    }
    const cost = new Float64Array(count).fill(Infinity);
    const back = new Int32Array(count).fill(-1);
    const heap: [number, number][] = [[0, start]];
    cost[start] = 0;
    while (heap.length) {
      const [d, at] = heap[0]!;
      const tail = heap.pop()!;
      if (heap.length) {
        let i = 0;
        for (;;) {
          let c = i * 2 + 1;
          if (c >= heap.length) break;
          if (c + 1 < heap.length && heap[c + 1]![0] < heap[c]![0]) c += 1;
          if (heap[c]![0] >= tail[0]) break;
          heap[i] = heap[c]!;
          i = c;
        }
        heap[i] = tail;
      }
      if (at === end) break;
      if (d > cost[at]!) continue;
      for (const [to_, w] of next[at]!) {
        const total = d + w;
        if (total >= cost[to_]!) continue;
        cost[to_] = total;
        back[to_] = at;
        let i = heap.push([total, to_]) - 1;
        while (i > 0 && heap[(i - 1) >> 1]![0] > total) { heap[i] = heap[(i - 1) >> 1]!; i = (i - 1) >> 1; }
        heap[i] = [total, to_];
      }
    }
    if (cost[end] === Infinity) continue;
    const ids = [end];
    while (ids[0] !== start) ids.unshift(back[ids[0]!]!);
    return ids;
  }
  return null;
}

function measure(corners: THREE.Vector3[]) {
  const line: THREE.Vector3[] = [corners[0]!];
  for (let i = 1; i < corners.length; i += 1) {
    const steps = Math.max(1, Math.ceil(corners[i - 1]!.distanceTo(corners[i]!) / 0.2));
    for (let k = 1; k <= steps; k += 1) line.push(corners[i - 1]!.clone().lerp(corners[i]!, k / steps));
  }
  const marks = [0];
  for (let i = 1; i < line.length; i += 1) marks.push(marks[i - 1]! + line[i]!.distanceTo(line[i - 1]!));
  const total = marks.at(-1)! || 1;
  const at = (t: number) => {
    const s = THREE.MathUtils.clamp(t, 0, 1) * total;
    let [lo, hi] = [0, marks.length - 1];
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (marks[m]! <= s) lo = m; else hi = m; }
    const point = line[lo]!.clone().lerp(line[hi]!, (s - marks[lo]!) / (marks[hi]! - marks[lo]! || 1));
    const ahead = line[Math.min(line.length - 1, hi + 1)]!.clone().sub(line[Math.max(0, lo - 1)]!);
    return { point, dir: ahead.lengthSq() ? ahead.normalize() : v3(1, 0, 0), index: lo };
  };
  return { line, total, at };
}

/* ---------- lines whose width follows the zoom, as on any web map ---------- */

function strips(lines: THREE.Vector3[][]) {
  const position: number[] = [];
  const side: number[] = [];
  const index: number[] = [];
  for (const line of lines) {
    line.forEach((p, i) => {
      const a = line[Math.max(0, i - 1)]!;
      const b = line[Math.min(line.length - 1, i + 1)]!;
      const [d1, d2] = [p.clone().sub(a), b.clone().sub(p)];
      if (!d1.lengthSq()) d1.copy(d2);
      if (!d2.lengthSq()) d2.copy(d1);
      d1.normalize();
      d2.normalize();
      const d = d1.clone().add(d2).normalize();
      const miter = 1 / Math.max(0.55, d.dot(d1));
      const base = position.length / 3;
      for (const s of [-1, 1]) { position.push(p.x, 0, p.z); side.push(-d.z * s * miter, 0, d.x * s * miter); }
      if (i) index.push(base - 2, base - 1, base, base, base - 1, base + 1);
    });
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('side', new THREE.Float32BufferAttribute(side, 3));
  g.setIndex(index);
  return g;
}
/** Flat layers are painted in order and never fight each other for depth. */
const flat = (color: string, order: number) => {
  const m = new THREE.MeshBasicMaterial({ color, depthWrite: false, depthTest: false, side: THREE.DoubleSide, toneMapped: false });
  return { m, put: (g: THREE.BufferGeometry) => { const o = new THREE.Mesh(g, m); o.renderOrder = order; o.frustumCulled = false; return o; } };
};
function lineLayer(g: THREE.BufferGeometry, color: string, order: number) {
  const width = { value: 0.1 };
  const layer = flat(color, order);
  layer.m.onBeforeCompile = (shader) => {
    shader.uniforms.uWidth = width;
    shader.vertexShader = `attribute vec3 side;\nuniform float uWidth;\n${shader.vertexShader}`.replace('#include <begin_vertex>', 'vec3 transformed = position + side * uWidth;');
  };
  return { object: layer.put(g), width };
}
function shapes(list: number[][], color: string, order: number) {
  const parts = list.map((ring) => {
    const s = new THREE.Shape();
    for (let i = 0; i < ring.length; i += 2) { if (i) s.lineTo(ring[i]! * M, -ring[i + 1]! * M); else s.moveTo(ring[0]! * M, -ring[1]! * M); }
    return s;
  });
  return flat(color, order).put(new THREE.ShapeGeometry(parts).rotateX(-Math.PI / 2));
}

/* ---------- buildings beside the roads near this trip ---------- */

function buildings(city: CityData, line: THREE.Vector3[], seed: string) {
  const CELL = 9; // metres
  const [x0, z0, x1, z1] = city.b;
  const [w, h] = [Math.ceil((x1 - x0) / CELL), Math.ceil((z1 - z0) / CELL)];
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const c = canvas.getContext('2d', { willReadFrequently: true });
  if (!c) return null;
  const near = new Uint8Array(w * h);
  const cell = (x: number, z: number) => Math.floor((z - z0) / CELL) * w + Math.floor((x - x0) / CELL);
  const REACH = Math.ceil(620 / CELL);
  for (let i = 0; i < line.length; i += 8) {
    const [cx, cz] = [Math.floor((line[i]!.x / M - x0) / CELL), Math.floor((line[i]!.z / M - z0) / CELL)];
    for (let b = Math.max(0, cz - REACH); b < Math.min(h, cz + REACH); b += 1) near.fill(1, b * w + Math.max(0, cx - REACH), b * w + Math.min(w, cx + REACH));
  }
  // Everything that must stay open is painted once; a building goes only where nothing was painted.
  c.setTransform(1 / CELL, 0, 0, 1 / CELL, -x0 / CELL, -z0 / CELL);
  const area = (list: number[][], color: string) => { c.fillStyle = color; for (const ring of list) { c.beginPath(); for (let i = 0; i < ring.length; i += 2) c.lineTo(ring[i]!, ring[i + 1]!); c.fill(); } };
  area(city.w, '#fff');
  area(city.l, '#000');
  area(city.g, '#fff');
  c.strokeStyle = '#fff';
  c.lineJoin = 'round';
  for (const [kind, , , ...ids] of city.r) {
    c.lineWidth = [44, 34, 28, 22][kind! % 4]!;
    c.beginPath();
    for (const i of ids) c.lineTo(city.p[i * 2]!, city.p[i * 2 + 1]!);
    c.stroke();
  }
  const pixels = c.getImageData(0, 0, w, h).data;
  const taken = new Uint8Array(w * h);
  for (let i = 0; i < taken.length; i += 1) taken[i] = pixels[i * 4]! > 40 ? 1 : 0;

  const r = random(seed);
  const list: { x: number; z: number; w: number; d: number; h: number; a: number }[] = [];
  for (let row = 0; row < 5; row += 1) for (const [kind, , , ...ids] of city.r) {
    if (list.length > 15000) break;
    for (let k = 1; k < ids.length; k += 1) {
      const [ax, az, bx, bz] = [city.p[ids[k - 1]! * 2]!, city.p[ids[k - 1]! * 2 + 1]!, city.p[ids[k]! * 2]!, city.p[ids[k]! * 2 + 1]!];
      const long = Math.hypot(bx - ax, bz - az);
      if (long < 12 || !near[cell(ax, az)]) continue;
      const [dx, dz] = [(bx - ax) / long, (bz - az) / long];
      for (const s of [-1, 1]) for (let along = 10; along < long; along += 0) {
        const [wide, deep] = [14 + r() * 20, 13 + r() * 15];
        const off = [32, 27, 23, 20][kind! % 4]! + row * 36 + r() * 5;
        const [x, z] = [ax + dx * (along + wide / 2) - dz * s * off, az + dz * (along + wide / 2) + dx * s * off];
        along += wide + 4 + r() * 9;
        const spots = [[0, 0], [-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]].map(([u, v]) => cell(x + dx * wide * u! - dz * deep * v!, z + dz * wide * u! + dx * deep * v!));
        if (x < x0 + 40 || x > x1 - 40 || z < z0 + 40 || z > z1 - 40 || spots.some((q) => taken[q])) continue;
        spots.forEach((q) => { taken[q] = 1; });
        const tall = r();
        list.push({ x, z, w: wide, d: deep, h: 6 + r() * 7 + (tall > 0.8 ? r() * 14 : 0) + (tall > 0.97 ? 14 + r() * 26 : 0), a: -Math.atan2(dz, dx) });
      }
    }
  }
  if (!list.length) return null;
  return copies(list.length, new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9 }), (o, i) => {
    const b = list[i]!;
    o.position.set(b.x * M, 0, b.z * M);
    o.rotation.y = b.a;
    o.scale.set(b.w * M, b.h * M, b.d * M);
    return ['#f2f1ef', '#ebe9e5', '#f7f6f4', '#e4e3e0', '#efece6'][i % 5];
  });
}

/* ---------- rider ---------- */

const wheel = (x: number): Parameters<typeof fuse>[0][number] => [new THREE.TorusGeometry(0.06, 0.02, 12, 30), '#16181a', x, 0.08, 0];
/** Faces +x. */
function scooter() {
  const body = '#e9ecee';
  const jacket = '#1f2a30';
  const leaf = '#0b6b43';
  return mesh(fuse([
    wheel(0.2), wheel(-0.19), [new THREE.CylinderGeometry(0.022, 0.022, 0.04, 20).rotateX(Math.PI / 2), '#9aa2a6', 0.2, 0.08, 0], [new THREE.CylinderGeometry(0.022, 0.022, 0.04, 20).rotateX(Math.PI / 2), '#9aa2a6', -0.19, 0.08, 0],
    [new RoundedBoxGeometry(0.26, 0.03, 0.11, 3, 0.014), body, 0.03, 0.115, 0], [new RoundedBoxGeometry(0.25, 0.11, 0.11, 5, 0.045), body, -0.14, 0.175, 0], [new RoundedBoxGeometry(0.21, 0.03, 0.095, 3, 0.014), '#22211f', -0.11, 0.24, 0],
    [new RoundedBoxGeometry(0.03, 0.24, 0.12, 4, 0.015), body, 0.155, 0.215, 0, 0.3], [new RoundedBoxGeometry(0.1, 0.02, 0.06, 3, 0.01), body, 0.2, 0.155, 0], [new THREE.CapsuleGeometry(0.007, 0.17, 4, 10).rotateX(Math.PI / 2), '#26282a', 0.115, 0.345, 0], [new THREE.SphereGeometry(0.024, 18, 14), '#fdf6dd', 0.15, 0.318, 0],
    [new THREE.CapsuleGeometry(0.05, 0.12, 8, 20), jacket, -0.085, 0.345, 0, -0.16], [new THREE.CapsuleGeometry(0.024, 0.12, 6, 14).rotateZ(1.42), '#3b4653', -0.02, 0.25, 0.045], [new THREE.CapsuleGeometry(0.024, 0.12, 6, 14).rotateZ(1.42), '#3b4653', -0.02, 0.25, -0.045],
    [new THREE.CapsuleGeometry(0.02, 0.1, 6, 14), '#3b4653', 0.05, 0.18, 0.045], [new THREE.CapsuleGeometry(0.02, 0.1, 6, 14), '#3b4653', 0.05, 0.18, -0.045], [new THREE.CapsuleGeometry(0.016, 0.13, 6, 14).rotateZ(1.2), jacket, 0.02, 0.37, 0.064], [new THREE.CapsuleGeometry(0.016, 0.13, 6, 14).rotateZ(1.2), jacket, 0.02, 0.37, -0.064],
    [new THREE.SphereGeometry(0.05, 28, 20), '#f4f5f5', -0.062, 0.482, 0], [new THREE.SphereGeometry(0.041, 24, 16), '#14181a', -0.043, 0.476, 0],
    [new RoundedBoxGeometry(0.15, 0.16, 0.16, 4, 0.014), leaf, -0.235, 0.345, 0], [new RoundedBoxGeometry(0.155, 0.018, 0.165, 3, 0.008), '#ffffff', -0.235, 0.395, 0],
  ]), new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.45, clearcoat: 0.4 }));
}

/* ---------- the map ---------- */

const ROADS = [{ fill: '#f7d98b', edge: '#e3b757', wide: 1.5 }, { fill: '#fbe9b7', edge: '#e0cf9f', wide: 1.25 }, { fill: '#ffffff', edge: '#d3d0c8', wide: 1 }, { fill: '#ffffff', edge: '#dad7cf', wide: 0.72 }];

export async function createMap(host: HTMLElement, city: string, first: Trip, onView: (v: View) => void): Promise<LiveMap> {
  const data = (await (await fetch(`/maps/${city.toLowerCase()}.json`)).json()) as CityData;
  // Throws when WebGL is unavailable; the page keeps its written status and progress line.
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  const lowPower = softwareGraphics(renderer);
  renderer.setPixelRatio(lowPower ? 0.7 : Math.min(window.devicePixelRatio, 1.75));
  renderer.shadowMap.enabled = !lowPower;
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const LAND = '#f4f1eb';
  scene.background = new THREE.Color(LAND);
  const fog = new THREE.Fog(LAND, 40, 120);
  scene.fog = fog;
  const sun = new THREE.DirectionalLight('#fffaf2', 1.7);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.autoUpdate = false;
  sun.shadow.normalBias = 0.02;
  scene.add(sun, sun.target, new THREE.HemisphereLight('#ffffff', '#dfe3e8', 2.0));

  const metres = (p: Point): [number, number] => [(p.lng - data.c[1]) * 111_320 * Math.cos((data.c[0] * Math.PI) / 180), (data.c[0] - p.lat) * 110_574];
  const spotOf = (i: number) => v3(data.p[i * 2]! * M, 0, data.p[i * 2 + 1]! * M);
  const [from, to] = [metres(first.from), metres(first.to)];
  const ids = findRoute(data, from, to);
  const ends = [from, to].map(([x, z]) => v3(x * M, 0, z * M));
  // Outside the mapped area there is nothing to follow, so join the two places directly.
  const route = measure(ids ? ids.map(spotOf) : ends[0]!.distanceTo(ends[1]!) > 0.2 ? ends : [ends[0]!, ends[0]!.clone().add(v3(0.4, 0, 0))]);
  const [start, end] = [route.line[0]!, route.line.at(-1)!];

  scene.add(shapes(data.g, '#cfe6c0', 1), shapes(data.w, '#a9d3ea', 2), shapes(data.l, LAND, 3));
  const layers = [3, 2, 1, 0].flatMap((kind, n) => {
    const g = strips(data.r.filter((r) => r[0]! % 4 === kind).map((r) => r.slice(3).map(spotOf)));
    const { edge, fill, wide } = ROADS[kind]!;
    return [{ ...lineLayer(g, edge, 4 + n), wide: wide * 1.42 }, { ...lineLayer(g, fill, 8 + n), wide }];
  });
  const track = strips([route.line]);
  const ahead = strips([route.line]);
  const casing = { ...lineLayer(track, '#ffffff', 13), wide: 3.5 };
  const left = { ...lineLayer(ahead, '#0f7a4d', 14), wide: 2.4 };
  const done = { ...lineLayer(track.clone(), '#9db8aa', 15), wide: 2.4 };
  const lines = [...layers, casing, left, done];
  scene.add(...lines.map((l) => l.object));
  const shade = new THREE.Mesh(new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 0.16, depthWrite: false }));
  shade.receiveShadow = true;
  shade.renderOrder = 16;
  scene.add(shade);
  const blocks = buildings(data, route.line, first.id);
  if (blocks) { blocks.renderOrder = 20; scene.add(blocks); }

  const rider = scooter();
  rider.renderOrder = 21; // After the flat layers, which ignore depth.
  const halo = mesh(new THREE.PlaneGeometry(1.5, 1.5).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: puff(), color: '#0f7a4d', transparent: true, opacity: 0.6, depthWrite: false }), 0, 0.012);
  halo.castShadow = false;
  halo.receiveShadow = false;
  halo.renderOrder = 17;
  const carrier = group(rider, halo);
  scene.add(carrier);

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
  const pins: [HTMLElement, THREE.Vector3][] = [[pin(first.name, 'from'), start], [pin('Your address', 'to'), end]];
  // Real street names, the ones closest to this trip first.
  const named = new Map<number, { at: THREE.Vector3; score: number }>();
  for (const [kind, name, , ...points] of data.r) {
    if (!data.n[name!] || points.length < 2) continue;
    const at = spotOf(points[points.length >> 1]!);
    let gap = Infinity;
    for (let i = 0; i < route.line.length; i += 12) gap = Math.min(gap, at.distanceTo(route.line[i]!));
    const score = gap + (kind! % 4) * 2;
    if (score < (named.get(name!)?.score ?? 60)) named.set(name!, { at, score });
  }
  const streets = [...named].sort((a, b) => a[1].score - b[1].score).slice(0, 34).map(([name, { at }]) => [pin(data.n[name]!, 'street'), at] as const);
  const compass = pin('N', 'compass');
  host.append(labels);

  const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 400);
  const controls = new MapControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.minDistance = 4;
  controls.maxDistance = 260;
  controls.maxPolarAngle = 1.25;
  let view: View = 'route';
  let zoom = 1;
  let trip = first;
  let shown = first.progress();
  let settled = false;
  const setView = (v: View) => { if (v !== 'free') zoom = 1; if (v !== view) { view = v; onView(v); } };
  controls.addEventListener('start', () => setView('free'));
  const bounds = new THREE.Box3().setFromPoints(route.line);
  const wanted = { target: v3(0, 0, 0), position: v3(0, 10, 10) };
  const shadowAt = v3(1e9, 0, 0);
  let shadowSpan = 0;

  const still = window.matchMedia('(prefers-reduced-motion: reduce)');
  let time = 0;
  let last = 0;
  let frame = 0;
  let gone = false;
  let slow = 0;

  /** How far away the camera must stand to keep the whole trip in view. */
  const span = () => {
    const box = bounds.getSize(v3(0, 0, 0));
    const tan = Math.tan((34 * Math.PI) / 360);
    return Math.max((box.x * 0.5 + 0.6) / (tan * camera.aspect * 0.74), (box.z * 0.5 + 0.6) / (tan * 0.72), 8);
  };
  const draw = (dt: number) => {
    const [width, height] = [host.clientWidth, host.clientHeight];
    if (!width || !height || gone) return;
    const quiet = still.matches || dt === 0;
    const goal = trip.progress();
    shown = quiet ? goal : shown + (goal - shown) * Math.min(1, dt * 4);
    const { point, dir, index } = route.at(shown);
    carrier.position.copy(point);
    const turn = Math.atan2(-dir.z, dir.x) - rider.rotation.y;
    rider.rotation.y += Math.atan2(Math.sin(turn), Math.cos(turn)) * (quiet ? 1 : Math.min(1, dt * 7));
    done.object.geometry.setDrawRange(0, index * 6);
    done.object.visible = index > 0;

    if (view !== 'free') {
      const close = view === 'rider';
      const slope = close ? 0.72 : 0.95;
      const reach = (close ? 13 : span()) * zoom;
      if (close) wanted.target.copy(point); else { bounds.getCenter(wanted.target); wanted.target.z -= reach * 0.02; }
      wanted.position.copy(wanted.target).add(v3(0, Math.sin(slope) * reach, Math.cos(slope) * reach));
      const k = quiet || !settled ? 1 : 1 - Math.exp(-dt * 2.6);
      controls.target.lerp(wanted.target, k);
      camera.position.lerp(wanted.position, k);
      camera.lookAt(controls.target);
      settled = true;
    } else controls.update(dt);
    const distance = camera.position.distanceTo(controls.target);
    // Real widths close up, never thinner than a pen line from far away.
    const unit = Math.max(0.075, distance * 0.0021);
    for (const l of lines) l.width.value = unit * l.wide;
    carrier.scale.setScalar(Math.max(1.6, distance * 0.125));
    halo.scale.setScalar(1 + (still.matches ? 0 : Math.sin(time * 2.4) * 0.12));
    fog.near = distance * 1.5;
    fog.far = distance * 3.4;
    if (blocks) blocks.visible = distance < 130;
    camera.far = distance * 4;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();

    // Buildings stand still, so their shadows are redrawn only when the view has moved on.
    const cover = Math.min(45, distance * 0.9);
    if (shadowAt.distanceTo(controls.target) > cover * 0.16 || Math.abs(cover / (shadowSpan || 1) - 1) > 0.2) {
      shadowAt.copy(controls.target);
      shadowSpan = cover;
      sun.target.position.copy(shadowAt);
      sun.position.copy(shadowAt).add(v3(-24, 38, -16));
      Object.assign(sun.shadow.camera, { left: -cover, right: cover, top: cover, bottom: -cover, near: 1, far: 110 });
      sun.shadow.camera.updateProjectionMatrix();
      sun.shadow.needsUpdate = true;
    }
    renderer.render(scene, camera);

    const used: [number, number, number][] = [];
    const place = (el: HTMLElement, at: THREE.Vector3, keep: boolean) => {
      const q = at.clone().project(camera);
      const half = el.offsetWidth / 2 + 4;
      let [x, y] = [(q.x * 0.5 + 0.5) * width, (0.5 - q.y * 0.5) * height];
      const out = q.z > 1 || x < half || x > width - half || y < 52 || y > height - 14;
      if (keep) { x = THREE.MathUtils.clamp(x, half, Math.max(half, width - half)); y = THREE.MathUtils.clamp(y, 88, Math.max(88, height - 6)); }
      const clash = used.some(([a, b, c]) => Math.abs(a - x) < c + half && Math.abs(b - y) < (keep ? 0 : 34));
      const show = keep ? q.z < 1 : !out && !clash;
      el.style.visibility = show ? 'visible' : 'hidden';
      if (show) used.push([x, y - (keep ? 24 : 0), half]);
      el.style.transform = `translate(${x}px, ${y}px) translate(-50%, ${keep ? 'calc(-100% - 9px)' : '-50%'})`;
    };
    for (const [el, p] of pins) place(el, p, true);
    const r = carrier.position.clone().project(camera);
    used.push([(r.x * 0.5 + 0.5) * width, (0.5 - r.y * 0.5) * height - 16, 34]);
    for (const [el, p] of streets) place(el, p, false);
    const face = camera.getWorldDirection(v3(0, 0, 0));
    compass.style.transform = `translate(12px, 12px) rotate(${Math.atan2(-face.x, -face.z)}rad)`;
    // North stays up unless the customer turns the map.
    compass.hidden = Math.abs(Math.atan2(-face.x, -face.z)) < 0.05;
  };
  const fit = () => {
    if (!host.clientWidth || !host.clientHeight) return;
    renderer.setSize(host.clientWidth, host.clientHeight);
    camera.aspect = host.clientWidth / host.clientHeight;
    camera.updateProjectionMatrix();
    draw(0);
  };
  const loop = (now: number) => {
    frame = requestAnimationFrame(loop);
    // 40 frames a second is smooth enough and spares phone batteries. Reduced motion refreshes twice a second.
    if (document.hidden || now - last < (still.matches ? 500 : lowPower ? 150 : 24)) return;
    const gap = now - last;
    last = now;
    slow = gap > 55 && gap < 1000 ? slow + 1 : Math.max(0, slow - 0.5);
    if (!lowPower && slow > 25) { slow = -1e9; renderer.setPixelRatio(1); fit(); }
    const dt = still.matches ? 0 : Math.min(0.06, gap / 1000);
    time += dt;
    draw(dt);
  };
  const size = new ResizeObserver(fit);
  size.observe(host);
  fit();
  frame = requestAnimationFrame(loop);
  host.classList.add('ready');

  return {
    update(next) {
      // Follow the rider once they set off, unless the customer is moving the map.
      if (next.status === 'OUT_FOR_DELIVERY' && trip.status !== 'OUT_FOR_DELIVERY' && view === 'route') setView('rider');
      if (next.status === 'DELIVERED' && trip.status !== 'DELIVERED' && view === 'rider') setView('route');
      trip = next;
      if (still.matches) draw(0);
    },
    look(v) { setView(v); if (still.matches) draw(0); },
    zoom(by) {
      if (view === 'free') camera.position.sub(controls.target).multiplyScalar(by).clampLength(controls.minDistance, controls.maxDistance).add(controls.target);
      else zoom = THREE.MathUtils.clamp(zoom * by, 0.3, 2);
      if (still.matches) draw(0);
    },
    dispose() {
      gone = true;
      cancelAnimationFrame(frame);
      size.disconnect();
      controls.dispose();
      labels.remove();
      discard(scene);
      sun.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    },
  };
}