import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { ball, copies, glaze, group, lathe, lumps, mat, mesh, paint, random, steam, taper, v3 } from './kit.ts';

const food = (color: THREE.ColorRepresentation, roughness = 0.7, bump = 2) => mat(color, roughness, 0, { bumpMap: lumps(), bumpScale: bump });

const plate = () => group(
  mesh(lathe([[0, 0], [0.26, 0], [0.3, 0.02], [0.44, 0.06], [0.45, 0.07], [0.43, 0.075], [0.29, 0.04], [0, 0.035]]), glaze('#f6f2e8', 0.3)),
  mesh(new THREE.TorusGeometry(0.435, 0.008, 8, 64).rotateX(Math.PI / 2), mat('#1c6f78', 0.3), 0, 0.073),
);
/** Hammered copper handi with a steel lining. */
const handi = (filling: THREE.Material) => {
  const copper = mat('#b9683a', 0.32, 0.95, { bumpMap: lumps(), bumpScale: 3 });
  return group(
    mesh(lathe([[0, 0], [0.2, 0], [0.34, 0.07], [0.4, 0.17], [0.37, 0.26], [0.4, 0.3]]), copper),
    mesh(lathe([[0.4, 0.3], [0.385, 0.3], [0.355, 0.26], [0.36, 0.2]]), mat('#e2e5e6', 0.2, 0.95, { side: THREE.DoubleSide })),
    mesh(new THREE.CylinderGeometry(0.36, 0.34, 0.03, 48), filling, 0, 0.235),
    ...[-1, 1].map((s) => mesh(new THREE.TorusGeometry(0.06, 0.014, 10, 24), mat('#d9a036', 0.25, 0.95), s * 0.42, 0.21)),
  );
};
const leaves = (n: number, radius: number, y: (r: number) => number, seed: string) => {
  const r = random(seed);
  return copies(n, new THREE.SphereGeometry(0.026, 8, 6), mat('#4d8f2c', 0.6), (o) => {
    const a = r() * 7;
    const d = Math.sqrt(r()) * radius;
    o.position.set(Math.cos(a) * d, y(d), Math.sin(a) * d);
    o.rotation.set(r(), r() * 6, r());
    o.scale.set(1, 0.18, 0.62);
  });
};
const chunks = (n: number, size: number, color: string, y: number, seed: string, radius = 0.24) => {
  const r = random(seed);
  return copies(n, new RoundedBoxGeometry(size, size * 0.8, size, 3, size * 0.22), food('#ffffff', 0.55), (o, i) => {
    const a = i * 2.4;
    const d = radius * Math.sqrt((i + 0.5) / n);
    o.position.set(Math.cos(a) * d, y + r() * 0.02, Math.sin(a) * d);
    o.rotation.set(r() * 0.6, r() * 6, r() * 0.6);
    return new THREE.Color(color).multiplyScalar(0.82 + r() * 0.3);
  });
};
const swirl = () => {
  const m = mesh(taper(Array.from({ length: 16 }, (_, i) => v3(Math.cos(i * 0.75) * (0.05 + i * 0.013), 0, Math.sin(i * 0.75) * (0.05 + i * 0.013))), (t) => 0.013 * Math.sin(t * Math.PI) + 0.002, 90, 8), glaze('#fff3d8'), 0, 0.252);
  m.scale.y = 0.4;
  return m;
};
const dosaSkin = () => paint(512, 256, (c) => {
  const r = random('dosa');
  c.fillStyle = '#d9952f';
  c.fillRect(0, 0, 512, 256);
  for (let i = 0; i < 1500; i += 1) {
    c.fillStyle = ['rgba(122,58,12,.16)', 'rgba(245,196,96,.2)', 'rgba(150,76,18,.14)'][i % 3]!;
    c.beginPath();
    c.arc(r() * 512, r() * 256, 1 + r() * 10, 0, 7);
    c.fill();
  }
});

function build(n: string): THREE.Object3D[] {
  if (/dosa/.test(n)) {
    const skin = new THREE.MeshStandardMaterial({ map: dosaSkin(), bumpMap: lumps(), bumpScale: 2, roughness: 0.55, side: THREE.DoubleSide });
    const spiral = Array.from({ length: 40 }, (_, i) => { const a = i * 0.27; const d = 0.05 + i * 0.0027; return new THREE.Vector2(Math.cos(a) * d, Math.sin(a) * d); });
    const roll = new THREE.PlaneGeometry(1.08, 1, 1, 39);
    const p = roll.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i += 1) { const s = spiral[Math.floor(i / 2)]!; p.setXYZ(i, p.getX(i), s.y, s.x); }
    roll.computeVertexNormals();
    const dosa = mesh(roll, skin, 0, 0.2, -0.04);
    dosa.rotation.y = 0.3;
    const leaf = mesh(new THREE.CylinderGeometry(0.56, 0.56, 0.012, 56), glaze('#3c7f2c', 0.45), 0, 0.012);
    leaf.scale.z = 0.66;
    const cup = (color: string, x: number) => group(
      mesh(lathe([[0, 0], [0.07, 0], [0.1, 0.08], [0.09, 0.08], [0.065, 0.02]], 32), mat('#e2e5e6', 0.2, 0.95, { side: THREE.DoubleSide })), mesh(new THREE.CylinderGeometry(0.09, 0.08, 0.02, 28), glaze(color), 0, 0.06),
    ).translateX(x).translateZ(0.24).translateY(0.02);
    return [leaf, dosa, cup('#f1ecd8', 0.1), cup('#c2461c', 0.31)];
  }
  if (/biryani|rice|khichdi|upma|noodle/.test(n)) {
    const base = /noodle|schezwan/.test(n) ? '#d8702a' : /khichdi|upma/.test(n) ? '#e9c25c' : '#f2d692';
    const r = random(n);
    const top = (d: number) => 0.24 + 0.15 * Math.max(0, 1 - (d / 0.33) ** 2);
    const mound = ball(0.33, food(base), 0, 0.22);
    mound.scale.y = 0.44;
    const rice = copies(420, new THREE.CapsuleGeometry(0.008, 0.045, 3, 6), mat('#ffffff', 0.5), (o) => {
      const a = r() * 7;
      const d = Math.sqrt(r()) * 0.32;
      o.position.set(Math.cos(a) * d, top(d) + 0.004, Math.sin(a) * d);
      o.rotation.set(1.2 + r() * 0.7, r() * 6, r() * 3);
      return r() > 0.68 ? '#f0a02c' : r() > 0.2 ? '#fff4dc' : base;
    });
    return [handi(food(base)), mound, rice, chunks(7, 0.09, /chicken|mutton|egg/.test(n) ? '#8d4319' : '#c9602a', 0.34, n, 0.19), leaves(16, 0.22, (d) => top(d) + 0.025, n)];
  }
  if (/brownie|chikki/.test(n)) {
    return [plate(), ...[0, 1, 2].map((i) => {
      const m = mesh(new RoundedBoxGeometry(0.25, 0.13, 0.25, 4, 0.02), food(/chikki/.test(n) ? '#b97426' : '#40200f', 0.5, 5), (i - 1) * 0.16, i === 1 ? 0.245 : 0.115);
      m.rotation.y = i * 0.5;
      return m;
    })];
  }
  if (/custard/.test(n)) return [handi(glaze('#f5d566')), chunks(12, 0.075, '#d9334a', 0.27, n), leaves(6, 0.2, () => 0.3, n)];
  if (/jamun|rasmalai/.test(n)) {
    const jamun = /jamun/.test(n);
    return [handi(glaze(jamun ? '#a75a16' : '#faefcf', 0.12)), ...[[-0.15, 0.02], [0.14, 0.05], [0.01, -0.15], [0.01, 0.17]].map(([x, z]) => ball(0.115, glaze(jamun ? '#5b2009' : '#fff1cd', 0.25), x, 0.285, z)), leaves(8, 0.24, () => 0.37, n)];
  }
  if (/idli|vada|puri|pav|dabeli|paratha|bhature|chaat|manchurian/.test(n)) {
    const color = /idli/.test(n) ? '#faf4e6' : /pav|dabeli/.test(n) ? '#c67a2e' : /manchurian/.test(n) ? '#6f2a10' : '#cf8b31';
    return [plate(), ...[[-0.15, 0.02], [0.15, 0.03], [0, 0.17], [0.01, -0.15]].map(([x, z], i) => {
      const m = /medu/.test(n) ? mesh(new THREE.TorusGeometry(0.085, 0.052, 18, 36).rotateX(Math.PI / 2), food(color, 0.55, 5), x, 0.12, z) : ball(0.13, food(color, 0.6, 3), x, 0.12, z);
      m.scale.y = 0.62 + (i % 2) * 0.08;
      return m;
    }), leaves(9, 0.2, () => 0.2, n)];
  }
  if (/roll|fish|crab|prawn/.test(n)) {
    return [plate(), ...[-0.13, 0.13].map((z, i) => {
      const m = mesh(new THREE.CapsuleGeometry(0.09, 0.36, 10, 28), food(/roll/.test(n) ? '#dba657' : '#cf5527', 0.5, 5), 0, 0.14, z);
      m.rotation.set(0, i * 0.16, Math.PI / 2);
      return m;
    }), leaves(12, 0.24, () => 0.235, n)];
  }
  if (/salad|sprout/.test(n)) return [handi(food('#5f9a34')), chunks(9, 0.09, '#d63a30', 0.28, n, 0.27), chunks(9, 0.08, '#8cc152', 0.31, `${n}2`, 0.22), leaves(26, 0.29, (d) => 0.34 - d * 0.2, n)];
  if (/paneer|chicken|masala|makhani|josh|curry/.test(n)) {
    return [handi(glaze(/makhani|josh/.test(n) ? '#7d240e' : '#c4481a', 0.2)), chunks(7, 0.125, /paneer/.test(n) ? '#fff0cc' : '#93390f', 0.255, n), swirl(), leaves(14, 0.28, () => 0.275, n)];
  }
  return [plate(), chunks(5, 0.12, '#c4481a', 0.1, n, 0.12), leaves(12, 0.26, () => 0.13, n)];
}

const COLD = /custard|salad|sprout|chikki|brownie|rasmalai|chaat|raita/;
/** Pick a model from the dish name. Unknown names get a plated dish, never an error. */
export function dishModel(name: string): { root: THREE.Group; move: (t: number) => void } {
  const n = name.toLowerCase();
  const root = group(...build(n));
  if (COLD.test(n)) return { root, move: () => {} };
  const s = steam(4, 0.75, 0.13, 0.16);
  s.root.position.y = 0.34;
  root.add(s.root);
  return { root, move: s.move };
}
