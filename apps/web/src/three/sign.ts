/**
 * The gold Twiggy Genie sign. Sparks stream out of Genie's hands, circle round and settle into the letters; the
 * letters turn to polished metal and then rise to hang above Genie. Real font and logo outlines, embossed by a normal map.
 */
import * as THREE from 'three';
import { HANDLE, LAMP, LEAVES, TWIG } from '../logo.tsx';
import { copies, group, puff, random } from './kit.ts';

const [W, H] = [1792, 352];
const WIDTH = 1.5;
/** Seconds: sparks fly, the metal shows from left to right, the sign holds in front, then rises. */
const SHOW = [1.7, 2.8] as const;
const RISE = [4.3, 5.7] as const;
export const SIGN_ENDS = RISE[1];

function ink(plain: boolean) {
  const canvas = Object.assign(document.createElement('canvas'), { width: W, height: H });
  const c = canvas.getContext('2d', { willReadFrequently: true })!;
  const paint = (from: string, to: string) => {
    if (plain) return '#fff';
    const g = c.createLinearGradient(0, 30, 0, H - 30);
    g.addColorStop(0, from);
    g.addColorStop(1, to);
    return g;
  };
  c.font = '750 214px "Anek Latin Variable", sans-serif';
  if ('fontStretch' in c) c.fontStretch = 'expanded';
  const [first, second] = ['Twiggy ', 'Genie'];
  const [a, b] = [c.measureText(first).width, c.measureText(second).width];
  const scale = Math.min(1, (W - 40) / (330 + a + b));
  c.translate((W - (330 + a + b) * scale) / 2, H / 2);
  c.scale(scale, scale);
  c.textBaseline = 'alphabetic';
  c.fillStyle = paint('#ffe0a0', '#f0a63c');
  c.fillText(first, 330, 74);
  c.fillStyle = paint('#ffb45e', '#f07a1c');
  c.fillText(second, 330 + a, 74);
  c.translate(0, -146);
  c.scale(4.700, 4.700);
  c.lineWidth = 3.200;
  c.lineCap = 'round';
  c.fillStyle = c.strokeStyle = paint('#ffd98f', '#e59a34');
  LAMP.forEach((d) => c.fill(new Path2D(d)));
  c.stroke(new Path2D(HANDLE));
  c.fillStyle = c.strokeStyle = plain ? '#fff' : '#ff8a2b';
  c.stroke(new Path2D(TWIG));
  LEAVES.forEach((d) => c.fill(new Path2D(d)));
  return canvas;
}

/** Rounded edges: the blurred outline is read as a height, and its slope becomes the normal map. */
function emboss(mask: HTMLCanvasElement) {
  const [w, h] = [W / 2, H / 2];
  const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
  const c = canvas.getContext('2d', { willReadFrequently: true })!;
  const height = new Float32Array(w * h);
  for (const [blur, share] of [[1.5, 0.45], [3.5, 0.35], [7, 0.2]] as const) {
    c.globalCompositeOperation = 'source-over';
    c.filter = 'none';
    c.fillStyle = '#000';
    c.fillRect(0, 0, w, h);
    c.filter = `blur(${blur}px)`;
    c.drawImage(mask, 0, 0, w, h);
    const { data } = c.getImageData(0, 0, w, h);
    for (let i = 0; i < height.length; i += 1) height[i]! += (data[i * 4]! / 255) * share;
  }
  c.filter = 'none';
  const out = c.createImageData(w, h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const at = (i: number, j: number) => height[Math.min(h - 1, Math.max(0, j)) * w + Math.min(w - 1, Math.max(0, i))]!;
      const n = new THREE.Vector3((at(x - 1, y) - at(x + 1, y)) * 4.5, (at(x, y + 1) - at(x, y - 1)) * 4.5, 1).normalize();
      out.data.set([(n.x + 1) * 127.5, (n.y + 1) * 127.5, (n.z + 1) * 127.5, 255], (y * w + x) * 4);
    }
  }
  c.putImageData(out, 0, 0);
  return canvas;
}

/** Points inside the letters for the sparks to land on. */
function landing(mask: HTMLCanvasElement, count: number) {
  const { data } = mask.getContext('2d')!.getImageData(0, 0, W, H);
  const r = random('sign');
  const spots = new Float32Array(count * 3);
  const seeds = new Float32Array(count * 4);
  for (let i = 0, tries = 0; i < count && tries < count * 60; tries += 1) {
    const [x, y] = [Math.floor(r() * W), Math.floor(r() * H)];
    if (data[(y * W + x) * 4 + 3]! < 128) continue;
    spots.set([(x / W - 0.5) * WIDTH, (0.5 - y / H) * WIDTH * (H / W), 0.004], i * 3);
    // Letters fill roughly from left to right.
    seeds.set([(x / W) * 0.6 + r() * 0.4, r(), r(), r()], i * 4);
    i += 1;
  }
  return { spots, seeds };
}

export interface Sign {
  root: THREE.Object3D;
  /** clock counts seconds since the first spark. from is where the sparks leave Genie, in the scene. */
  move(clock: number, time: number, from: THREE.Vector3): void;
}

export async function createSign(): Promise<Sign> {
  await document.fonts.load('750 214px "Anek Latin Variable"', 'Twiggy Genie').catch(() => {});
  const mask = ink(true);
  const picture = new THREE.CanvasTexture(ink(false));
  picture.colorSpace = THREE.SRGBColorSpace;
  picture.anisotropy = 8;
  const bumps = new THREE.CanvasTexture(emboss(mask));
  const [uShow, uTime] = [{ value: 0 }, { value: 0 }];
  /** The metal appears behind a bright edge, and now and then light runs across it. */
  const reveal = (m: THREE.MeshStandardMaterial) => {
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, { uShow, uTime });
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uShow;\nuniform float uTime;')
        .replace('#include <map_fragment>', '#include <map_fragment>\nfloat front = uShow * 1.2 - 0.1 - vMapUv.x;\ndiffuseColor.a *= smoothstep(-0.05, 0.05, front);')
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
float hot = exp(-front * front * 260.0) * step(uShow, 0.995);
float sweep = fract(uTime * 0.11) * 3.0 - 0.6 - vMapUv.x - vMapUv.y * 0.12;
totalEmissiveRadiance += vec3(1.0, 0.5, 0.16) * (hot * 3.0 + exp(-sweep * sweep * 160.0) * 0.55);`);
    };
    return m;
  };
  const plate = new THREE.PlaneGeometry(WIDTH, WIDTH * (H / W));
  const face = new THREE.Mesh(plate, reveal(new THREE.MeshPhysicalMaterial({
    map: picture, normalMap: bumps, metalness: 0.92, roughness: 0.24, envMapIntensity: 1.9, clearcoat: 0.5, clearcoatRoughness: 0.2,
    emissive: '#ffffff', emissiveMap: picture, emissiveIntensity: 0.42, transparent: true, depthWrite: false,
  })));
  // Copies behind the face give the letters their thickness.
  const sides = copies(9, plate, reveal(new THREE.MeshStandardMaterial({ map: picture, color: '#8a4312', metalness: 0.8, roughness: 0.4, alphaTest: 0.5 })), (o, i) => { o.position.set(0, 0, -0.003 - i * 0.0035); });

  const count = 3200;
  const { spots, seeds } = landing(mask, count);
  const dust = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(spots, 3)).setAttribute('seed', new THREE.BufferAttribute(seeds, 4));
  const flight = { uT: { value: 0 }, uFrom: { value: new THREE.Vector3() }, uSize: { value: 26 } };
  const sparks = new THREE.Points(dust, new THREE.ShaderMaterial({
    uniforms: flight, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `attribute vec4 seed; uniform float uT; uniform vec3 uFrom; uniform float uSize; varying float vLight; varying float vHeat;
void main() {
  float t = clamp((uT - seed.x * 1.15) / 1.45, 0.0, 1.0);
  float e = t * t * (3.0 - 2.0 * t);
  float arc = sin(3.14159 * t);
  float turn = seed.z * 6.2832 + t * 7.5;
  vec3 p = mix(uFrom + (seed.yzw - 0.5) * 0.1, position, e);
  p += vec3(cos(turn) * (0.16 + seed.y * 0.42), 0.3 * seed.w, sin(turn) * (0.1 + seed.y * 0.3)) * arc;
  vHeat = arc;
  vLight = smoothstep(0.0, 0.08, t) * (1.0 - smoothstep(2.5, 3.5, uT - seed.y * 0.5)) * (0.65 + 0.35 * sin(uT * 21.0 + seed.w * 40.0));
  vec4 eye = modelViewMatrix * vec4(p, 1.0);
  gl_PointSize = uSize * (0.45 + seed.w * 0.9) * (0.6 + 0.8 * arc) / -eye.z;
  gl_Position = projectionMatrix * eye;
}`,
    fragmentShader: `varying float vLight; varying float vHeat;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = exp(-d * d * 5.0) * vLight;
  if (a < 0.01) discard;
  gl_FragColor = vec4(mix(vec3(1.0, 0.72, 0.32), vec3(1.0, 0.42, 0.1), vHeat), a);
}`,
  }));
  sparks.frustumCulled = false;
  const burst = new THREE.Sprite(new THREE.SpriteMaterial({ map: puff(), color: '#ff9a3c', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0, toneMapped: false }));
  burst.position.z = -0.08;
  const root = group(burst, sides, face, sparks);
  const [near, far] = [new THREE.Vector3(0, 0.57, 0.2), new THREE.Vector3(0, 1.225, -0.45)];
  return {
    root,
    move(clock, time, from) {
      const up = THREE.MathUtils.smootherstep(clock, RISE[0], RISE[1]);
      root.position.lerpVectors(near, far, up);
      root.position.z += Math.sin(Math.PI * up) * 0.25;
      root.position.y += Math.sin(time * 0.9) * 0.006 * up;
      root.scale.setScalar(THREE.MathUtils.lerp(0.68, 0.86, up));
      root.rotation.set(0, Math.sin(time * 0.5) * 0.14 * up + (1 - THREE.MathUtils.smoothstep(clock, 1.6, 4.3)) * -0.35, 0);
      root.updateMatrixWorld(true);
      uShow.value = THREE.MathUtils.smoothstep(clock, SHOW[0], SHOW[1]);
      uTime.value = time;
      face.visible = sides.visible = uShow.value > 0;
      sparks.visible = clock < 4.2;
      if (sparks.visible) { flight.uT.value = clock; root.worldToLocal(flight.uFrom.value.copy(from)); }
      const flash = Math.exp(-(((clock - 2.75) / 0.42) ** 2));
      burst.material.opacity = 0.1 * uShow.value + flash * 0.75;
      burst.scale.set(1.5 + flash * 0.9, 0.55 + flash * 0.9, 1);
    },
  };
}
