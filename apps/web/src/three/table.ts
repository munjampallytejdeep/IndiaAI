/**
 * A laid table built from photo-scanned kitchenware (Poly Haven, CC0) under a photographed room light.
 * Decoration only: nothing on it says anything about the customer's order.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { discard, group, mesh, random, steam } from './kit.ts';

const at = (file: string) => `/scene/${file}`;
type Place = [model: string, x: number, z: number, scale: number, turn: number, lift?: number, tip?: number];
const PLACES: Place[] = [
  ['brass_pot_02', 0, -0.02, 1, 0.5], ['brass_pan_01', 0.33, 0.17, 1.5, -0.95], ['wooden_cutting_board', -0.37, 0.12, 0.86, 0.5],
  ['food_lime_01', -0.43, 0.14, 1, 0.4, 0.034, 1.5], ['food_lime_01', -0.35, 0.18, 0.94, 2.2, 0.034, 1.45], ['yellow_onion', -0.31, 0.07, 1.12, 0.8, 0.034],
  ['food_pomegranate_01', -0.27, -0.2, 1, 0.3], ['food_pomegranate_01', -0.38, -0.15, 0.92, 2.5],
  ['wooden_spoon', 0.12, 0.31, 1.05, 1.95], ['wooden_bowl_01', 0.3, -0.24, 0.72, 0], ['brass_pot_01', -0.06, -0.38, 0.75, 0.4], ['yellow_onion', 0.31, -0.25, 1, 2, 0.02], ['food_lime_01', 0.25, -0.22, 0.95, 1, 0.02, 1.4],
];

/** The surface of the food: a real dish photo on a slightly uneven disc. */
function serving(photo: THREE.Texture, radius: number, bumps: number, shine: number, seed: string) {
  const rings = new THREE.RingGeometry(0.0001, radius, 96, 30);
  const p = rings.attributes.position as THREE.BufferAttribute;
  const r = random(seed);
  // A few soft mounds, highest in the middle and flat against the rim.
  const mounds = Array.from({ length: 26 }, () => ({ a: r() * 7, d: Math.sqrt(r()) * 0.85, w: 0.12 + r() * 0.16, h: r() }));
  for (let i = 0; i < p.count; i += 1) {
    const [x, y] = [p.getX(i) / radius, p.getY(i) / radius];
    const edge = 1 - (x * x + y * y);
    const lump = mounds.reduce((n, m) => n + m.h * Math.exp(-((x - Math.cos(m.a) * m.d) ** 2 + (y - Math.sin(m.a) * m.d) ** 2) / m.w ** 2), 0);
    p.setZ(i, bumps * (0.5 * edge + 0.3 * lump) * Math.min(1, edge * 4));
  }
  rings.computeVertexNormals();
  const m = mesh(rings, new THREE.MeshPhysicalMaterial({ map: photo, color: '#d2c6b8', roughness: 0.5, bumpMap: photo, bumpScale: 0.8, clearcoat: shine, clearcoatRoughness: 0.3 }));
  m.rotation.x = -Math.PI / 2;
  return m;
}

export interface Scene3D { dispose(): void }

export function createTable(host: HTMLElement): Scene3D {
  // Throws when WebGL is unavailable; the page then shows its photo instead.
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  renderer.shadowMap.enabled = true;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  host.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#120c08');
  scene.fog = new THREE.Fog('#120c08', 1.7, 2.9);
  const camera = new THREE.PerspectiveCamera(30, 1, 0.05, 10);
  const sun = new THREE.DirectionalLight('#ffe2bd', 3.4);
  sun.position.set(-1.1, 1.5, 0.35);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -1.1, right: 1.1, top: 1.1, bottom: -1.1, near: 0.2, far: 4 });
  sun.shadow.bias = -0.0003;
  sun.shadow.normalBias = 0.004;
  sun.shadow.radius = 5;
  sun.shadow.autoUpdate = false;
  scene.add(sun);

  const still = window.matchMedia('(prefers-reduced-motion: reduce)');
  const wanted = new THREE.Vector2();
  const lean = new THREE.Vector2();
  const vapour = steam(7, 0.34, 0.075, 0.2);
  vapour.root.position.set(0, 0.1, -0.02);
  let ready = false;
  let gone = false;
  let seen = true;
  let time = 0;
  let last = 0;
  let frame = 0;

  const draw = () => {
    if (!ready || !host.clientWidth || !host.clientHeight) return;
    const wide = camera.aspect;
    // A narrow or tall frame needs more distance to hold the pot and the pan.
    const reach = wide > 1.6 ? 1.12 : wide > 1 ? 1.3 : 1.5;
    const swing = still.matches ? 0 : Math.sin(time * 0.16) * 0.07;
    const angle = 0.16 + swing + lean.x * 0.12;
    const height = 0.86 - lean.y * 0.06;
    camera.position.set(Math.sin(angle) * reach, height * reach, Math.cos(angle) * reach * 0.78);
    camera.lookAt(0.04, 0.02, -0.02);
    vapour.move(still.matches ? 1.4 : time);
    renderer.render(scene, camera);
  };
  const fit = () => {
    if (!host.clientWidth || !host.clientHeight) return;
    renderer.setSize(host.clientWidth, host.clientHeight);
    camera.aspect = host.clientWidth / host.clientHeight;
    // In a wide banner the words stand on the left, so the food moves to the right.
    if (camera.aspect > 1.6) camera.setViewOffset(host.clientWidth, host.clientHeight, host.clientWidth * -0.2, 0, host.clientWidth, host.clientHeight);
    else camera.clearViewOffset();
    camera.updateProjectionMatrix();
    draw();
  };
  const loop = (now: number) => {
    frame = requestAnimationFrame(loop);
    // 30 frames a second is smooth for so slow a movement and spares the battery.
    if (!ready || !seen || document.hidden || still.matches || now - last < 32) return;
    const dt = Math.min(0.06, (now - last) / 1000);
    last = now;
    time += dt;
    lean.lerp(wanted, 1 - Math.exp(-dt * 2));
    draw();
  };
  const follow = (e: PointerEvent) => wanted.set((e.clientX / window.innerWidth) * 2 - 1, (e.clientY / window.innerHeight) * 2 - 1);
  const size = new ResizeObserver(fit);
  size.observe(host);
  const watch = new IntersectionObserver(([e]) => { seen = e!.isIntersecting; });
  watch.observe(host);
  window.addEventListener('pointermove', follow, { passive: true });
  frame = requestAnimationFrame(loop);

  void (async () => {
    const pictures = new THREE.TextureLoader();
    const picture = async (file: string, color = true, repeat = 1) => {
      const t = await pictures.loadAsync(at(file));
      if (color) t.colorSpace = THREE.SRGBColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.setScalar(repeat);
      t.anisotropy = 8;
      return t;
    };
    const models = [...new Set(PLACES.map(([m]) => m))];
    const loader = new GLTFLoader();
    const [light, diff, nor, rough, curry, biryani, ...parts] = await Promise.all([
      new HDRLoader().loadAsync(at('light.hdr')), picture('wood_diff.webp', true, 3), picture('wood_nor.webp', false, 3), picture('wood_rough.webp', false, 3), picture('curry.webp'), picture('biryani.webp'),
      ...models.map((m) => loader.loadAsync(at(`${m}.gltf`))),
    ]);
    if (gone) return;
    light.mapping = THREE.EquirectangularReflectionMapping;
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromEquirectangular(light).texture;
    scene.environmentIntensity = 0.75;
    scene.environmentRotation.y = 1.2;
    light.dispose();
    pmrem.dispose();
    const top = mesh(new THREE.PlaneGeometry(6, 6).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: diff, normalMap: nor, roughnessMap: rough, color: '#b89a80' }));
    top.castShadow = false;
    scene.add(top);
    for (const [name, x, z, scale, turn, lift = 0, tip = 0] of PLACES) {
      const copy = parts[models.indexOf(name)]!.scene.clone();
      copy.traverse((o) => { if (o instanceof THREE.Mesh) { o.castShadow = true; o.receiveShadow = true; } });
      copy.rotation.z = tip;
      const box = new THREE.Box3().setFromObject(copy);
      copy.position.y = -box.min.y;
      const holder = group(copy);
      holder.position.set(x, lift, z);
      holder.rotation.y = turn;
      holder.scale.setScalar(scale);
      scene.add(holder);
    }
    const dal = serving(curry, 0.139, 0.005, 0.3, 'curry');
    dal.position.set(0, 0.078, -0.02);
    const rice = serving(biryani, 0.134, 0.022, 0, 'rice');
    rice.position.set(0.33, 0.05, 0.17);
    scene.add(dal, rice, vapour.root);
    sun.shadow.needsUpdate = true;
    fit();
    await renderer.compileAsync(scene, camera).catch(() => {});
    if (gone) return;
    ready = true;
    draw();
    host.classList.add('ready');
  })().catch(() => { /* The photo behind the canvas stays. */ });

  return {
    dispose() {
      gone = true;
      cancelAnimationFrame(frame);
      size.disconnect();
      watch.disconnect();
      window.removeEventListener('pointermove', follow);
      scene.environment?.dispose();
      discard(scene);
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    },
  };
}
