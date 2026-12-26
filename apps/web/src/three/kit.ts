/** Small helpers shared by every model. All textures are painted here, so nothing is downloaded. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export type Color = THREE.ColorRepresentation;
export const GOLD = '#d9a036';

/** Repeatable random numbers, so a model or a city looks the same on every visit. */
export function random(seed: string | number): () => number {
  let a = typeof seed === 'number' ? seed : [...seed].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function paint(width: number, height: number, draw: (c: CanvasRenderingContext2D) => void, options: { color?: boolean; repeat?: [number, number] } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext('2d')!);
  const t = new THREE.CanvasTexture(canvas);
  if (options.color !== false) t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (options.repeat) t.repeat.set(...options.repeat);
  t.anisotropy = 4;
  return t;
}
const once = <T>(make: () => T) => { let value: T | undefined; return () => (value ??= make()); };

/** Soft lumps, for food, skin and plaster. */
export const lumps = once(() => paint(256, 256, (c) => {
  const r = random('lumps');
  c.fillStyle = '#808080';
  c.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 900; i += 1) {
    c.fillStyle = r() > 0.5 ? 'rgba(255,255,255,.10)' : 'rgba(0,0,0,.10)';
    c.beginPath();
    c.arc(r() * 256, r() * 256, 2 + r() * 11, 0, 7);
    c.fill();
  }
}, { color: false }));
export const weave = once(() => paint(64, 64, (c) => {
  for (let y = 0; y < 64; y += 8) for (let x = 0; x < 64; x += 8) {
    c.fillStyle = (x + y) % 16 ? '#9a9a9a' : '#666';
    c.fillRect(x, y, 7, 7);
  }
}, { color: false, repeat: [14, 14] }));
export const puff = once(() => paint(64, 64, (c) => {
  const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,.9)');
  g.addColorStop(0.5, 'rgba(255,255,255,.32)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = g;
  c.fillRect(0, 0, 64, 64);
}));

export const mat = (color: Color, roughness = 0.6, metalness = 0, extra: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });
export const cloth = (color: Color, sheen: Color = '#ffffff') =>
  new THREE.MeshPhysicalMaterial({ color, roughness: 0.85, sheen: 0.7, sheenRoughness: 0.45, sheenColor: new THREE.Color(sheen), bumpMap: weave(), bumpScale: 0.5, side: THREE.DoubleSide });
export const glaze = (color: Color, roughness = 0.35) => new THREE.MeshPhysicalMaterial({ color, roughness, clearcoat: 0.9, clearcoatRoughness: 0.12 });

export const mesh = (geometry: THREE.BufferGeometry, material: THREE.Material | THREE.Material[], x = 0, y = 0, z = 0) => {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
};
export const group = (...children: THREE.Object3D[]) => {
  const g = new THREE.Group();
  if (children.length) g.add(...children);
  return g;
};
export const ball = (r: number, material: THREE.Material, x = 0, y = 0, z = 0) => mesh(new THREE.SphereGeometry(r, 32, 24), material, x, y, z);
export const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
export const lathe = (points: [number, number][], segments = 56, from = 0, sweep = Math.PI * 2) =>
  new THREE.LatheGeometry(points.map(([x, y]) => new THREE.Vector2(x, y)), segments, from, sweep);

/** A tube whose radius changes along its length: tail, moustache, plumes, folds. */
export function taper(points: THREE.Vector3[], radius: (t: number) => number, segments = 32, sides = 14) {
  const curve = new THREE.CatmullRomCurve3(points);
  const geometry = new THREE.TubeGeometry(curve, segments, 1, sides);
  const p = geometry.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i <= segments; i += 1) {
    const centre = curve.getPointAt(i / segments);
    const r = radius(i / segments);
    for (let j = 0; j <= sides; j += 1) {
      const k = i * (sides + 1) + j;
      p.setXYZ(k, centre.x + (p.getX(k) - centre.x) * r, centre.y + (p.getY(k) - centre.y) * r, centre.z + (p.getZ(k) - centre.z) * r);
    }
  }
  geometry.computeVertexNormals();
  return geometry;
}

/** Many copies in one draw call. */
export function copies(count: number, geometry: THREE.BufferGeometry, material: THREE.Material | THREE.Material[], place: (o: THREE.Object3D, i: number) => Color | void) {
  const m = new THREE.InstancedMesh(geometry, material, count);
  const o = new THREE.Object3D();
  const color = new THREE.Color();
  for (let i = 0; i < count; i += 1) {
    o.position.set(0, 0, 0);
    o.rotation.set(0, 0, 0);
    o.scale.setScalar(1);
    const c = place(o, i);
    o.updateMatrix();
    m.setMatrixAt(i, o.matrix);
    if (c !== undefined) m.setColorAt(i, color.set(c));
  }
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

/** Join parts of different colours into one geometry, for vehicles that are drawn many times. */
export function fuse(parts: [THREE.BufferGeometry, Color, number, number, number, number?][]) {
  const flat = parts.map(([g, color, x, y, z, tilt]) => {
    const part = g.index ? g.toNonIndexed() : g;
    if (tilt) part.rotateZ(tilt);
    part.translate(x, y, z);
    const c = new THREE.Color(color);
    const n = part.attributes.position!.count;
    part.setAttribute('color', new THREE.BufferAttribute(Float32Array.from({ length: n * 3 }, (_, i) => [c.r, c.g, c.b][i % 3]!), 3));
    return part;
  });
  return mergeGeometries(flat);
}

/** Soft rising steam. Call the returned function with the time to move it. */
export function steam(count: number, height: number, spread: number, opacity: number) {
  const sprites = Array.from({ length: count }, () => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: puff(), transparent: true, depthWrite: false, opacity: 0 }));
    return s;
  });
  const root = group(...sprites);
  const move = (time: number, strength = 1) => sprites.forEach((s, i) => {
    const t = (time * 0.28 + i / count) % 1;
    s.position.set(Math.sin(i * 2.1 + t * 4) * spread * (0.4 + t), t * height, Math.cos(i * 1.7) * spread * 0.4);
    s.scale.setScalar(spread * (1.1 + t * 2.4));
    s.material.opacity = Math.sin(t * Math.PI) * opacity * strength;
  });
  return { root, move };
}

export function discard(root: THREE.Object3D) {
  root.traverse((o) => {
    if (o instanceof THREE.InstancedMesh) o.dispose();
    if (o instanceof THREE.Mesh) (o.geometry as THREE.BufferGeometry).dispose();
    if (o instanceof THREE.Mesh || o instanceof THREE.Sprite) ([] as THREE.Material[]).concat(o.material as THREE.Material).forEach((m) => m.dispose());
  });
}

/** Avoid expensive shadows and repeated warm-up draws on CPU-rendered WebGL. */
export function softwareGraphics(renderer: THREE.WebGLRenderer) {
  const gl = renderer.getContext();
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  return Boolean(info && /swiftshader|llvmpipe|software rasterizer|softpipe/i.test(String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL))));
}
