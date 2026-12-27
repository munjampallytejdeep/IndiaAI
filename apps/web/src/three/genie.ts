/**
 * Genie: a realistic person (Microsoft Rocketbox, MIT) in silk and a turban, with motion-captured movement,
 * lip movement and a trail of smoke. One stage lives for the whole visit and moves between places on the page.
 * It only acts out what already happened on the page; it never decides or reports anything.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { softwareGraphics, cloth, copies, group, mat, mesh, paint, puff, random } from './kit.ts';
import { layTable } from './table.ts';
import { SIGN_ENDS, createSign, type Sign } from './sign.ts';

/** welcome: the whole login page, with dishes circling Genie. table: behind the laid table. tall: smoke and all. bust: head and shoulders. */
export type Shot = 'welcome' | 'table' | 'tall' | 'bust';
export type Move = 'idle' | 'wave' | 'present' | 'nod' | 'think' | 'clap';
export type Mood = 'warm' | 'glad' | 'thinking' | 'sorry' | 'shy';
export interface Stage {
  show(host: HTMLElement, shot: Shot): void;
  move(move: Move): void;
  /** Colour of the evening behind Genie, one for each step of the login page. */
  grade(step: number): void;
  mood(mood: Mood): void;
  /** Move the lips through these words. Without a voice the pace is a normal speaking pace. */
  say(text: string): void;
  /** The voice has reached this letter. */
  at(letter: number): void;
  quiet(): void;
  /** Look at a point of the window, or follow the pointer again. */
  look(point: { x: number; y: number } | null): void;
}

/** Wall, light from behind, light from the front. */
const GRADES = [
  ['#ffd9a8', '#ff9a4a', '#ffe6c8'], ['#ffb060', '#ffb13d', '#ffe2bd'], ['#ff9d6b', '#ff7a3d', '#ffe3d0'], ['#ffd27a', '#ffc04a', '#fff0cf'], ['#ff8a5c', '#ff5f3a', '#ffe0d0'],
] as const;
const LETTERS_PER_SECOND = 15;
const SOUNDS: [RegExp, string][] = [
  [/[pbm]/, 'PP'], [/[fv]/, 'FF'], [/[td]/, 'DD'], [/[kgcqx]/, 'KK'], [/[jy]/, 'CH'], [/[sz]/, 'SS'], [/[nl]/, 'NN'], [/r/, 'RR'], [/[ah]/, 'AA'], [/e/, 'E'], [/i/, 'I'], [/[o0-9]/, 'O'], [/[uw]/, 'U'],
];
const soundOf = (letter: string) => SOUNDS.find(([r]) => r.test(letter))?.[1] ?? '';
const FACES: Record<Mood, Record<string, number>> = {
  warm: { smileL: 0.55, smileR: 0.55, cheekL: 0.25, cheekR: 0.25 },
  glad: { smileL: 0.85, smileR: 0.85, cheekL: 0.6, cheekR: 0.6, browL: 0.35, browR: 0.35, browUp: 0.2, squintL: 0.25, squintR: 0.25 },
  thinking: { smileL: 0.12, smileR: 0.12, browL: 0.5, browUp: 0.15, frownR: 0.25 },
  sorry: { browUp: 0.8, sadL: 0.35, sadR: 0.35 },
  shy: { smileL: 0.5, smileR: 0.5, cheekL: 0.4, cheekR: 0.4, blinkL: 1, blinkR: 1 },
};

/** A wound turban. Folds climb from each side and cross over the brow, as a safa is tied. */
function turban() {
  const [around, up] = [220, 110];
  const g = new THREE.SphereGeometry(1, around, up, 0, Math.PI * 2, 0, Math.PI * 0.62);
  const p = g.attributes.position as THREE.BufferAttribute;
  const shade = new Float32Array(p.count * 3);
  const [silk, border] = [new THREE.Color('#c8611a'), new THREE.Color('#e9b44c')];
  const c = new THREE.Color();
  for (let i = 0; i < p.count; i += 1) {
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
    const side = Math.atan2(x, z);
    // Two sets of folds, one rising to the left and one to the right; the higher one lies on top.
    const fold = (lean: number, count: number) => {
      const k = (y * 0.95 + lean * Math.sin(side * 0.5) * 0.62 + 0.9) * count;
      const f = k - Math.floor(k);
      return { h: Math.pow(Math.sin(Math.PI * Math.min(1, f * 1.08)), 0.55), f };
    };
    const [a, b] = [fold(1, 6), fold(-1, 6)];
    const over = THREE.MathUtils.smoothstep(x * 0.9 + y * 0.35 + 0.05, -0.04, 0.04);
    const h = a.h * over + b.h * (1 - over);
    const f = over > 0.5 ? a.f : b.f;
    const crown = THREE.MathUtils.smoothstep(y, 0.75, 1);
    const swell = 1 + 0.1 * h * (1 - crown * 0.7) + 0.07 * Math.sin(Math.acos(THREE.MathUtils.clamp(y, -1, 1)) * 1.6) + 0.004 * Math.sin(side * 23 + y * 40);
    p.setXYZ(i, x * swell * 10.6, y * swell * 9.4, z * swell * 12.1);
    c.copy(silk).multiplyScalar(0.55 + 0.45 * h);
    if (f > 0.8 && f < 0.93 && crown < 0.5) c.lerp(border, 0.85);
    c.toArray(shade, i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(shade, 3));
  g.computeVertexNormals();
  const silkCloth = cloth('#ffffff', '#ffd9a0');
  silkCloth.vertexColors = true;
  silkCloth.roughness = 0.6;
  const wrap = mesh(g, silkCloth);

  const gold = mat('#e2ab4a', 0.24, 1);
  const stone = new THREE.MeshPhysicalMaterial({ color: '#9c1420', roughness: 0.06, clearcoat: 1, envMapIntensity: 1.6 });
  const pearl = mat('#f6efe2', 0.22, 0.05);
  const brooch = group(mesh(new THREE.TorusGeometry(1.15, 0.2, 12, 40), gold), mesh(new THREE.SphereGeometry(1, 24, 16).scale(1, 1, 0.5), stone), copies(14, new THREE.SphereGeometry(0.24, 12, 10), pearl, (o, i) => { o.position.set(Math.cos(i / 14 * Math.PI * 2) * 1.62, Math.sin(i / 14 * Math.PI * 2) * 1.62, 0); }));
  // A spray of fine feathers.
  const quills = group(...Array.from({ length: 9 }, (_, i) => {
    const s = (i - 4) / 4;
    const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(0, 1, -0.3), new THREE.Vector3(s * 1.1, 5, -0.6), new THREE.Vector3(s * 3.2, 7.6 - Math.abs(s) * 1.6, -1.8));
    const q = mesh(new THREE.TubeGeometry(curve, 14, 0.07, 6), mat('#f4ead6', 0.7));
    const tip = mesh(new THREE.SphereGeometry(0.34, 10, 8).scale(0.7, 1.5, 0.4), mat('#f8f1e2', 0.8));
    tip.position.copy(curve.getPoint(1));
    return group(q, tip);
  }));
  const jewel = group(brooch, quills);
  jewel.position.set(0, 2.6, 13.1);
  jewel.rotation.x = -0.16;
  jewel.scale.setScalar(0.92);
  const all = group(wrap, jewel);
  all.position.set(0, 174.6, 1.6);
  all.rotation.x = -0.13;
  return all;
}

/** Pearls laid on the chest: each bead is dropped straight onto the cloth. */
function pearls(body: THREE.Object3D) {
  const ray = new THREE.Raycaster();
  const spots: [THREE.Vector3, number][] = [];
  for (const [wide, drop, size, n] of [[7.6, 13, 0.42, 44], [9, 22, 0.5, 54]] as const) {
    for (let i = 0; i <= n; i += 1) {
      const t = (i / n) * 2 - 1;
      const from = new THREE.Vector3(t * wide, 151.5 - drop * (1 - Math.abs(t) ** 2.3), 60);
      ray.set(from, new THREE.Vector3(0, 0, -1));
      const hit = ray.intersectObject(body, false)[0];
      if (hit) spots.push([hit.point.add(new THREE.Vector3(0, 0, size * 0.7)), size]);
    }
  }
  const strands = copies(Math.max(1, spots.length), new THREE.SphereGeometry(1, 14, 10), mat('#f4ecdd', 0.24, 0.05), (o, i) => { if (spots[i]) { o.position.copy(spots[i][0]); o.scale.setScalar(spots[i][1]); } });
  const low = spots.reduce<THREE.Vector3 | null>((a, [p]) => (a && a.y < p.y ? a : p), null) ?? new THREE.Vector3(0, 130, 14);
  const pendant = group(mesh(new THREE.SphereGeometry(1.05, 20, 14).scale(0.8, 1.1, 0.45), new THREE.MeshPhysicalMaterial({ color: '#9c1420', roughness: 0.06, clearcoat: 1 })), mesh(new THREE.TorusGeometry(1.05, 0.2, 10, 32).scale(0.84, 1.14, 1), mat('#e2ab4a', 0.24, 1)));
  pendant.position.copy(low).add(new THREE.Vector3(0, -1.5, 0.3));
  return group(strands, pendant);
}

/** A restaurant in the evening, far out of focus. */
function evening() {
  const r = random('evening');
  const picture = paint(1024, 512, (c) => {
    const wall = c.createRadialGradient(560, 250, 20, 520, 270, 620);
    wall.addColorStop(0, '#6a4526');
    wall.addColorStop(0.45, '#352114');
    wall.addColorStop(1, '#0d0906');
    c.fillStyle = wall;
    c.fillRect(0, 0, 1024, 512);
    c.filter = 'blur(2.500px)';
    for (let i = 0; i < 70; i += 1) {
      const [x, y, size] = [r() * 1024, 60 + r() * r() * 330, 4 + r() * 13];
      const warm = r();
      const colour = warm > 0.86 ? '255,214,150' : warm > 0.4 ? '255,190,105' : '255,150,70';
      const disc = c.createRadialGradient(x, y, 0, x, y, size);
      const strength = 0.1 + r() * 0.3;
      disc.addColorStop(0, `rgba(${colour},${strength})`);
      disc.addColorStop(0.82, `rgba(${colour},${strength * 1.25})`);
      disc.addColorStop(1, `rgba(${colour},0)`);
      c.fillStyle = disc;
      c.fillRect(x - size, y - size, size * 2, size * 2);
    }
  });
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(9.500, 4.750), new THREE.MeshBasicMaterial({ map: picture, toneMapped: false }));
  wall.position.set(0, 0.55, -3.6);
  return wall;
}

/** Everything below the waist thins out into smoke. Heights are in metres above where Genie's feet would be. */
function fade(material: THREE.MeshStandardMaterial) {
  material.transparent = true;
  material.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying float vHigh;').replace('#include <project_vertex>', '#include <project_vertex>\nvHigh = transformed.y * 0.01;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vHigh;').replace('#include <opaque_fragment>', 'diffuseColor.a *= smoothstep(0.76, 1.04, vHigh);\n#include <opaque_fragment>');
  };
}

/** Real photos of dishes, each on a brass plate, circling Genie on a tilted ring. */
const PLATES = ['masala-dosa', 'veg-dum-biryani', 'gulab-jamun', 'paneer-butter-masala', 'pani-puri', 'veg-hakka-noodles', 'idli-sambar', 'chole-bhature'];
async function platter() {
  const pictures = new THREE.TextureLoader();
  const photos = await Promise.all(PLATES.map((p) => pictures.loadAsync(`/photos/${p}.webp`)));
  const brass = mat('#d9a24a', 0.26, 1);
  const outline = [[0, -0.02], [0.09, -0.02], [0.14, -0.004], [0.168, 0.014], [0.176, 0.016], [0.17, 0.006], [0.14, -0.014], [0.09, -0.03], [0, -0.03]] as const;
  const dish = new THREE.LatheGeometry(outline.map(([x, y]) => new THREE.Vector2(x, y)), 72).rotateX(Math.PI / 2);
  const plates = photos.map((photo) => {
    photo.colorSpace = THREE.SRGBColorSpace;
    photo.anisotropy = 8;
    // The photos are 4:3; the plate takes the square in the middle.
    photo.repeat.set(0.72, 0.96);
    photo.offset.set(0.14, 0.02);
    const food = mesh(new THREE.CircleGeometry(0.15, 72), new THREE.MeshStandardMaterial({ map: photo, roughness: 0.55, envMapIntensity: 0.7 }), 0, 0, 0.004);
    return group(mesh(dish, brass), food);
  });
  const root = group(...plates);
  const move = (time: number, open: number, eye: THREE.Vector3) => plates.forEach((p, i) => {
    const a = (i / plates.length) * Math.PI * 2 + time * 0.16 + (1 - open) * 4;
    const front = Math.cos(a);
    // The near side of the ring is low, so a plate never crosses Genie's face.
    p.position.set(Math.sin(a) * 1.02 * open, 0.66 - front * 0.4 + Math.sin(time * 0.9 + i * 2) * 0.02, -0.72 + front * 0.62 * open);
    p.scale.setScalar(Math.max(0.001, open * (0.92 + front * 0.1)));
    p.lookAt(eye.x * 0.6, eye.y + 0.9, eye.z);
    p.rotateZ(Math.sin(time * 0.35 + i) * 0.25);
  });
  return { root, move };
}

/** Sparks drifting up from the table. */
function embers(count: number) {
  const r = random('embers');
  const seeds = Array.from({ length: count }, () => ({ x: (r() - 0.5) * 3.6, z: -1.8 + r() * 2.1, speed: 0.05 + r() * 0.11, at: r(), sway: 0.03 + r() * 0.09 }));
  const spots = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
  const g = new THREE.BufferGeometry().setAttribute('position', spots);
  const root = new THREE.Points(g, new THREE.PointsMaterial({ map: puff(), color: '#ffb84d', size: 0.035, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
  root.frustumCulled = false;
  const move = (time: number) => {
    seeds.forEach((s, i) => { const t = (s.at + time * s.speed) % 1; spots.setXYZ(i, s.x + Math.sin(time * 0.7 + i) * s.sway, -0.1 + t * 1.8, s.z); });
    spots.needsUpdate = true;
  };
  return { root, move };
}

function smoke(count: number) {
  const puffs = Array.from({ length: count }, () => new THREE.Sprite(new THREE.SpriteMaterial({ map: puff(), color: '#efcfa9', transparent: true, depthWrite: false, opacity: 0 })));
  const root = group(...puffs);
  /** burst above 0 is the thick cloud Genie arrives in. */
  const move = (time: number, burst = 0) => puffs.forEach((s, i) => {
    const t = (time * 0.11 + i / count) % 1;
    const wide = 0.035 + 0.2 * t ** 1.3;
    s.position.set(Math.sin(t * 5.2 + time * 0.35) * 0.11 * (1 - t) + Math.sin(i * 7.3) * wide * 0.75, 0.06 + t * 0.95, Math.cos(i * 4.1) * wide * 0.45 + 0.05);
    s.position.y += burst * 0.25;
    s.scale.setScalar((0.1 + wide * 1.7) * (1 + burst * 1.6));
    s.material.rotation = i + time * 0.2;
    s.material.opacity = Math.sin(Math.PI * Math.min(1, t * 1.04)) ** 0.7 * (0.5 + burst * 0.3);
  });
  return { root, move };
}

/**
 * Draws a few objects per frame before the scene is shown. Their textures and shaders reach the graphics chip in
 * small steps, so a customer who is already typing never feels a pause.
 */
async function warm(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, part: THREE.Object3D) {
  const things: THREE.Object3D[] = [];
  part.traverse((o) => { if (o instanceof THREE.Mesh || o instanceof THREE.Sprite || o instanceof THREE.Points) things.push(o); });
  // Layer 1 is one the camera does not see.
  things.forEach((o) => o.layers.set(1));
  try {
    for (let i = 0; i < things.length; i += 3) {
      const few = things.slice(i, i + 3);
      few.forEach((o) => o.layers.set(0));
      renderer.render(scene, camera);
      few.forEach((o) => o.layers.set(1));
      await new Promise((r) => setTimeout(r));
    }
  } finally {
    things.forEach((o) => o.layers.set(0));
  }
}

/** Throws when WebGL is unavailable; the page then shows a picture. */
export async function createStage(): Promise<Stage> {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  const lowPower = softwareGraphics(renderer);
  renderer.setPixelRatio(lowPower ? 0.55 : Math.min(window.devicePixelRatio, 1.75));
  // Reading these reports stops the page until each shader is ready.
  renderer.debug.checkShaderErrors = import.meta.env.DEV;
  renderer.shadowMap.enabled = !lowPower;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(26, 1, 0.05, 20);
  const sun = new THREE.DirectionalLight('#ffe6c8', 2.6);
  sun.position.set(-1.3, 1.7, 1.5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -1.2, right: 1.2, top: 1.3, bottom: -1.1, near: 0.2, far: 5 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.006;
  sun.shadow.radius = 4;
  const rim = new THREE.DirectionalLight('#ffb27a', 1.5);
  rim.position.set(1.4, 1.2, -1.6);
  /** Light that the sparks and the new sign throw on Genie. */
  const glow = new THREE.PointLight('#ff9038', 0, 3, 1.6);
  scene.add(sun, rim, glow);

  const pictures = new THREE.TextureLoader();
  const skin = async (file: string, color = false) => { const t = await pictures.loadAsync(`/genie/${file}.webp`); if (color) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; };
  const [light, table, model, face, faceN, dress, dressN, dressM] = await Promise.all([
    lowPower ? null : new HDRLoader().loadAsync('/scene/light.hdr'),
    lowPower ? { root: new THREE.Group(), move: () => {} } : layTable(), new GLTFLoader().loadAsync('/genie/genie.gltf'),
    skin('head', true), skin('head_n'), skin('body', true), skin('body_n'), skin('body_mr'),
  ]);
  if (light) {
    light.mapping = THREE.EquirectangularReflectionMapping;
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromEquirectangular(light).texture;
    light.dispose();
    pmrem.dispose();
  } else {
    scene.add(new THREE.HemisphereLight('#fff1dc', '#75563b', 1.3));
  }
  scene.background = new THREE.Color('#0d0906');
  scene.environmentIntensity = 0.75;
  scene.environmentRotation.y = 1.2;
  const wall = evening();
  scene.add(wall);
  const sparks = embers(110);
  sparks.root.visible = false;
  scene.add(sparks.root);
  const tint = GRADES[0].map((c) => new THREE.Color(c));
  const goal = GRADES[0].map((c) => new THREE.Color(c));

  // The table top is the floor of this scene; Genie floats behind it.
  const person = model.scene;
  const genie = group(person);
  person.scale.setScalar(0.01);
  person.updateMatrixWorld(true);
  const head = person.getObjectByName('head') as THREE.SkinnedMesh;
  const body = person.getObjectByName('body') as THREE.SkinnedMesh;
  head.material = new THREE.MeshPhysicalMaterial({ map: face, normalMap: faceN, roughness: 0.52, sheen: 0.25, sheenRoughness: 0.5, sheenColor: new THREE.Color('#c97b5a') });
  const silk = new THREE.MeshStandardMaterial({ map: dress, normalMap: dressN, roughnessMap: dressM, metalnessMap: dressM, metalness: 1, roughness: 1 });
  fade(silk);
  body.material = silk;
  for (const m of [head, body]) { m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; }
  const bone = (name: string) => person.getObjectByName(`Bip01${name}`)!;
  const [neck, skull, eyeL, eyeR] = [bone('_Neck'), bone('_Head'), bone('_LEye'), bone('_REye')];
  /** Put something made in the model's own standing coordinates onto a bone. */
  const wear = (thing: THREE.Object3D, on: THREE.Object3D) => { person.add(thing); person.updateMatrixWorld(true); on.attach(thing); };
  person.scale.setScalar(1);
  person.updateMatrixWorld(true);
  const strands = pearls(body);
  wear(turban(), skull);
  wear(strands, bone('_Spine2'));
  person.scale.setScalar(0.01);
  const mist = smoke(34);
  genie.add(mist.root);
  scene.add(genie, table.root);

  const mixer = new THREE.AnimationMixer(person);
  const clips = new Map(model.animations.map((c) => [c.name, mixer.clipAction(c)]));
  const rest = new Map([eyeL, eyeR].map((b) => [b, b.quaternion.clone()]));
  let playing = clips.get('idle')!;
  playing.play();
  const play = (name: string, loop: boolean) => {
    const next = clips.get(name)!;
    if (next === playing) { if (!loop) next.reset().play(); return; }
    next.reset().setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
    next.clampWhenFinished = true;
    next.play();
    playing.crossFadeTo(next, 0.45, false);
    playing = next;
  };
  mixer.addEventListener('finished', (e) => { if (e.action === playing && playing !== clips.get('think')) play('idle', true); });

  const still = lowPower ? { matches: true } : window.matchMedia('(prefers-reduced-motion: reduce)');
  const pointer = new THREE.Vector2(0.5, 0.5);
  let held: { x: number; y: number } | null = null;
  let mood: Mood = 'warm';
  let words = '';
  let letter = 0;
  let shot: Shot = 'table';
  let host: HTMLElement | null = null;
  let seen = true;
  let time = 0;
  let last = 0;
  let blink = 2;
  let ring: Awaited<ReturnType<typeof platter>> | null = null;
  let ringAsked = false;
  let sign: Sign | null = null;
  let signAsked = false;
  /** Seconds since the first spark. The opening plays once a visit; afterwards the sign just hangs there. */
  let signClock = 0;
  const hands = ['_L_Hand', '_R_Hand'].map((n) => bone(n) as THREE.Object3D | undefined);
  const source = new THREE.Vector3();
  const [handA, handB] = [new THREE.Vector3(), new THREE.Vector3()];
  /** 0 before Genie rises out of the smoke, 1 once everything is in place. */
  let arrived = 1;
  const gaze = new THREE.Vector2();
  const weights = head.morphTargetInfluences!;
  const index = head.morphTargetDictionary!;

  const [q, turnQ, euler] = [new THREE.Quaternion(), new THREE.Quaternion(), new THREE.Euler()];
  const turn = (b: THREE.Object3D, yaw: number, pitch: number) => {
    b.parent!.getWorldQuaternion(q);
    turnQ.setFromEuler(euler.set(pitch, yaw, 0, 'YXZ'));
    b.quaternion.premultiply(q.clone().invert().multiply(turnQ).multiply(q));
  };

  const express = (dt: number) => {
    const want: Record<string, number> = { ...FACES[mood] };
    if (words) {
      const now = soundOf(words[Math.floor(letter)] ?? '');
      if (now) want[now] = 0.85;
      want.smileL = (want.smileL ?? 0) * 0.6;
      want.smileR = (want.smileR ?? 0) * 0.6;
      if (/[.!?]/.test(words[Math.floor(letter) - 3] ?? '')) want.browUp = 0.3;
    }
    if (time > blink) { want.blinkL = want.blinkR = 1; if (time > blink + 0.11) blink = time + 1.8 + Math.random() * 3.6; }
    for (const [name, i] of Object.entries(index)) {
      const speed = name.startsWith('blink') ? 34 : /^[A-Z]/.test(name) ? 17 : 6;
      weights[i] = weights[i]! + ((want[name] ?? 0) - weights[i]!) * (1 - Math.exp(-dt * speed));
    }
  };
  const aim = (dt: number) => {
    const box = renderer.domElement.getBoundingClientRect();
    const target = held ?? { x: pointer.x * window.innerWidth, y: pointer.y * window.innerHeight };
    const x = THREE.MathUtils.clamp((target.x - box.left - box.width / 2) / 620, -1, 1);
    const y = THREE.MathUtils.clamp((target.y - box.top - box.height * 0.35) / 520, -1, 1);
    // Eyes stay near the customer while thinking with a hand at the face.
    const calm = playing === clips.get('think') ? 0.35 : 1;
    gaze.lerp(new THREE.Vector2(x, y).multiplyScalar(calm), 1 - Math.exp(-dt * 5));
    for (const [b, r] of rest) b.quaternion.copy(r);
    turn(neck, gaze.x * 0.2, gaze.y * 0.08);
    neck.updateMatrixWorld(true);
    turn(skull, gaze.x * 0.26, gaze.y * 0.15);
    skull.updateMatrixWorld(true);
    for (const b of [eyeL, eyeR]) turn(b, gaze.x * 0.24, gaze.y * 0.13);
  };
  /** 1 while the sign takes shape and holds, 0 before and after. */
  const drama = () => (sign ? THREE.MathUtils.smoothstep(signClock, 0, 1.2) * (1 - THREE.MathUtils.smoothstep(signClock, 4, SIGN_ENDS)) : 0);
  const frameUp = () => {
    const wide = camera.aspect;
    const sway = still.matches ? 0 : Math.sin(time * 0.23) * 0.035;
    if (shot === 'welcome') {
      const far = Math.max(3.05, 2.5 / Math.min(wide, 1.4) + 1.1) + (1 - arrived) * 0.9 - 0.3 * drama();
      camera.position.set(sway * 1.6, 0.8, far);
      camera.lookAt(0, 0.6, -0.5);
    } else if (shot === 'table') {
      // Wide banners put Genie on the right, beside the words.
      const far = wide > 1.6 ? 2.75 : wide > 1.2 ? 2.95 : 3.55;
      camera.position.set(sway + 0.1, 0.62, far - 0.6);
      camera.lookAt(0.02, wide > 1.6 ? 0.4 : 0.36, -0.4);
    } else if (shot === 'tall') {
      const far = Math.max(4.1, 1.95 / wide);
      camera.position.set(sway, 0.38, far - 0.62);
      camera.lookAt(0, 0.17, -0.62);
    } else {
      camera.position.set(sway * 0.5, 0.86, 0.62);
      camera.lookAt(0, 0.8, -0.62);
    }
  };
  const draw = (dt: number) => {
    if (!host?.clientWidth || !host.clientHeight) return;
    mixer.update(dt);
    if (still.matches) arrived = 1;
    else if (arrived < 1) arrived = Math.min(1, arrived + dt / 2.6);
    const rise = 1 - (1 - arrived) ** 3;
    genie.position.set(0, (still.matches ? 0 : Math.sin(time * 1.1) * 0.012) - 0.86 - (1 - rise) * 0.75, -0.62);
    tint.forEach((c, i) => c.lerp(goal[i]!, 1 - Math.exp(-dt * 2.2)));
    wall.material.color.copy(tint[0]!);
    rim.color.copy(tint[1]!);
    sun.color.copy(tint[2]!);
    const dark = shot === 'welcome' ? drama() : 0;
    sun.intensity = 2.6 * (1 - 0.55 * dark);
    wall.material.color.multiplyScalar(1 - 0.5 * dark);
    glow.intensity = dark * (1.1 + 0.25 * Math.sin(time * 17) * Math.sin(time * 7.3));
    if (sign && shot === 'welcome') {
      if (still.matches) signClock = SIGN_ENDS + 1;
      else if (arrived > 0.45) { if (signClock === 0) play('present', false); signClock += dt; }
      if (hands[0] && hands[1]) source.addVectors(hands[0].getWorldPosition(handA), hands[1].getWorldPosition(handB)).multiplyScalar(0.5);
      else source.set(0, 0.45, -0.45);
      sign.move(signClock, still.matches ? 0 : time, source);
      glow.position.copy(sign.root.position).setZ(sign.root.position.z + 0.12);
    }
    if (shot === 'welcome') {
      sparks.move(still.matches ? 3 : time);
      ring?.move(still.matches ? 0.6 : time, THREE.MathUtils.smoothstep(arrived, 0.3, 1), camera.position);
    }
    genie.updateMatrixWorld(true);
    aim(dt);
    express(dt);
    mist.move(still.matches ? 3 : time, 1 - rise);
    if (table.root.visible) table.move(still.matches ? 1.4 : time);
    frameUp();
    renderer.render(scene, camera);
  };
  let lastFrame = "";
  const fit = () => {
    if (!host?.clientWidth || !host.clientHeight) return;
    const [w, h] = [host.clientWidth, host.clientHeight];
    // A software renderer only needs one still per pose and size.
    const frameKey = [shot, w, h].join(':');
    if (lowPower && lastFrame === frameKey) return;
    lastFrame = frameKey;
    // At most about two million pixels, so a very large screen stays smooth.
    renderer.setPixelRatio(lowPower ? 0.55 : Math.min(window.devicePixelRatio, 1.75, Math.max(0.75, Math.sqrt(2.1e6 / (w * h)))));
    renderer.setSize(w, h);
    camera.aspect = w / h;
    if (shot === 'table' && camera.aspect > 1.2) camera.setViewOffset(w, h, w * (camera.aspect > 1.6 ? -0.3 : -0.24), 0, w, h);
    // On a wide login page Genie stands left of the form.
    else if (shot === 'welcome' && camera.aspect > 1.35) camera.setViewOffset(w, h, w * 0.17, 0, w, h);
    else camera.clearViewOffset();
    camera.updateProjectionMatrix();
    draw(lowPower ? 3 : 0);
  };
  /** With reduced motion nothing moves by itself: each change is drawn once, already settled. */
  const settle = () => { if (!lowPower && still.matches) { blink = Infinity; time += 0.01; draw(3); } };
  const step = (now: number) => {
    requestAnimationFrame(step);
    if (!host || !seen || document.hidden || still.matches) return;
    // 30 frames a second for the full table, which is the heaviest picture.
    if ((shot === 'table' || shot === 'welcome') && now - last < 30) return;
    const dt = Math.min(0.06, (now - last) / 1000);
    last = now;
    time += dt;
    if (words) { letter += dt * LETTERS_PER_SECOND; if (letter > words.length) hush(); }
    draw(dt);
  };
  const hush = () => { words = ''; if (playing === clips.get('talk')) play('idle', true); };
  const size = new ResizeObserver(fit);
  const watch = new IntersectionObserver((e) => { seen = e.at(-1)!.isIntersecting; });
  watch.observe(renderer.domElement);
  window.addEventListener('pointermove', (e) => pointer.set(e.clientX / window.innerWidth, e.clientY / window.innerHeight), { passive: true });

  frameUp();
  await renderer.compileAsync(scene, camera).catch(() => {});
  if (!lowPower) await warm(renderer, scene, camera, scene);
  if (!lowPower) requestAnimationFrame(step);
  return {
    show(next, how) {
      if (host) size.unobserve(host);
      host?.classList.remove('ready');
      host = next;
      shot = how;
      const welcome = how === 'welcome';
      table.root.visible = !lowPower && (how === 'table' || welcome);
      sparks.root.visible = welcome;
      rim.intensity = welcome ? 3.4 : 1.5;
      if (ring) ring.root.visible = welcome;
      if (sign) sign.root.visible = welcome;
      next.classList.toggle('signed', welcome && sign !== null);
      if (welcome) arrived = 0;
      else { arrived = 1; GRADES[0].forEach((c, i) => goal[i]!.set(c)); }
      if (!lowPower && welcome && !signAsked) {
        signAsked = true;
        // Without the sign the page keeps its ordinary logo.
        createSign().then(async (s) => {
          await renderer.compileAsync(s.root, camera, scene);
          sign = s;
          s.root.visible = shot === 'welcome';
          scene.add(s.root);
          if (shot === 'welcome') host?.classList.add('signed');
          settle();
        }).catch(() => {});
      }
      if (!lowPower && welcome && !ringAsked) {
        ringAsked = true;
        // Only the login page needs these pictures. It is complete without them if one fails.
        platter().then(async (p) => {
          if (shot !== 'welcome') { ringAsked = false; return; }
          // Prepared in the background, so typing is never held up.
          await renderer.compileAsync(p.root, camera, scene);
          ring = p;
          p.root.visible = shot === 'welcome';
          scene.add(p.root);
          settle();
        }).catch(() => {});
      }
      next.appendChild(renderer.domElement);
      size.observe(next);
      fit();
      next.classList.add('ready');
      settle();
    },
    move(m) {
      // Going back to rest ends only the thinking pose; a wave or a sentence is finished first.
      if (still.matches || (m === 'idle' && playing !== clips.get('think'))) return;
      play(m, m === 'idle');
    },
    grade(n) { (GRADES[n] ?? GRADES[0]).forEach((c, i) => goal[i]!.set(c)); settle(); },
    mood(m) { mood = m; settle(); },
    say(text) {
      if (still.matches || !text) return;
      words = text.toLowerCase();
      letter = 0;
      if (playing === clips.get('idle') || playing === clips.get('think')) play(text.length > 30 ? 'talk' : 'nod', text.length > 30);
    },
    at(n) { if (words) letter = n; },
    quiet: hush,
    look(point) { held = point; },
  };
}
