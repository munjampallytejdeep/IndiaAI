/**
 * The table Genie stands behind, laid with photo-scanned kitchenware (Poly Haven, CC0).
 * Decoration only: nothing on it says anything about the customer's order.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { group, mesh, random, steam } from './kit.ts';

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

/** Resolves once every part is loaded, so a half-laid table is never shown. */
export async function layTable() {
  const pictures = new THREE.TextureLoader();
  const picture = async (file: string, color = true, repeat: [number, number] = [1, 1]) => {
    const t = await pictures.loadAsync(at(file));
    if (color) t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(...repeat);
    t.anisotropy = 8;
    return t;
  };
  const models = [...new Set(PLACES.map(([m]) => m))];
  const loader = new GLTFLoader();
  const grain: [number, number] = [1.6, 0.6];
  const [diff, nor, rough, curry, biryani, ...parts] = await Promise.all([
    picture('wood_diff.webp', true, grain), picture('wood_nor.webp', false, grain), picture('wood_rough.webp', false, grain), picture('curry.webp'), picture('biryani.webp'),
    ...models.map((m) => loader.loadAsync(at(`${m}.gltf`))),
  ]);
  const board = mesh(new THREE.BoxGeometry(3.2, 0.05, 1.12), new THREE.MeshStandardMaterial({ map: diff, normalMap: nor, roughnessMap: rough, color: '#b89a80' }), 0, -0.025, 0.08);
  const vapour = steam(7, 0.34, 0.075, 0.2);
  vapour.root.position.set(0, 0.1, -0.02);
  const root = group(board, vapour.root);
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
    root.add(holder);
  }
  const dal = serving(curry, 0.139, 0.005, 0.3, 'curry');
  dal.position.set(0, 0.078, -0.02);
  const rice = serving(biryani, 0.134, 0.022, 0, 'rice');
  rice.position.set(0.33, 0.05, 0.17);
  root.add(dal, rice);
  return { root, move: vapour.move };
}
