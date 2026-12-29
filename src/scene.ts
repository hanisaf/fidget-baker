import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { MeshData } from './engine.ts';
import type { PartId, Slot } from './spec.ts';
import { SLOTS } from './spec.ts';
import { CAP_Z, MX } from './switch.ts';

function geometry(m: MeshData) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(m.positions, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(m.normals, 3));
  g.setIndex(new THREE.BufferAttribute(m.indices, 1));
  return g;
}
const plastic = () => new THREE.MeshPhysicalMaterial({ roughness: 0.52, clearcoat: 0.25, clearcoatRoughness: 0.5 });
const palette = () => Object.fromEntries(SLOTS.map((s) => [s, plastic()])) as Record<Slot, THREE.MeshPhysicalMaterial>;

function lights(scene: THREE.Scene, renderer: THREE.WebGLRenderer, shadows: boolean) {
  const pm = new THREE.PMREMGenerator(renderer);
  scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.55;
  const key = new THREE.DirectionalLight('#fff4e6', 2.1);
  key.position.set(-60, -90, 120);
  if (shadows) {
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    Object.assign(key.shadow.camera, { left: -90, right: 90, top: 90, bottom: -90, near: 10, far: 320 });
    key.shadow.bias = -0.0006; key.shadow.normalBias = 0.4; key.shadow.radius = 5;
  }
  const rim = new THREE.DirectionalLight('#cfe6ff', 0.9);
  rim.position.set(80, 90, 60);
  scene.add(key, rim);
}

/** Small off-screen pictures for the preset grid, version history and Claude. */
export class Snapper {
  private r = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  private scene = new THREE.Scene();
  private cam = new THREE.PerspectiveCamera(24, 1, 1, 1000);
  private mats = palette();
  constructor() { this.cam.up.set(0, 0, 1); lights(this.scene, this.r, false); }
  shoot(meshes: MeshData[], colors: Record<Slot, string>, size = 200, background: string | null = null): string {
    this.r.setSize(size, size, false);
    this.r.setClearColor(background ?? '#000000', background ? 1 : 0);
    for (const s of SLOTS) this.mats[s].color.set(colors[s]);
    const g = new THREE.Group();
    for (const m of meshes) g.add(new THREE.Mesh(geometry(m), this.mats[m.slot]));
    this.scene.add(g);
    const b = new THREE.Box3().setFromObject(g).getBoundingSphere(new THREE.Sphere());
    this.cam.position.copy(b.center).add(new THREE.Vector3(-0.42, -1, 0.34).normalize().multiplyScalar(b.radius * 4.6));
    this.cam.lookAt(b.center);
    this.r.render(this.scene, this.cam);
    const url = this.r.domElement.toDataURL(background ? 'image/jpeg' : 'image/png', 0.9);
    this.scene.remove(g);
    g.children.forEach((c) => (c as THREE.Mesh).geometry.dispose());
    return url;
  }
}

export type View = 'whole' | 'exploded' | 'bed';

export class Stage {
  private r: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private cam = new THREE.PerspectiveCamera(30, 1, 1, 1200);
  private controls: OrbitControls;
  private mats = palette();
  private parts: Record<PartId, THREE.Group> = { cap: new THREE.Group(), base: new THREE.Group(), cup: new THREE.Group() };
  private housing = new THREE.Group();
  private stem = new THREE.Group();
  private stemMat = new THREE.MeshStandardMaterial({ roughness: 0.45 });
  private floor: THREE.Mesh;
  private grid: THREE.GridHelper;
  private thin = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ color: '#ff2f5b', size: 7, sizeAttenuation: false, depthTest: false }));
  private ground = -20;
  private bounds = { cap: new THREE.Box3(), base: new THREE.Box3(), cup: new THREE.Box3() };
  private pose = { lift: 0, switchLift: 0, bodyLift: 0, side: 0 };
  private goal: THREE.Vector3 | null = null;
  view: View = 'whole';
  private far = false;
  travel = 0;
  onPress: (down: boolean) => void = () => {};
  onFrame: (dt: number) => void = () => {};

  constructor(private host: HTMLElement) {
    this.r = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.r.setPixelRatio(Math.min(2, devicePixelRatio));
    this.r.shadowMap.enabled = true;
    this.r.shadowMap.type = THREE.PCFShadowMap;
    host.append(this.r.domElement);
    this.cam.up.set(0, 0, 1);
    lights(this.scene, this.r, true);
    this.floor = new THREE.Mesh(new THREE.PlaneGeometry(600, 600), new THREE.ShadowMaterial({ opacity: 0.2, color: '#12343a' }));
    this.floor.receiveShadow = true;
    this.grid = new THREE.GridHelper(200, 20, '#5b8d8c', '#9cc4be');
    this.grid.rotation.x = Math.PI / 2;
    (this.grid.material as THREE.Material).transparent = true;
    (this.grid.material as THREE.Material).opacity = 0.6;
    this.thin.renderOrder = 9; this.thin.visible = false;
    // Only markers: the pointer goes straight through them, and with no points set yet they cannot be hit-tested.
    this.thin.raycast = () => {};
    this.buildSwitch();
    this.parts.cap.add(this.thin);
    this.scene.add(this.parts.cap, this.parts.base, this.parts.cup, this.housing, this.stem, this.floor, this.grid);

    this.controls = new OrbitControls(this.cam, this.r.domElement);
    Object.assign(this.controls, { enableDamping: true, dampingFactor: 0.09, enablePan: false, minDistance: 55, maxDistance: 420, maxPolarAngle: Math.PI * 0.62 });
    this.cam.position.set(-58, -143, 58);

    const ray = new THREE.Raycaster(), at = new THREE.Vector2();
    const over = (e: PointerEvent) => {
      const b = this.r.domElement.getBoundingClientRect();
      at.set((e.clientX - b.left) / b.width * 2 - 1, 1 - (e.clientY - b.top) / b.height * 2);
      ray.setFromCamera(at, this.cam);
      const hit = ray.intersectObjects(Object.values(this.parts), true).find((h) => (h.object as THREE.Mesh).isMesh);
      return !!hit && hit.object.parent === this.parts.cap && this.view === 'whole';
    };
    const el = this.r.domElement;
    this.controls.addEventListener('start', () => { this.goal = null; });
    // Capture phase, so a press on the button never starts an orbit.
    host.addEventListener('pointerdown', (e) => {
      if (e.button === 0 && over(e)) { this.controls.enabled = false; this.onPress(true); }
    }, true);
    addEventListener('pointerup', () => { if (!this.controls.enabled) { this.controls.enabled = true; this.onPress(false); } });
    addEventListener('pointercancel', () => { this.controls.enabled = true; this.onPress(false); });
    el.addEventListener('pointermove', (e) => { if (!e.buttons) el.style.cursor = over(e) ? 'pointer' : 'grab'; });

    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
    let t0 = performance.now();
    this.r.setAnimationLoop((t) => { const dt = Math.min(0.05, Math.max(0, (t - t0) / 1000)); t0 = t; this.frame(dt); });
  }

  private resize() {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (!w || !h) return;
    this.r.setSize(w, h);
    this.cam.aspect = w / h;
    this.cam.fov = w / h < 1 ? 40 : 30;
    this.cam.updateProjectionMatrix();
  }

  private buildSwitch() {
    const shell = new THREE.MeshPhysicalMaterial({ color: '#2c3038', roughness: 0.4 });
    const clear = new THREE.MeshPhysicalMaterial({ color: '#d9e4ea', roughness: 0.15, transparent: true, opacity: 0.55 });
    const metal = new THREE.MeshStandardMaterial({ color: '#d8a24a', metalness: 0.9, roughness: 0.3 });
    const add = (g: THREE.Group, geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; g.add(m); return m; };
    add(this.housing, new RoundedBoxGeometry(13.9, 13.9, 5, 3, 0.6), shell, 0, 0, -2.5);
    add(this.housing, new RoundedBoxGeometry(15.6, 15.6, 1, 3, 0.4), shell, 0, 0, 0.5);
    const top = new THREE.CylinderGeometry(7.4, 10.6, 5.6, 4, 1); top.rotateY(Math.PI / 4); top.rotateX(Math.PI / 2);
    add(this.housing, top, clear, 0, 0, 3.8);
    for (const [x, y] of [[-3.8, 2.5], [2.5, 5]]) { const p = add(this.housing, new THREE.CylinderGeometry(0.7, 0.7, 3.3, 12), metal, x, y, -6.6); p.rotation.x = Math.PI / 2; }
    const post = add(this.housing, new THREE.CylinderGeometry(2, 2, 3, 20), shell, 0, 0, -6.4); post.rotation.x = Math.PI / 2;
    add(this.stem, new RoundedBoxGeometry(7, 5.4, 5, 2, 0.4), this.stemMat, 0, 0, 4.1);
    add(this.stem, new THREE.BoxGeometry(4, 1.3, 3.6), this.stemMat, 0, 0, MX.stemTop - 1.8);
    add(this.stem, new THREE.BoxGeometry(1.1, 4, 3.6), this.stemMat, 0, 0, MX.stemTop - 1.8);
  }

  /** Swing the camera round. Slices open towards +x, so look from there. */
  turnTo(where: 'front' | 'slice') { this.goal = where === 'slice' ? new THREE.Vector3(143, -66, 46) : new THREE.Vector3(-58, -143, 58); }
  setSwitchColor(c: string) { this.stemMat.color.set(c); }
  setColors(c: Record<Slot, string>) { for (const s of SLOTS) this.mats[s].color.set(c[s]); }
  setThin(points: number[], show: boolean) {
    this.thin.geometry.dispose();
    this.thin.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    this.thin.visible = show;
  }
  setMeshes(meshes: MeshData[], ground: number, whole: boolean) {
    for (const id of ['cap', 'base', 'cup'] as const) {
      const g = this.parts[id];
      for (const c of [...g.children]) if (c !== this.thin) { g.remove(c); (c as THREE.Mesh).geometry.dispose(); }
      const box = new THREE.Box3();
      for (const m of meshes.filter((x) => x.part === id)) {
        const mesh = new THREE.Mesh(geometry(m), this.mats[m.slot]);
        mesh.castShadow = mesh.receiveShadow = true;
        mesh.geometry.computeBoundingBox();
        box.union(mesh.geometry.boundingBox!);
        g.add(mesh);
      }
      if (whole) this.bounds[id] = box;
    }
    this.ground = ground;
    this.floor.position.z = ground - 0.05;
    this.grid.position.z = ground - 0.04;
  }

  private frame(dt: number) {
    this.onFrame(dt);
    // With a counter base, everything above it moves up to show what goes inside.
    const up = this.bounds.cup.isEmpty() ? 0 : 16;
    // Three parts spread out need more room, so step back, and return afterwards.
    const far = up > 0 && this.view !== 'whole';
    if (far !== this.far) { this.far = far; this.goal = this.cam.position.clone().setLength(far ? 235 : 164); }
    const goal = this.view === 'exploded' ? { lift: 26 + up, switchLift: 13 + up, bodyLift: up, side: 0 } : { lift: 0, switchLift: 0, bodyLift: 0, side: this.view === 'bed' ? 1 : 0 };
    const k = matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 1 - Math.exp(-dt * 9);
    for (const key of ['lift', 'switchLift', 'bodyLift', 'side'] as const) this.pose[key] += (goal[key] - this.pose[key]) * k;
    const { lift, switchLift, bodyLift, side } = this.pose, { cap, base, cup } = this.bounds;
    const x = this.view === 'whole' ? this.travel : 0;
    this.parts.cap.position.set(side * (4 - cap.min.x), 0, lift - x + side * (this.ground - CAP_Z));
    this.parts.base.position.set(side * (-4 - base.max.x), 0, base.isEmpty() ? 0 : bodyLift + side * (this.ground - base.min.z));
    if (!cup.isEmpty()) this.parts.cup.position.set(0, side * (Math.min(base.min.y, cap.min.y) - 8 - cup.max.y), 0);
    this.housing.position.z = switchLift;
    this.stem.position.z = switchLift - x;
    this.housing.visible = this.stem.visible = side < 0.05;
    this.grid.visible = this.view === 'bed';
    if (!cap.isEmpty()) {
      const topZ = cap.max.z + lift * 0.9;
      this.controls.target.lerp(new THREE.Vector3(0, 0, side > 0.5 ? this.ground + 12 : (this.ground + topZ) / 2 - 2), k);
    }
    if (this.goal) {
      const r = this.cam.position.length() + (this.goal.length() - this.cam.position.length()) * k;
      this.cam.position.lerp(this.goal, k).setLength(r);
      if (this.cam.position.distanceTo(this.goal) < 2) this.goal = null;
    }
    this.controls.update();
    this.r.render(this.scene, this.cam);
  }
}
