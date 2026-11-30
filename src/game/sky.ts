/* Sky: day/night cycle, sun & moon, stars, drifting clouds, fog. */
import * as THREE from 'three';
import { mulberry32 } from './noise';

const SKY_STOPS: { t: number; c: THREE.Color }[] = [
  { t: 0.00, c: new THREE.Color('#c2743f') }, // dawn glow
  { t: 0.05, c: new THREE.Color('#8fb8e8') },
  { t: 0.12, c: new THREE.Color('#79aef5') }, // day
  { t: 0.42, c: new THREE.Color('#79aef5') },
  { t: 0.50, c: new THREE.Color('#d98a4e') }, // sunset
  { t: 0.56, c: new THREE.Color('#232c4e') },
  { t: 0.62, c: new THREE.Color('#0a0e1e') }, // night
  { t: 0.94, c: new THREE.Color('#0a0e1e') },
  { t: 1.00, c: new THREE.Color('#c2743f') },
];

function lerpColor(out: THREE.Color, t: number): void {
  let a = SKY_STOPS[0], b = SKY_STOPS[SKY_STOPS.length - 1];
  for (let i = 0; i < SKY_STOPS.length - 1; i++) {
    if (t >= SKY_STOPS[i].t && t <= SKY_STOPS[i + 1].t) {
      a = SKY_STOPS[i]; b = SKY_STOPS[i + 1];
      break;
    }
  }
  const span = b.t - a.t || 1;
  const f = Math.min(1, Math.max(0, (t - a.t) / span));
  out.copy(a.c).lerp(b.c, f);
}

function sunTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = 'rgba(255,244,200,0.55)';
  ctx.fillRect(2, 2, 28, 28);
  ctx.fillStyle = '#fff7d8';
  ctx.fillRect(6, 6, 20, 20);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(10, 10, 12, 12);
  const t = new THREE.CanvasTexture(c);
  t.magFilter = THREE.NearestFilter;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function moonTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = 'rgba(210,220,235,0.35)';
  ctx.fillRect(3, 3, 26, 26);
  ctx.fillStyle = '#dfe6f2';
  ctx.fillRect(7, 7, 18, 18);
  ctx.fillStyle = '#b8c2d4';
  ctx.fillRect(11, 10, 4, 4); ctx.fillRect(19, 16, 3, 3); ctx.fillRect(13, 19, 3, 3);
  const t = new THREE.CanvasTexture(c);
  t.magFilter = THREE.NearestFilter;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const CLOUD_COUNT = 42;
const CLOUD_FIELD = 640;

export class Sky {
  private scene: THREE.Scene;
  private sun: THREE.Mesh;
  private moon: THREE.Mesh;
  private stars: THREE.Points;
  private starMat: THREE.PointsMaterial;
  private clouds: THREE.InstancedMesh;
  private cloudBase: Float32Array;
  private fog: THREE.Fog;
  private time = 0; // seconds
  /** elapsed sky time in seconds (drives water animation) */
  get elapsed(): number {
    return this.time;
  }
  readonly dayLength = 480; // seconds per full cycle
  timeOfDay = 0.08;
  daylight = 1;
  private viewDist = 120;
  private bg = new THREE.Color();
  private tmpM = new THREE.Matrix4();
  private tmpV = new THREE.Vector3();

  constructor(scene: THREE.Scene, seed: number, viewDist: number) {
    this.scene = scene;

    this.bg.set('#79aef5');
    scene.background = this.bg;
    this.fog = new THREE.Fog(this.bg.getHex(), viewDist * 0.45, viewDist * 0.98);
    scene.fog = this.fog;

    this.sun = new THREE.Mesh(
      new THREE.PlaneGeometry(52, 52),
      new THREE.MeshBasicMaterial({ map: sunTexture(), transparent: true, fog: false, depthWrite: false }),
    );
    this.moon = new THREE.Mesh(
      new THREE.PlaneGeometry(34, 34),
      new THREE.MeshBasicMaterial({ map: moonTexture(), transparent: true, fog: false, depthWrite: false }),
    );
    scene.add(this.sun, this.moon);

    // stars
    const rand = mulberry32(seed ^ 0x57A2);
    const starPos = new Float32Array(650 * 3);
    for (let i = 0; i < 650; i++) {
      // uniform-ish on sphere
      const u = rand() * 2 - 1;
      const a = rand() * Math.PI * 2;
      const r = Math.sqrt(1 - u * u);
      starPos[i * 3] = Math.cos(a) * r * 420;
      starPos[i * 3 + 1] = Math.abs(u) * 420 * (rand() < 0.5 ? -0.15 : 1);
      starPos[i * 3 + 2] = Math.sin(a) * r * 420;
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    this.starMat = new THREE.PointsMaterial({
      color: 0xffffff, size: 1.7, sizeAttenuation: false,
      transparent: true, opacity: 0, fog: false, depthWrite: false,
    });
    this.stars = new THREE.Points(sg, this.starMat);
    scene.add(this.stars);

    // clouds: one flat box instanced field
    const cgeo = new THREE.BoxGeometry(1, 1, 1);
    const cmat = new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: 0.42, fog: false, depthWrite: false,
    });
    this.clouds = new THREE.InstancedMesh(cgeo, cmat, CLOUD_COUNT);
    this.clouds.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.clouds.frustumCulled = false;
    this.cloudBase = new Float32Array(CLOUD_COUNT * 4);
    for (let i = 0; i < CLOUD_COUNT; i++) {
      this.cloudBase[i * 4] = (rand() - 0.5) * CLOUD_FIELD;      // x
      this.cloudBase[i * 4 + 1] = 88 + rand() * 6;                // y
      this.cloudBase[i * 4 + 2] = (rand() - 0.5) * CLOUD_FIELD;   // z
      this.cloudBase[i * 4 + 3] = 14 + rand() * 26;               // scale
    }
    scene.add(this.clouds);
  }

  setViewDist(dist: number): void {
    this.viewDist = dist;
    this.fog.near = dist * 0.45;
    this.fog.far = dist * 0.98;
  }

  /** advance time and update visuals; cam = camera position, underwater tints everything */
  update(dt: number, cam: THREE.Vector3, underwater: boolean): void {
    this.time += dt;
    this.timeOfDay = (this.timeOfDay + dt / this.dayLength) % 1;

    const a = this.timeOfDay * Math.PI * 2; // 0 sunrise, 0.25 noon
    const el = Math.sin(a); // sun elevation
    const sunDir = this.tmpV.set(Math.cos(a), el, 0.28).normalize();

    // block/world brightness
    const d = Math.min(1, Math.max(0, el * 2.4 + 0.18));
    this.daylight = 0.22 + 0.78 * d;

    lerpColor(this.bg, this.timeOfDay);
    if (underwater) {
      this.bg.setRGB(0.08, 0.22, 0.45);
      this.fog.near = 2;
      this.fog.far = 24;
    } else {
      this.fog.near = this.viewDist * 0.45;
      this.fog.far = this.viewDist * 0.98;
    }
    this.scene.background = this.bg;
    this.fog.color.copy(this.bg);

    // celestial bodies follow the camera
    this.sun.position.copy(cam).addScaledVector(sunDir, 430);
    this.sun.lookAt(cam);
    this.sun.visible = el > -0.35;
    (this.sun.material as THREE.MeshBasicMaterial).opacity = Math.min(1, Math.max(0, (el + 0.35) * 4));
    this.moon.position.copy(cam).addScaledVector(sunDir, -430);
    this.moon.lookAt(cam);
    this.moon.visible = el < 0.35;

    // stars
    this.stars.position.copy(cam);
    this.starMat.opacity = Math.min(1, Math.max(0, -el * 3)) * 0.9;

    // clouds drift & wrap around the camera
    const drift = this.time * 1.6;
    for (let i = 0; i < CLOUD_COUNT; i++) {
      let x = this.cloudBase[i * 4] + drift;
      const y = this.cloudBase[i * 4 + 1];
      let z = this.cloudBase[i * 4 + 2];
      const s = this.cloudBase[i * 4 + 3];
      // wrap into [cam-320, cam+320]
      x = cam.x + (((x - cam.x) % CLOUD_FIELD) + CLOUD_FIELD * 1.5) % CLOUD_FIELD - CLOUD_FIELD / 2;
      z = cam.z + (((z - cam.z) % CLOUD_FIELD) + CLOUD_FIELD * 1.5) % CLOUD_FIELD - CLOUD_FIELD / 2;
      this.tmpM.makeScale(s, 3.2, s * 0.62);
      this.tmpM.setPosition(x, y, z);
      this.clouds.setMatrixAt(i, this.tmpM);
    }
    this.clouds.instanceMatrix.needsUpdate = true;
    (this.clouds.material as THREE.MeshBasicMaterial).color.setScalar(Math.min(1, 0.35 + this.daylight));
  }

  /** HH:MM style clock for the debug overlay */
  clockString(): string {
    const total = this.timeOfDay * 24 * 60;
    const h = Math.floor(total / 60);
    const m = Math.floor(total % 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }
}
