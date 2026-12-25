import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { GOLD, ball, copies, glaze, group, lathe, lumps, mat, mesh, paint, puff, random } from './kit.ts';

const tiles = (color: boolean) => paint(512, 512, (c) => {
  const r = random('tiles');
  c.fillStyle = color ? '#0b1750' : '#303030';
  c.fillRect(0, 0, 512, 512);
  for (let y = 0; y < 4; y += 1) for (let x = 0; x < 4; x += 1) {
    const [px, py] = [x * 128 + 3, y * 128 + 3];
    const shade = c.createLinearGradient(px, py, px + 122, py + 122);
    const light = 23 + r() * 5;
    shade.addColorStop(0, color ? `hsl(${222 + r() * 8} 72% ${light + 7}%)` : '#d8d8d8');
    shade.addColorStop(1, color ? `hsl(${226 + r() * 8} 78% ${light - 2}%)` : '#bdbdbd');
    c.fillStyle = shade;
    c.beginPath();
    c.roundRect(px, py, 122, 122, 7);
    c.fill();
    if (color && (x + y * 2) % 4 === 1) {
      // Jaipur blue pottery: a white glazed tile with a cobalt and turquoise flower.
      c.fillStyle = '#e9eefb';
      c.beginPath();
      c.roundRect(px, py, 122, 122, 7);
      c.fill();
      c.save();
      c.translate(px + 61, py + 61);
      for (let k = 0; k < 8; k += 1) {
        c.rotate(Math.PI / 4);
        c.fillStyle = k % 2 ? '#1b3fb5' : '#1795ab';
        c.beginPath(); c.ellipse(0, -28, 9, 20, 0, 0, 7); c.fill();
        c.fillStyle = '#1b3fb5';
        c.beginPath(); c.arc(0, -54, 4, 0, 7); c.fill();
      }
      c.fillStyle = '#f2a81f';
      c.beginPath(); c.arc(0, 0, 10, 0, 7); c.fill();
      c.restore();
    }
  }
}, { color, repeat: [15, 5] });
const marble = () => paint(1024, 512, (c) => {
  const r = random('marble');
  c.fillStyle = '#efe9df';
  c.fillRect(0, 0, 1024, 512);
  for (let i = 0; i < 34; i += 1) {
    c.strokeStyle = `rgba(${i % 4 ? '130,122,116' : '182,146,96'},${0.05 + r() * 0.16})`;
    c.lineWidth = 0.6 + r() * 5;
    c.shadowBlur = 12;
    c.shadowColor = c.strokeStyle;
    let [x, y] = [r() * 1024, -20];
    c.beginPath();
    c.moveTo(x, y);
    while (y < 540) { x += (r() - 0.35) * 70; y += 14 + r() * 40; c.lineTo(x, y); }
    c.stroke();
  }
}, { repeat: [4, 1] });
const wood = () => paint(512, 128, (c) => {
  const r = random('wood');
  c.fillStyle = '#6d3f1f';
  c.fillRect(0, 0, 512, 128);
  for (let i = 0; i < 110; i += 1) {
    c.strokeStyle = r() > 0.5 ? 'rgba(38,18,6,.24)' : 'rgba(190,125,70,.18)';
    c.lineWidth = 0.5 + r() * 2.2;
    const y = r() * 128;
    c.beginPath();
    c.moveTo(0, y);
    c.bezierCurveTo(170, y + (r() - 0.5) * 16, 340, y + (r() - 0.5) * 16, 512, y);
    c.stroke();
  }
});

/** Tiled wall, marble counter, spice shelf and a brass lamp. */
export function buildKitchen() {
  const wall = mesh(new THREE.PlaneGeometry(30, 10), new THREE.MeshPhysicalMaterial({ map: tiles(true), bumpMap: tiles(false), bumpScale: 3, roughness: 0.32, clearcoat: 0.5, clearcoatRoughness: 0.25 }), 0, 3, -1.12);
  const counter = group(
    mesh(new RoundedBoxGeometry(30, 0.22, 3.5, 4, 0.07), new THREE.MeshPhysicalMaterial({ map: marble(), roughness: 0.22, clearcoat: 0.6, clearcoatRoughness: 0.1 }), 0, -0.11, 0.62),
    mesh(new THREE.BoxGeometry(30, 3, 3.2), mat('#ffffff', 0.6, 0, { map: wood() }), 0, -1.7, 0.6),
  );

  const plank = mesh(new RoundedBoxGeometry(2.9, 0.07, 0.42, 3, 0.02), mat('#ffffff', 0.5, 0, { map: wood() }), 0, 1.02, -0.88);
  const brass = mat('#b98329', 0.3, 1);
  const glass = new THREE.MeshPhysicalMaterial({ color: '#ffffff', roughness: 0.04, transparent: true, opacity: 0.22, clearcoat: 1 });
  const jars = ['#d99a12', '#b3240f', '#6b4423', '#5f7d2c', '#2a201b', '#c9651b'].map((spice, i) => {
    const jar = group(
      mesh(new THREE.CylinderGeometry(0.115, 0.115, 0.2 + (i % 3) * 0.035, 28), mat(spice, 0.95, 0, { bumpMap: lumps(), bumpScale: 5 }), 0, 0.12), mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.34, 32), glass, 0, 0.17), mesh(new THREE.CylinderGeometry(0.135, 0.135, 0.05, 32), brass, 0, 0.36), ball(0.026, brass, 0, 0.4),
    );
    jar.position.set(-1.2 + i * 0.32, 1.055, -0.88);
    return jar;
  });
  const lota = mesh(lathe([[0, 0], [0.1, 0], [0.17, 0.08], [0.18, 0.16], [0.09, 0.27], [0.12, 0.33]]), mat('#b8652f', 0.28, 1, { side: THREE.DoubleSide }), 0.78, 1.055, -0.88);
  const r = random('tulsi');
  const plant = group(
    mesh(lathe([[0, 0], [0.1, 0], [0.14, 0.17], [0.155, 0.19], [0.13, 0.19]]), mat('#b4532c', 0.8)),
    copies(90, new THREE.SphereGeometry(0.05, 8, 6), mat('#ffffff', 0.6), (o) => {
      const [a, h] = [r() * 7, r()];
      const d = 0.17 * Math.sin(0.4 + h * 2.4) * Math.sqrt(r());
      o.position.set(Math.cos(a) * d, 0.2 + h * 0.3, Math.sin(a) * d);
      o.rotation.set(r() * 3, r() * 6, 0);
      o.scale.set(1, 0.2, 0.6);
      return ['#3f7a2a', '#5a9a38', '#2f6322'][Math.floor(r() * 3)];
    }),
  );
  plant.position.set(1.2, 1.055, -0.86);
  const brackets = [-1.1, 1.1].map((x) => mesh(new THREE.BoxGeometry(0.05, 0.22, 0.3), brass, x, 0.89, -0.94));
  const shelf = group(plank, ...jars, lota, plant, ...brackets);

  const bulb = ball(0.09, new THREE.MeshBasicMaterial({ color: '#ffe6b0' }), 0, -0.05);
  bulb.castShadow = false;
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: puff(), color: '#ffb84d', transparent: true, opacity: 0.45, depthWrite: false, blending: THREE.AdditiveBlending }));
  halo.scale.setScalar(1.5);
  const shade = mesh(lathe([[0.04, 0.26], [0.09, 0.2], [0.27, 0], [0.285, -0.02]]), mat(GOLD, 0.3, 1, { side: THREE.DoubleSide, bumpMap: lumps(), bumpScale: 2 }));
  const cord = mesh(new THREE.CylinderGeometry(0.008, 0.008, 4, 8), mat('#1f1712'), 0, 2.2);
  const glow = new THREE.PointLight('#ffb45c', 5, 6, 1.8);
  glow.position.set(0, -0.15, 0.25);
  const lamp = group(shade, bulb, halo, cord, glow);

  const chilli = group(...[0, 1, 2].map((i) => {
    const m = mesh(new THREE.CapsuleGeometry(0.028, 0.16, 6, 14), glaze('#b3160c', 0.25), i * 0.1, 0.03, i * 0.05);
    m.rotation.set(0, i * 0.5, 1.5);
    return m;
  }), ball(0.09, glaze('#c4371f', 0.3), -0.18, 0.085, -0.03), ball(0.08, glaze('#c8d64a', 0.4), -0.32, 0.075, 0.08));
  /* a marigold garland with mango leaves, and small festival lights */
  const swag = (i: number, u: number) => ({ x: -9 + (i + u) * 1.8, y: 3.5 - Math.sin(u * Math.PI) * 0.42 });
  const flowers = copies(10 * 17, new THREE.IcosahedronGeometry(0.066, 1), mat('#ffffff', 0.9, 0, { bumpMap: lumps(), bumpScale: 6 }), (o, i) => {
    const p = swag(Math.floor(i / 17), (i % 17) / 17);
    o.position.set(p.x, p.y, -0.98 + r() * 0.03);
    o.rotation.set(r() * 6, r() * 6, 0);
    return i % 17 === 0 ? '#ff4f1f' : i % 3 ? '#ff9d0a' : '#ffc21f';
  });
  const mango = copies(10 * 5, new THREE.SphereGeometry(0.1, 10, 8), mat('#2f7a35', 0.6), (o, i) => {
    const p = swag(Math.floor(i / 5), (i % 5) / 5 + 0.1);
    o.position.set(p.x, p.y - 0.2, -1.0);
    o.scale.set(0.42, 1.5, 0.14);
    o.rotation.z = (r() - 0.5) * 0.3;
  });
  const bulbs = copies(34, new THREE.SphereGeometry(0.032, 10, 8), new THREE.MeshBasicMaterial({ color: '#fff0c4' }), (o, i) => o.position.set(-9 + i * 0.55, 2.86 + Math.sin(i * 1.05) * 0.1, -1.02) && undefined);
  const halos = Array.from({ length: 34 }, (_, i) => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: puff(), color: '#ffab3d', transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending }));
    s.position.set(-9 + i * 0.55, 2.86 + Math.sin(i * 1.05) * 0.1, -0.98);
    s.scale.setScalar(0.42);
    return s;
  });
  const twinkle = (t: number) => halos.forEach((s, i) => { s.material.opacity = 0.34 + 0.2 * Math.sin(t * 1.6 + i * 1.9); });

  return { twinkle, root: group(flowers, mango, bulbs, ...halos, wall, counter, shelf, lamp, chilli), shelf, lamp, glow, chilli };
}
