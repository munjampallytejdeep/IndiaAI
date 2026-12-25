import * as THREE from 'three';
import { GOLD, ball, cloth, copies, glaze, group, lathe, lumps, mat, mesh, steam, taper, v3 } from './kit.ts';

export type Mood = 'idle' | 'thinking' | 'talking' | 'happy' | 'worried' | 'listening' | 'shy';

const SKIN = '#b4713f';
const PINK = '#b3124f';
const HAIR = '#1d120d';
const UPPER = 0.37;
const LOWER = 0.36;
const UP = v3(0, 1, 0);

export function buildTiffin() {
  const steel = mat('#dfe3e5', 0.2, 1, { side: THREE.DoubleSide, bumpMap: lumps(), bumpScale: 0.25 });
  const tiers = [0, 1, 2].map((i) => mesh(lathe([[0, 0], [0.5, 0], [0.545, 0.025], [0.55, 0.06], [0.55, 0.235], [0.575, 0.25], [0.585, 0.275], [0.575, 0.298], [0.52, 0.3], [0.51, 0.12]], 80), steel, 0, i * 0.3));
  const bands = [0.12, 0.42, 0.72].map((y) => mesh(new THREE.TorusGeometry(0.552, 0.007, 8, 80).rotateX(Math.PI / 2), mat(GOLD, 0.25, 1), 0, y));
  const brass = mat('#c08a2c', 0.28, 1);
  const clamps = [-1, 1].flatMap((s) => [
    mesh(new THREE.CapsuleGeometry(0.028, 0.86, 8, 16), brass, s * 0.625, 0.48), ball(0.05, brass, s * 0.625, 0.95), mesh(new THREE.TorusGeometry(0.05, 0.014, 10, 24), brass, s * 0.625, 0.3, 0.05),
  ]);
  const lid = group(mesh(lathe([[0, 0.13], [0.3, 0.11], [0.52, 0.05], [0.58, 0.03], [0.59, 0]], 80), steel), ball(0.06, brass, 0, 0.18), mesh(new THREE.CylinderGeometry(0.03, 0.05, 0.05, 20), brass, 0, 0.13));
  return { root: group(...tiers, ...bands, ...clamps), lid };
}

function buildHead(skin: THREE.Material) {
  const head = group();
  const shape = new THREE.SphereGeometry(0.36, 56, 44);
  const p = shape.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i += 1) {
    const y = p.getY(i) / 0.36;
    const jaw = y < 0 ? Math.abs(y) ** 1.6 : 0;
    p.setXYZ(i, p.getX(i) * (1 - 0.27 * jaw), p.getY(i) * 1.1, p.getZ(i) * (0.97 - 0.04 * jaw));
  }
  shape.computeVertexNormals();

  const eyes = [-1, 1].map((s) => {
    const iris = mesh(new THREE.SphereGeometry(0.0765, 28, 12, 0, Math.PI * 2, 0, 0.6).rotateX(Math.PI / 2), glaze('#6a3514', 0.2));
    const pupil = mesh(new THREE.SphereGeometry(0.0775, 24, 10, 0, Math.PI * 2, 0, 0.33).rotateX(Math.PI / 2), glaze('#0c0706', 0.1));
    const glint = ball(0.013, new THREE.MeshBasicMaterial({ color: '#ffffff' }), 0.024, 0.03, 0.072);
    const eyeball = group(ball(0.076, glaze('#fdfaf5', 0.2)), iris, pupil, glint);
    const lid = mesh(new THREE.SphereGeometry(0.083, 28, 14, 0, Math.PI * 2, 0, Math.PI / 2), skin);
    const lash = mesh(new THREE.TorusGeometry(0.083, 0.006, 8, 28, Math.PI).rotateX(Math.PI / 2), mat(HAIR), 0, 0, 0);
    lid.add(lash);
    const root = group(eyeball, lid);
    root.position.set(s * 0.132, 0.035, 0.282);
    head.add(root);
    return { eyeball, lid };
  });
  const brows = [-1, 1].map((s) => {
    const b = mesh(taper([v3(s * 0.05, 0, 0.02), v3(s * 0.13, 0.03, 0.012), v3(s * 0.22, 0, -0.05)], (t) => 0.021 * (1 - t) + 0.006, 20, 10), mat(HAIR, 0.9), 0, 0.145, 0.33);
    head.add(b);
    return b;
  });
  const bridge = mesh(new THREE.CapsuleGeometry(0.028, 0.12, 8, 18), skin, 0, -0.005, 0.348);
  bridge.rotation.x = -0.24;
  const tip = ball(0.05, skin, 0, -0.075, 0.375);
  tip.scale.set(1, 0.85, 0.85);
  const whiskers = [-1, 1].map((s) => mesh(taper([v3(0, -0.128, 0.37), v3(s * 0.09, -0.15, 0.352), v3(s * 0.19, -0.125, 0.28), v3(s * 0.26, -0.045, 0.24), v3(s * 0.235, -0.005, 0.25)], (t) => 0.033 * (1 - t) ** 0.7 + 0.004, 36, 12), mat(HAIR, 0.75)));
  const beard = mesh(taper([v3(0, -0.285, 0.25), v3(0, -0.38, 0.27), v3(0, -0.47, 0.285), v3(0.01, -0.53, 0.33)], (t) => 0.062 * (1 - t) ** 0.8 + 0.004, 28, 14), mat(HAIR, 0.8));
  const smile = mesh(taper([v3(-0.11, 0.03, -0.03), v3(0, -0.02, 0.014), v3(0.11, 0.03, -0.03)], (t) => 0.015 * Math.sin(t * Math.PI) + 0.004, 20, 8), mat('#7c2b22', 0.5), 0, -0.222, 0.312);
  const teeth = mesh(new THREE.CapsuleGeometry(0.022, 0.07, 6, 14).rotateZ(Math.PI / 2), glaze('#fffaf0'), 0, 0.026, 0.03);
  const mouth = group(ball(0.075, mat('#3f0d0d', 0.6)), teeth);
  mouth.position.set(0, -0.225, 0.285);
  head.add(mesh(shape, skin), bridge, tip, ...[-1, 1].map((s) => ball(0.027, skin, s * 0.04, -0.082, 0.35)), ...whiskers, beard, smile, mouth);

  const gold = mat(GOLD, 0.22, 1);
  for (const s of [-1, 1]) {
    const ear = ball(0.075, skin, s * 0.35, -0.01, 0.01);
    ear.scale.set(0.5, 1, 0.75);
    const ring = mesh(new THREE.TorusGeometry(0.045, 0.01, 10, 28), gold, s * 0.36, -0.12, 0.02);
    ring.rotation.y = 0.9;
    head.add(ear, ring);
  }

  const silk = cloth(PINK, '#ff8fb8');
  const light = cloth('#d22a6b', '#ffc0d6');
  const wraps = [[0.3, 0.083, 0.2, 0.1, 0], [0.285, 0.085, 0.275, -0.08, 0.07], [0.245, 0.088, 0.35, 0.1, -0.09], [0.185, 0.086, 0.42, -0.06, 0.06], [0.11, 0.078, 0.475, 0, 0]].map(([r, tube, y, x, z], i) => {
    const w = mesh(new THREE.TorusGeometry(r, tube, 22, 64), i % 2 ? light : silk, 0, y, -0.02);
    w.rotation.set(Math.PI / 2 + x!, z!, 0);
    return w;
  });
  const folds = [-1, 1].map((s) => mesh(taper([v3(s * 0.32, 0.2, 0.17), v3(s * 0.17, 0.27, 0.345), v3(s * -0.03, 0.4, 0.315), v3(s * -0.14, 0.5, 0.12)], (t) => 0.026 + 0.038 * Math.sin(t * Math.PI), 32, 14), s > 0 ? light : silk));
  const pearls = copies(21, new THREE.SphereGeometry(0.014, 12, 10), glaze('#fff8ea', 0.25), (o, i) => {
    const a = ((i - 10) / 10) * 1.35;
    o.position.set(Math.sin(a) * 0.385, 0.165 - Math.cos(a) * 0.012, Math.cos(a) * 0.385 - 0.02);
  });
  const setting = mesh(new THREE.CylinderGeometry(0.062, 0.062, 0.03, 32).rotateX(Math.PI / 2), gold, 0, 0.3, 0.4);
  const gem = ball(0.044, new THREE.MeshPhysicalMaterial({ color: '#07806a', roughness: 0.05, clearcoat: 1, emissive: '#04483b', emissiveIntensity: 0.5 }), 0, 0.3, 0.413);
  const plumes = [-0.09, 0, 0.09].map((x, i) => mesh(taper([v3(0, 0.33, 0.39), v3(x * 0.7, 0.5, 0.41), v3(x * 1.7, 0.66, 0.37), v3(x * 2.3, 0.74 - Math.abs(x), 0.28)], (t) => 0.007 + 0.034 * Math.sin(t ** 0.8 * Math.PI), 26, 10), cloth(i === 1 ? '#fff6e2' : '#f3dcae')));
  const turban = group(...wraps, ball(0.13, light, 0, 0.5, -0.02), ...folds, pearls, setting, gem, ...plumes);
  turban.position.y = 0.045;
  head.add(turban);
  return { head, eyes, brows, smile, mouth };
}

function buildArm(side: number, skin: THREE.Material, kurta: THREE.Material) {
  const limb = (top: number, bottom: number, material: THREE.Material) => mesh(new THREE.CylinderGeometry(top, bottom, 1, 24), material);
  const upper = limb(0.085, 0.118, kurta);
  const lower = limb(0.05, 0.07, skin);
  const elbow = ball(0.088, kurta);
  const cuff = mesh(new THREE.TorusGeometry(0.076, 0.016, 12, 32).rotateX(Math.PI / 2), mat(GOLD, 0.25, 1));
  const fingers = [-1.5, -0.5, 0.5, 1.5].map((i) => {
    const f = mesh(new THREE.CapsuleGeometry(0.019, 0.085, 6, 12), skin, i * 0.036, 0.145 - Math.abs(i) * 0.008, 0.012);
    f.rotation.set(0.28, 0, -i * 0.07);
    return f;
  });
  const thumb = mesh(new THREE.CapsuleGeometry(0.021, 0.07, 6, 12), skin, -side * 0.085, 0.05, 0.02);
  thumb.rotation.z = side * 0.75;
  const palm = ball(0.076, skin, 0, 0.045);
  palm.scale.set(1, 1.05, 0.5);
  const bangle = mesh(new THREE.TorusGeometry(0.057, 0.012, 12, 32).rotateX(Math.PI / 2), mat(GOLD, 0.2, 1), 0, -0.045);
  const hand = group(palm, ...fingers, thumb, bangle);
  const shoulder = v3(side * 0.35, 1.19, 0);
  const root = group(upper, lower, elbow, cuff, hand, ball(0.135, kurta, shoulder.x, shoulder.y - 0.01, 0));
  const span = (m: THREE.Mesh, a: THREE.Vector3, b: THREE.Vector3) => {
    const along = b.clone().sub(a);
    m.position.copy(a).addScaledVector(along, 0.5);
    m.scale.set(1, along.length(), 1);
    m.quaternion.setFromUnitVectors(UP, along.normalize());
  };
  /** Two-bone reach: bend the elbow outwards so the hand lands on the target. */
  const reach = (target: THREE.Vector3) => {
    const n = target.clone().sub(shoulder);
    const d = Math.min(n.length(), UPPER + LOWER - 0.01);
    n.normalize();
    const a = (UPPER ** 2 - LOWER ** 2 + d ** 2) / (2 * d);
    const pole = v3(side, -0.75, -0.35);
    pole.addScaledVector(n, -pole.dot(n)).normalize();
    const joint = shoulder.clone().addScaledVector(n, a).addScaledVector(pole, Math.sqrt(Math.max(0, UPPER ** 2 - a ** 2)));
    const wrist = shoulder.clone().addScaledVector(n, d);
    span(upper, joint, shoulder);
    span(lower, wrist, joint);
    elbow.position.copy(joint);
    const dir = wrist.clone().sub(joint).normalize();
    cuff.position.copy(joint).addScaledVector(dir, 0.05);
    cuff.quaternion.setFromUnitVectors(UP, dir);
    hand.position.copy(wrist);
    hand.quaternion.setFromUnitVectors(UP, dir);
  };
  return { root, reach };
}

export function buildGenie() {
  const skin = new THREE.MeshPhysicalMaterial({ color: SKIN, roughness: 0.52, sheen: 0.5, sheenRoughness: 0.5, sheenColor: new THREE.Color('#ff9e6b'), bumpMap: lumps(), bumpScale: 0.25 });
  const kurta = cloth('#f3e6c9');
  const gold = mat(GOLD, 0.25, 1);

  const tail = mesh(taper([v3(0, -0.12, 0), v3(0.1, 0.1, 0.05), v3(-0.09, 0.3, 0.02), v3(0.03, 0.52, 0), v3(0, 0.78, 0)], (t) => 0.025 + 0.275 * t ** 1.5, 56, 32), new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.6, sheen: 1, sheenColor: new THREE.Color('#7ff0e0'), sheenRoughness: 0.3 }));
  const rest = Float32Array.from(tail.geometry.attributes.position!.array);
  const [low, high] = [new THREE.Color('#2bb5a8'), new THREE.Color('#f3e6c9')];
  tail.geometry.setAttribute('color', new THREE.BufferAttribute(Float32Array.from({ length: rest.length }, (_, i) => {
    const c = low.clone().lerp(high, THREE.MathUtils.smoothstep(rest[i - (i % 3) + 1]!, 0, 0.62));
    return [c.r, c.g, c.b][i % 3]!;
  }), 3));

  const edge: [number, number][] = [[0.318, 0.8], [0.315, 0.88], [0.375, 1.04], [0.385, 1.14], [0.34, 1.25], [0.24, 1.32]];
  const gap = 0.4;
  const trim = [-1, 1].map((s) => mesh(taper(edge.map(([r, y]) => v3(Math.sin(gap) * r * s, y, Math.cos(gap) * r)), () => 0.013, 40, 10), gold));
  const buttons = copies(4, new THREE.SphereGeometry(0.014, 12, 10), gold, (o, i) => { o.position.set(0, 0.9 + i * 0.1, [0.31, 0.345, 0.372, 0.35][i]!); });
  const torso = group(
    mesh(lathe([[0.28, 0.72], [0.295, 0.84], [0.355, 1.04], [0.365, 1.14], [0.32, 1.25], [0.2, 1.33], [0.12, 1.36]]), kurta),
    mesh(lathe(edge, 56, gap, Math.PI * 2 - gap * 2), cloth(PINK, '#ff86b2')), ...trim, buttons,
  );
  torso.scale.z = 0.76;
  const sash = mesh(new THREE.TorusGeometry(0.29, 0.055, 18, 56).rotateX(Math.PI / 2), cloth('#e3a02b', '#ffe2a0'), 0, 0.77);
  sash.scale.set(1, 1.25, 0.8);
  const buckle = group(mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.03, 36).rotateX(Math.PI / 2), gold), ball(0.036, glaze('#a80f35', 0.08), 0, 0, 0.014));
  buckle.position.set(0, 0.775, 0.285);
  const neck = mesh(new THREE.CylinderGeometry(0.115, 0.14, 0.2, 28), skin, 0, 1.4);
  const beads = copies(26, new THREE.SphereGeometry(0.021, 12, 10), gold, (o, i) => {
    const a = (i / 26) * Math.PI * 2;
    o.position.set(Math.sin(a) * 0.19, 1.315 - Math.max(0, Math.cos(a)) * 0.085, Math.cos(a) * 0.19 + Math.max(0, Math.cos(a)) * 0.085);
  });
  const face = buildHead(skin);
  face.head.position.y = 1.72;
  const arms = [buildArm(-1, skin, kurta), buildArm(1, skin, kurta)];
  const magic = steam(9, 0.95, 0.24, 0.3);
  const sparks = Array.from({ length: 12 }, () => new THREE.Sprite(new THREE.SpriteMaterial({ color: '#ffd873', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })));
  const body = group(tail, torso, sash, buckle, neck, beads, face.head, ...arms.map((a) => a.root), ...sparks);
  const root = group(body, magic.root);

  const hands = [v3(-0.52, 0.74, 0.34), v3(0.52, 0.74, 0.34)];
  const pose = { tilt: 0, open: 0, brow: 0, hop: 0, lid: 0 };

  /** One frame. `ease` is 1 for a still picture, smaller for smooth motion. */
  const move = (t: number, ease: number, mood: Mood, waving: boolean, look: THREE.Vector2) => {
    const p = tail.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i += 1) {
      const y = rest[i * 3 + 1]!;
      const free = Math.max(0, 0.78 - y) * Math.max(0, y + 0.12);
      p.setX(i, rest[i * 3]! + Math.sin(t * 2 + y * 6) * 0.28 * free);
      p.setZ(i, rest[i * 3 + 2]! + Math.cos(t * 1.6 + y * 5) * 0.2 * free);
    }
    p.needsUpdate = true;

    const L = v3(-0.52, 0.74 + Math.sin(t * 1.7) * 0.025, 0.34);
    const R = v3(0.52, 0.74 + Math.sin(t * 1.7 + 0.8) * 0.025, 0.34);
    let [tilt, open, brow, hop, lid] = [Math.sin(t * 0.8) * 0.03, 0, 0, 0, 0];
    if (mood === 'thinking') { R.set(0.15, 1.36, 0.42); L.set(-0.02, 0.95, 0.42); tilt = 0.13; brow = 0.025; }
    if (mood === 'talking') { open = 0.25 + 0.75 * Math.abs(Math.sin(t * 9) * Math.sin(t * 5.3)); R.set(0.62, 1.08 + Math.sin(t * 3.5) * 0.09, 0.42); L.set(-0.58, 0.92 + Math.sin(t * 2.7) * 0.06, 0.44); brow = 0.012; }
    if (mood === 'happy') { L.set(-0.62, 1.66 + Math.sin(t * 7) * 0.05, 0.2); R.set(0.62, 1.66 - Math.sin(t * 7) * 0.05, 0.2); open = 0.75; hop = Math.abs(Math.sin(t * 4.5)) * 0.08; brow = 0.03; }
    if (mood === 'worried') { L.set(-0.07, 0.95, 0.44); R.set(0.07, 0.95, 0.44); tilt = -0.08; brow = -0.01; lid = 0.12; }
    if (mood === 'listening') { R.set(0.47, 1.66, 0.12); tilt = -0.17; brow = 0.03; }
    // Hands over the eyes while a password is typed.
    if (mood === 'shy') { L.set(-0.13, 1.63, 0.45); R.set(0.13, 1.63, 0.45); tilt = 0.06; lid = 1.9; }
    else if (waving) R.set(0.6 + Math.sin(t * 10) * 0.12, 1.68, 0.25);
    [L, R].forEach((target, i) => arms[i]!.reach(hands[i]!.lerp(target, ease)));
    pose.tilt += (tilt - pose.tilt) * ease;
    pose.open += (open - pose.open) * Math.min(1, ease * 2.5);
    pose.brow += (brow - pose.brow) * ease;
    pose.hop += (hop - pose.hop) * ease;
    pose.lid += (lid - pose.lid) * ease;

    body.position.y = Math.sin(t * 1.5) * 0.03 + pose.hop;
    torso.scale.x = 1 + Math.sin(t * 1.7) * 0.008;
    face.head.rotation.set((mood === 'thinking' ? -0.12 : 0) + look.y * 0.12, -0.18 + look.x * 0.36, pose.tilt);
    const blink = t % 4.1 < 0.13;
    face.eyes.forEach((e) => {
      e.eyeball.rotation.set(look.y * 0.22 - (mood === 'thinking' ? 0.3 : 0), look.x * 0.32 + 0.1, 0);
      e.lid.rotation.x = blink ? 1.25 : -0.78 + pose.lid;
    });
    face.brows.forEach((b, i) => { b.position.y = 0.145 + pose.brow; b.rotation.z = (i ? 1 : -1) * (mood === 'worried' ? -0.3 : 0.02); });
    face.smile.visible = pose.open < 0.15;
    face.smile.scale.y = mood === 'worried' ? -1 : 1;
    face.mouth.visible = !face.smile.visible;
    face.mouth.scale.set(1.3, Math.max(0.15, pose.open * 0.8), 0.7);
    magic.move(t, 1);
    const glow = mood === 'happy' || mood === 'thinking';
    sparks.forEach((s, i) => {
      const a = t * 1.3 + i * 2.4;
      s.visible = glow;
      s.position.set(Math.cos(a) * (0.6 + (i % 3) * 0.12), 0.7 + ((i * 0.37 + t * 0.35) % 1.8), Math.sin(a) * 0.55);
      s.scale.setScalar(0.05 + 0.05 * Math.abs(Math.sin(t * 5 + i)));
    });
  };
  return { root, move };
}
