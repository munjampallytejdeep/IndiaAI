/**
 * The 3D stage. In the kitchen, a genie rises from a tiffin and the cart appears as dishes.
 * While an order is tracked, the same canvas shows the map with the genie in the corner.
 * The scene is an extra: everything it shows is also on the page as text.
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createCity, type Trip, type View } from './city.ts';
import { dishModel } from './dishes.ts';
import { buildGenie, buildTiffin, type Mood } from './genie.ts';
import { buildKitchen } from './kitchen.ts';
import { discard, group } from './kit.ts';

export type { Mood, Trip, View };
export interface StageState { mood: Mood; dishes: { id: string; name: string }[]; trip: Trip | null }
export interface Stage { update(state: StageState): void; wave(): void; look(view: View): void; zoom(by: number): void; dispose(): void }

/** Objects on this layer are also drawn in the corner of the map. */
const CAMEO = 1;

export function createStage(host: HTMLElement, onView: (v: View) => void): Stage {
  // Throws when WebGL is unavailable; the caller keeps the page usable without it.
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
  renderer.shadowMap.enabled = true;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.autoClear = false;
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const environment = pmrem.fromScene(new RoomEnvironment(), 0.03);
  scene.environment = environment.texture;
  scene.environmentIntensity = 0.5;
  const sun = new THREE.DirectionalLight('#ffeacb', 2.7);
  sun.position.set(-3.5, 6, 5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.radius = 4;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  Object.assign(sun.shadow.camera, { left: -6, right: 6, top: 5, bottom: -3 });
  const rim = new THREE.DirectionalLight('#8fe6ff', 1.5);
  rim.position.set(4, 4, -3);
  scene.add(sun, rim);

  const kitchen = buildKitchen();
  const tiffin = buildTiffin();
  const genie = buildGenie();
  genie.root.position.y = 0.88;
  const performer = group(tiffin.root, tiffin.lid, genie.root);
  const table = group();
  scene.add(kitchen.root, performer, table);
  // The same lights in both views mean the same shaders, so opening the map does not rebuild them.
  for (const o of [sun, rim, kitchen.glow]) o.layers.enable(CAMEO);
  for (const part of [tiffin.root, genie.root]) part.traverse((o) => o.layers.enable(CAMEO));

  const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 40);
  const cameo = new THREE.PerspectiveCamera(28, 1, 0.1, 40);
  cameo.layers.set(CAMEO);

  const still = window.matchMedia('(prefers-reduced-motion: reduce)');
  const look = new THREE.Vector2();
  const shown = new Map<string, ReturnType<typeof dishModel>>();
  let city: ReturnType<typeof createCity> | null = null;
  let state: StageState = { mood: 'idle', dishes: [], trip: null };
  const free = { x: 0, width: 3 };
  let waveUntil = 0;
  let visible = true;
  let frame = 0;
  let last = 0;
  let time = 1;
  let ready = false;
  let cityReady = false;
  let gone = false;
  let slow = 0;
  let quality = 0;

  function layout() {
    const { clientWidth: w, clientHeight: h } = host;
    if (!w || !h) return;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.position.set(0, 3.1, 9.4);
    camera.lookAt(0, 1.42, 0);
    camera.updateProjectionMatrix();
    const halfWidth = Math.tan((14 * Math.PI) / 180) * 9.4 * camera.aspect;
    // The speech bubble sits on the left, so the genie stands on the right.
    performer.position.x = Math.min(halfWidth * 0.46, halfWidth - 1.65);
    // Dishes use the free counter to the genie's left.
    const right = performer.position.x - 0.55;
    free.width = right + halfWidth * 0.86;
    free.x = right - free.width / 2;
    kitchen.shelf.position.x = Math.min(free.x, performer.position.x - 2.35);
    kitchen.lamp.position.set(performer.position.x + 1.35, 2.75, -0.35);
    kitchen.chilli.position.set(performer.position.x + 1.05, 0, 1.15);
    placeDishes();
    draw(0);
  }

  function placeDishes() {
    const list = state.dishes.slice(0, 5);
    const step = Math.min(1.15, free.width / Math.max(1, list.length));
    list.forEach((d, i) => shown.get(d.id)?.root.position.set((i - (list.length - 1) / 2) * step + free.x, 0, 1.15));
  }

  function draw(dt: number) {
    const { clientWidth: w, clientHeight: h } = host;
    if (!w || !h || !ready) return;
    const ease = still.matches || dt === 0 ? 1 : 1 - Math.exp(-dt * 7);
    genie.move(time, ease, state.mood, time < waveUntil, look);
    for (const [id, dish] of shown) {
      const wanted = state.dishes.slice(0, 5).some((d) => d.id === id) ? 1 : 0;
      const s = dish.root.scale.x + (wanted - dish.root.scale.x) * ease;
      dish.root.scale.setScalar(Math.max(0.0001, s));
      dish.root.rotation.y += dt * 0.25;
      dish.move(time);
      if (!wanted && s < 0.02) { table.remove(dish.root); discard(dish.root); shown.delete(id); }
    }
    renderer.setViewport(0, 0, w, h);
    renderer.clear();
    if (!city || !cityReady) { renderer.render(scene, camera); return; }

    city.draw(time, dt, still.matches, w, h);
    renderer.render(city.scene, city.camera);
    // The genie keeps the customer company from the corner of the map.
    const size = Math.min(230, h * 0.52, w * 0.34);
    cameo.position.set(performer.position.x, 2.75, 7.4);
    cameo.lookAt(performer.position.x, 2.24, 0);
    renderer.setViewport(w - size, 0, size, size);
    renderer.setScissor(w - size, 0, size, size);
    renderer.setScissorTest(true);
    renderer.clearDepth();
    renderer.render(scene, cameo);
    renderer.setScissorTest(false);
  }

  /** Step the detail down when frames keep arriving late: first resolution, then moving shadows. */
  function adapt(gap: number) {
    slow = gap > 55 ? slow + 1 : Math.max(0, slow - 0.5);
    if (slow < 25 || quality === 2) return;
    slow = 0;
    quality += 1;
    if (quality === 1) { renderer.setPixelRatio(1); layout(); } else { sun.shadow.autoUpdate = false; renderer.setPixelRatio(0.8); layout(); }
  }

  const loop = (now: number) => {
    frame = requestAnimationFrame(loop);
    // 40 fps is smooth enough and spares phone batteries. With reduced motion the map refreshes once a second.
    if (!visible || document.hidden || now - last < (still.matches ? 1000 : 24)) return;
    const gap = now - last;
    const dt = Math.min(0.06, gap / 1000);
    last = now;
    if (still.matches) { if (city) draw(0); return; }
    if (ready && gap < 1000) adapt(gap);
    time += dt;
    draw(dt);
  };
  const follow = (e: PointerEvent) => {
    const box = host.getBoundingClientRect();
    look.set(THREE.MathUtils.clamp((e.clientX - box.left - box.width * 0.72) / 500, -1, 1), THREE.MathUtils.clamp((e.clientY - box.top - box.height * 0.4) / 400, -1, 1));
  };
  const size = new ResizeObserver(layout);
  size.observe(host);
  const sight = new IntersectionObserver(([entry]) => { visible = entry?.isIntersecting ?? true; });
  sight.observe(host);
  window.addEventListener('pointermove', follow, { passive: true });
  layout();
  // Shaders are prepared in the background, so the page stays responsive while they load.
  void renderer.compileAsync(scene, camera).catch(() => {}).then(() => { if (gone) return; ready = true; draw(0); });
  frame = requestAnimationFrame(loop);

  return {
    update(next) {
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
      placeDishes();
      if (still.matches) draw(0);
    },
    wave() { waveUntil = time + 1.8; },
    look(view) { city?.look(view); if (still.matches) draw(0); },
    zoom(by) { city?.zoom(by); if (still.matches) draw(0); },
    dispose() {
      gone = true;
      cancelAnimationFrame(frame);
      size.disconnect();
      sight.disconnect();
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
