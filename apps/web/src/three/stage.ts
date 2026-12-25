/**
 * The 3D world behind the whole page. At the door a genie bursts from a tiffin with dishes
 * floating around him; in the kitchen the cart appears on his counter; while an order is
 * tracked the same canvas shows the city. Everything it shows is also on the page as text.
 *
 * The page marks its free area with [data-stage]. The camera frames that area and glides
 * when it moves, so logging in or opening the map feels like one continuous place.
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createCity, type Area, type Trip, type View } from './city.ts';
import { dishModel } from './dishes.ts';
import { buildGenie, buildTiffin, type Mood } from './genie.ts';
import { buildKitchen } from './kitchen.ts';
import { discard, group, puff } from './kit.ts';

export type { Mood, Trip, View };
export interface StageState { place: 'door' | 'kitchen'; mood: Mood; dishes: { id: string; name: string }[]; trip: Trip | null }
export interface Stage { update(state: StageState): void; wave(): void; look(view: View): void; zoom(by: number): void; dispose(): void }

/** Objects on this layer are also drawn in the corner of the map. */
const CAMEO = 1;
const FEAST = ['Masala Dosa', 'Veg Biryani', 'Gulab Jamun', 'Paneer Butter Masala', 'Idli Vada', 'Green Salad'];
const clamp = THREE.MathUtils.clamp;
const settle = (t: number) => 1 - (1 - clamp(t, 0, 1)) ** 3;
/** Runs slightly past the end and comes back, like something with weight. */
const spring = (t: number) => { const p = clamp(t, 0, 1) - 1; return 1 + 2.4 * p ** 3 + 1.4 * p ** 2; };

export function createStage(host: HTMLElement, onView: (v: View) => void): Stage {
  // Throws when WebGL is unavailable; the caller keeps the page usable without it.
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  renderer.shadowMap.enabled = true;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;
  renderer.autoClear = false;
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const environment = pmrem.fromScene(new RoomEnvironment(), 0.03);
  scene.environment = environment.texture;
  scene.environmentIntensity = 0.34;
  const sun = new THREE.DirectionalLight('#ffd9a0', 2.1);
  sun.position.set(-3.5, 6, 5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.radius = 4;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  Object.assign(sun.shadow.camera, { left: -6, right: 6, top: 5, bottom: -3 });
  const rim = new THREE.DirectionalLight('#6fb4ff', 2.2);
  rim.position.set(4, 4, -3);
  scene.add(sun, rim);

  const kitchen = buildKitchen();
  const tiffin = buildTiffin();
  const genie = buildGenie();
  const flash = new THREE.PointLight('#ffc163', 0, 9, 1.6);
  flash.position.set(0, 1.5, 0.6);
  const burst = new THREE.Sprite(new THREE.SpriteMaterial({ map: puff(), color: '#ffc45e', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  burst.position.set(0, 1.4, -0.3);
  const performer = group(tiffin.root, tiffin.lid, genie.root, flash, burst);
  const feast = FEAST.map((name) => dishModel(name));
  const ring = group(...feast.map((d) => d.root));
  performer.add(ring);
  const table = group();
  scene.add(kitchen.root, performer, table);
  // The same lights in both views mean the same shaders, so opening the map does not rebuild them.
  for (const o of [sun, rim, kitchen.glow, flash]) o.layers.enable(CAMEO);
  for (const part of [tiffin.root, genie.root]) part.traverse((o) => o.layers.enable(CAMEO));

  const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 40);
  const cameo = new THREE.PerspectiveCamera(28, 1, 0.1, 40);
  cameo.layers.set(CAMEO);

  const still = window.matchMedia('(prefers-reduced-motion: reduce)');
  const look = new THREE.Vector2();
  const drift = new THREE.Vector2();
  const shown = new Map<string, ReturnType<typeof dishModel>>();
  let city: ReturnType<typeof createCity> | null = null;
  let state: StageState = { place: 'door', mood: 'idle', dishes: [], trip: null };
  let area: Area | null = null;
  let door = 1; // 1 at the login page, 0 in the kitchen.
  let glow = 0;
  let age = 0; // Seconds since the opening began.
  let waveUntil = 0;
  let frame = 0;
  let last = 0;
  let time = 1;
  let ready = false;
  let cityReady = false;
  let gone = false;
  let slow = 0;
  let quality = 0;

  const target = (): Area => {
    const box = document.querySelector('[data-stage]')?.getBoundingClientRect();
    return box && box.width > 40 && box.height > 40 ? { x: box.x, y: box.y, w: box.width, h: box.height } : { x: 0, y: 0, w: host.clientWidth, h: host.clientHeight };
  };

  /** The entrance: the lid rattles, flies off in a flash, and the genie spins up out of the tin. */
  function entrance() {
    const t = still.matches ? 9 : age;
    const open = settle((t - 0.75) / 0.75);
    const shake = t < 0.75 ? Math.sin(t * 70) * 0.012 * Math.min(1, t * 3) : 0;
    tiffin.lid.position.set(open * 1.06 + shake, 0.9 - open * 0.45 + Math.sin(open * Math.PI) * 1.1, 0);
    tiffin.lid.rotation.z = -1.2 * open - Math.sin(open * Math.PI) * 2.2 + shake * 2;
    const rise = (t - 0.95) / 1.15;
    genie.root.visible = rise > 0;
    genie.root.scale.setScalar(Math.max(0.001, spring(rise)));
    genie.root.position.y = 0.88;
    genie.root.rotation.y = (1 - settle(rise)) * -7;
    return t;
  }

  function draw(dt: number) {
    const { clientWidth: w, clientHeight: h } = host;
    if (!w || !h || !ready) return;
    const quiet = still.matches || dt === 0;
    const ease = quiet ? 1 : 1 - Math.exp(-dt * 7);
    const glide = quiet || !area ? 1 : 1 - Math.exp(-dt * 3.4);
    const goal = target();
    area = area ? { x: area.x + (goal.x - area.x) * glide, y: area.y + (goal.y - area.y) * glide, w: area.w + (goal.w - area.w) * glide, h: area.h + (goal.h - area.h) * glide } : goal;
    door += ((state.place === 'door' ? 1 : 0) - door) * glide;
    drift.lerp(look, quiet ? 0 : 1 - Math.exp(-dt * 2.5));

    camera.position.set(drift.x * 0.32, 3.1 - drift.y * 0.14, 9.4 - door * 0.7);
    camera.lookAt(0, 1.42 + door * 0.18, 0);
    camera.setViewOffset(area.w, area.h, -area.x, -area.y, w, h);
    const halfWidth = Math.tan((14 * Math.PI) / 180) * 9.4 * (area.w / area.h);
    // In the kitchen the speech bubble sits on the left, so the genie stands on the right.
    const spot = Math.min(halfWidth * 0.46, halfWidth - 1.65);
    performer.position.x = Math.max(0, spot) * (1 - door);
    const right = performer.position.x - 0.55;
    const width = Math.max(1, right + halfWidth * 0.86);
    const centre = right - width / 2;
    kitchen.shelf.position.x = Math.min(centre, performer.position.x - 2.35) - door * 0.5;
    kitchen.lamp.position.set(performer.position.x + 1.35 + door * 0.35, 2.75, -0.35);
    kitchen.chilli.position.set(performer.position.x + 1.05, 0, 1.15);
    kitchen.twinkle(time);

    const t = entrance();
    if (!still.matches && dt > 0 && age - dt < 0.95 && age >= 0.95) glow = 1;
    glow = still.matches ? 0 : Math.max(0, glow - dt * 0.75);
    flash.intensity = glow * 34 + door * 2.4;
    burst.material.opacity = Math.min(1, glow * 1.4);
    burst.scale.setScalar(1.5 + (1 - glow) * 6.5);
    genie.move(time, ease, state.mood, time < waveUntil, look);

    const spread = settle((t - 1.7) / 1.3) * door;
    ring.visible = spread > 0.02;
    feast.forEach((d, i) => {
      const a = time * 0.32 + (i / feast.length) * Math.PI * 2 + (1 - door) * 5;
      const reach = Math.min(1.72, halfWidth * 0.76);
      d.root.position.set(Math.cos(a) * reach * spread, 1.62 + Math.sin(a * 2 + i) * 0.16 + Math.sin(a) * 0.34 - (1 - spread) * 0.8, Math.sin(a) * 1.15 * spread);
      d.root.rotation.set(0.42, a * -1.4, Math.sin(time + i) * 0.1);
      d.root.scale.setScalar(Math.max(0.001, 0.72 * spread));
      d.move(time);
    });

    const list = state.dishes.slice(0, 5);
    const step = Math.min(1.15, width / Math.max(1, list.length));
    list.forEach((d, i) => shown.get(d.id)?.root.position.set((i - (list.length - 1) / 2) * step + centre, 0, 1.15));
    for (const [id, dish] of shown) {
      const wanted = list.some((d) => d.id === id) ? 1.15 : 0;
      const s = dish.root.scale.x + (wanted - dish.root.scale.x) * ease;
      dish.root.scale.setScalar(Math.max(0.0001, s));
      dish.root.rotation.y += dt * 0.25;
      dish.move(time);
      if (!wanted && s < 0.02) { table.remove(dish.root); discard(dish.root); shown.delete(id); }
    }
    renderer.setViewport(0, 0, w, h);
    renderer.clear();
    if (!city || !cityReady) { renderer.render(scene, camera); return; }

    city.draw(time, dt, still.matches, area, w, h);
    renderer.render(city.scene, city.camera);
    // The genie keeps the customer company from the corner of the map.
    const size = Math.min(230, area.h * 0.52, area.w * 0.34);
    const [x, y] = [area.x + area.w - size, h - area.y - area.h];
    cameo.position.set(performer.position.x, 2.75, 7.4);
    cameo.lookAt(performer.position.x, 2.24, 0);
    renderer.setViewport(x, y, size, size);
    renderer.setScissor(x, y, size, size);
    renderer.setScissorTest(true);
    renderer.clearDepth();
    renderer.render(scene, cameo);
    renderer.setScissorTest(false);
  }

  function fit() {
    if (!host.clientWidth || !host.clientHeight) return;
    renderer.setSize(host.clientWidth, host.clientHeight);
    area = null;
    draw(0);
  }

  /** Step the detail down when frames keep arriving late: first resolution, then moving shadows. */
  function adapt(gap: number) {
    slow = gap > 55 ? slow + 1 : Math.max(0, slow - 0.5);
    if (slow < 25 || quality === 2) return;
    slow = 0;
    quality += 1;
    if (quality === 2) sun.shadow.autoUpdate = false;
    renderer.setPixelRatio(quality === 1 ? 1 : 0.75);
  }

  const loop = (now: number) => {
    frame = requestAnimationFrame(loop);
    // 40 fps is smooth enough and spares phone batteries. Reduced motion refreshes twice a second.
    if (document.hidden || now - last < (still.matches ? 500 : 24)) return;
    const gap = now - last;
    const dt = Math.min(0.06, gap / 1000);
    last = now;
    if (still.matches) { draw(0); return; }
    if (ready && gap < 1000) adapt(gap);
    if (ready) age += dt;
    time += dt;
    draw(dt);
  };
  const follow = (e: PointerEvent) => {
    const a = area ?? target();
    look.set(clamp((e.clientX - a.x - a.w * (0.72 - door * 0.22)) / 600, -1, 1), clamp((e.clientY - a.y - a.h * 0.35) / 420, -1, 1));
  };
  const size = new ResizeObserver(fit);
  size.observe(host);
  window.addEventListener('pointermove', follow, { passive: true });
  fit();
  // Shaders are prepared in the background, so the page stays responsive while they load.
  void renderer.compileAsync(scene, camera).catch(() => {}).then(() => { if (gone) return; ready = true; draw(0); host.classList.add('ready'); });
  frame = requestAnimationFrame(loop);

  return {
    update(next) {
      if (state.place === 'door' && next.place === 'kitchen' && age > 0.95) glow = 1;
      state = next;
      if (city && city.id !== next.trip?.id) { city.dispose(); city = null; }
      if (next.trip && !city) {
        const opened = createCity(next.trip, host, renderer.domElement, environment.texture, onView);
        city = opened;
        cityReady = false;
        void renderer.compileAsync(opened.scene, opened.camera).catch(() => {}).then(() => { if (gone || city !== opened) return; cityReady = true; draw(0); });
        onView('route');
        if (next.trip.status === 'OUT_FOR_DELIVERY') city.look('rider');
      }
      if (next.trip) city!.update(next.trip);
      for (const d of next.dishes.slice(0, 5)) {
        if (shown.has(d.id)) continue;
        const dish = dishModel(d.name);
        dish.root.scale.setScalar(0.0001);
        shown.set(d.id, dish);
        table.add(dish.root);
      }
      if (still.matches) draw(0);
    },
    wave() { waveUntil = time + 1.8; },
    look(view) { city?.look(view); if (still.matches) draw(0); },
    zoom(by) { city?.zoom(by); if (still.matches) draw(0); },
    dispose() {
      gone = true;
      cancelAnimationFrame(frame);
      size.disconnect();
      window.removeEventListener('pointermove', follow);
      city?.dispose();
      discard(scene);
      environment.dispose();
      pmrem.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    },
  };
}
