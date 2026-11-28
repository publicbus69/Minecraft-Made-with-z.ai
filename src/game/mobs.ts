/* Mobs: zombies & creepers (hostile), sheep & pigs (passive) — boxy procedural
 * models, AI, voxel physics, combat, explosions, day-burning, host-authority
 * multiplayer sync. */
import * as THREE from 'three';
import { Block } from './blocks';
import { hashString, mulberry32 } from './noise';
import { stepBody, type Body } from './physics';
import type { World } from './world';

export type MobType = 'zombie' | 'sheep' | 'pig' | 'creeper';

export interface MobState {
  id: number;
  t: MobType;
  x: number; y: number; z: number;
  yaw: number;
  hp: number;
  anim: 0 | 1;
  dead?: 1;
  /** creeper: seconds spent fusing; absent = not fusing */
  fuse?: number;
}

interface MobDef {
  w: number; h: number;
  speed: number;
  hp: number;
  hostile: boolean;
  damage: number;
  drops: { item: string; min: number; max: number }[];
}

const DEFS: Record<MobType, MobDef> = {
  zombie: { w: 0.3, h: 1.9, speed: 2.6, hp: 20, hostile: true, damage: 3, drops: [{ item: 'rotten_flesh', min: 0, max: 2 }] },
  sheep: { w: 0.45, h: 1.3, speed: 1.5, hp: 8, hostile: false, damage: 0, drops: [{ item: 'block:' + Block.Wool, min: 1, max: 2 }] },
  pig: { w: 0.45, h: 0.9, speed: 1.7, hp: 10, hostile: false, damage: 0, drops: [{ item: 'porkchop', min: 1, max: 2 }] },
  creeper: { w: 0.3, h: 1.7, speed: 2.5, hp: 20, hostile: true, damage: 0, drops: [] },
};

/* ------------------------------------------------------------------ */
/* procedural mob textures                                             */
/* ------------------------------------------------------------------ */

function faceTexture(type: MobType, hurt: boolean): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 8; c.height = 8;
  const ctx = c.getContext('2d')!;
  const px = (x: number, y: number, col: string) => { ctx.fillStyle = col; ctx.fillRect(x, y, 1, 1); };
  if (type === 'zombie') {
    ctx.fillStyle = '#4a7a3c'; ctx.fillRect(0, 0, 8, 8);
    ctx.fillStyle = hurt ? '#a03030' : '#3e6b32';
    for (let i = 0; i < 10; i++) px(Math.floor(Math.random() * 8), Math.floor(Math.random() * 8), hurt ? '#8a2828' : '#446e38');
    // eyes
    px(2, 3, '#1a1a2a'); px(5, 3, '#1a1a2a');
    px(2, 4, '#10101c'); px(5, 4, '#10101c');
    // mouth
    px(3, 6, '#2a4a22'); px(4, 6, '#2a4a22');
  } else if (type === 'sheep') {
    ctx.fillStyle = hurt ? '#c8a0a0' : '#e8e4da'; ctx.fillRect(0, 0, 8, 8);
    ctx.fillStyle = '#e6c8b8'; ctx.fillRect(1, 3, 6, 5); // face
    px(2, 4, '#1a1a1a'); px(5, 4, '#1a1a1a');
    px(3, 6, '#c89888'); px(4, 6, '#c89888');
    ctx.fillStyle = hurt ? '#c8a0a0' : '#e8e4da';
    ctx.fillRect(0, 0, 8, 2); ctx.fillRect(0, 0, 1, 8); ctx.fillRect(7, 0, 1, 8);
  } else if (type === 'creeper') {
    // mottled green skin
    ctx.fillStyle = hurt ? '#b8d8a0' : '#58a848'; ctx.fillRect(0, 0, 8, 8);
    const spots = hurt ? '#8aa878' : '#3e8836';
    for (const [sx, sy] of [[1, 1], [4, 0], [6, 2], [0, 4], [3, 5], [6, 6], [2, 7], [5, 4]] as const) {
      px(sx, sy, spots);
    }
    // iconic face: eyes + open mouth
    ctx.fillStyle = '#101418';
    ctx.fillRect(1, 2, 2, 2); ctx.fillRect(5, 2, 2, 2);
    ctx.fillRect(3, 4, 2, 2); ctx.fillRect(2, 5, 1, 3); ctx.fillRect(5, 5, 1, 3);
  } else {
    ctx.fillStyle = hurt ? '#d87878' : '#eea0a0'; ctx.fillRect(0, 0, 8, 8);
    px(2, 3, '#1a1a1a'); px(5, 3, '#1a1a1a');
    ctx.fillStyle = '#d87888'; ctx.fillRect(2, 5, 4, 2); // snout
    px(3, 6, '#b86070'); px(4, 6, '#b86070');
  }
  const t = new THREE.CanvasTexture(c);
  t.magFilter = THREE.NearestFilter;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function partMat(color: number): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({ color });
}

/* ------------------------------------------------------------------ */
/* model builder                                                       */
/* ------------------------------------------------------------------ */

function limbBox(w: number, h: number, d: number, mat: THREE.Material, yOffset: number): THREE.Group {
  const g = new THREE.Group();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  mesh.position.y = yOffset;
  g.add(mesh);
  return g;
}

interface MobModel {
  group: THREE.Group;
  legs: THREE.Group[];
  arms: THREE.Group[];
  head: THREE.Object3D;
  mats: THREE.MeshBasicMaterial[];
}

function buildModel(type: MobType, hurt: boolean): MobModel {
  const group = new THREE.Group();
  const mats: THREE.MeshBasicMaterial[] = [];
  const legs: THREE.Group[] = [];
  const arms: THREE.Group[] = [];
  const faceMat = new THREE.MeshBasicMaterial({ map: faceTexture(type, hurt) });
  mats.push(faceMat);
  const M = (c: number) => { const m = partMat(c); mats.push(m); return m; };

  if (type === 'zombie') {
    const skin = M(0x4a7a3c), shirt = M(0x2e6e6e), pants = M(0x35416e);
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), [skin, skin, skin, skin, faceMat, skin]);
    head.position.y = 1.65;
    group.add(head);
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.7, 0.3), shirt);
    body.position.y = 1.05;
    group.add(body);
    for (const side of [-1, 1]) {
      const arm = limbBox(0.22, 0.7, 0.22, skin, -0.3);
      arm.position.set(side * 0.385, 1.36, 0);
      arm.rotation.x = -1.35;
      group.add(arm); arms.push(arm);
    }
    for (const side of [-1, 1]) {
      const leg = limbBox(0.24, 0.7, 0.24, pants, -0.35);
      leg.position.set(side * 0.15, 0.7, 0);
      group.add(leg); legs.push(leg);
    }
    return { group, legs, arms, head, mats };
  }

  // creeper: tall body, big head, four stubby legs
  if (type === 'creeper') {
    const skin = M(0x58a848);
    const dark = M(0x3e8836);
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.55, 0.55), [skin, skin, skin, skin, faceMat, skin]);
    head.position.y = 1.42;
    group.add(head);
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.85, 0.28), dark);
    body.position.y = 0.78;
    group.add(body);
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
      const leg = limbBox(0.22, 0.36, 0.24, skin, -0.18);
      leg.position.set(sx * 0.14, 0.36, sz * 0.16);
      group.add(leg); legs.push(leg);
    }
    return { group, legs, arms, head, mats };
  }

  // quadruped: sheep / pig
  const isSheep = type === 'sheep';
  const bodyH = isSheep ? 0.65 : 0.55;
  const legH = isSheep ? 0.4 : 0.28;
  const bodyY = legH + bodyH / 2;
  const bodyLen = isSheep ? 0.85 : 0.95;
  const woolMat = M(isSheep ? 0xe8e4da : 0xeea0a0);
  const faceM = isSheep ? M(0xe6c8b8) : M(0xeea0a0);
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.7, bodyH, bodyLen), woolMat);
  body.position.y = bodyY;
  group.add(body);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.42, 0.4), [faceM, faceM, faceM, faceM, faceMat, faceM]);
  head.position.set(0, bodyY + 0.22, -bodyLen / 2 - 0.12);
  group.add(head);
  const legMat = M(isSheep ? 0xd8d0c4 : 0xe08888);
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
    const leg = limbBox(0.18, legH, 0.18, legMat, -legH / 2);
    leg.position.set(sx * 0.24, legH, sz * (bodyLen / 2 - 0.16));
    group.add(leg); legs.push(leg);
  }
  return { group, legs, arms, head, mats };
}

/* ------------------------------------------------------------------ */
/* mob entity                                                          */
/* ------------------------------------------------------------------ */

export class Mob {
  body: Body;
  type: MobType;
  def: MobDef;
  id: number;
  yaw = 0;
  health: number;
  dead = false;
  deathT = -1;
  hurtT = 0;
  attackCd = 0;
  aiTimer = 0;
  wanderYaw = 0;
  wanderTime = 0;
  moving = false;
  walkPhase = 0;
  burnT = 0;
  /** creeper: seconds on the fuse; -1 = not fusing */
  fuse = -1;
  group: THREE.Group;
  model: MobModel;
  /** network target (non-host interpolation) */
  netX = 0; netY = 0; netZ = 0; netYaw = 0; netMoving: 0 | 1 = 0;

  constructor(id: number, type: MobType, x: number, y: number, z: number) {
    this.id = id;
    this.type = type;
    this.def = DEFS[type];
    this.health = this.def.hp;
    this.body = { x, y, z, vx: 0, vy: 0, vz: 0, w: this.def.w, h: this.def.h, onGround: false };
    this.group = new THREE.Group();
    this.model = buildModel(type, false);
    this.group.add(this.model.group);
    this.netX = x; this.netY = y; this.netZ = z;
  }

  hurt(dmg: number, kx: number, kz: number): void {
    if (this.dead) return;
    this.health -= dmg;
    this.hurtT = 0.45;
    // getting struck defuses a creeper (classic behaviour)
    if (this.type === 'creeper') this.fuse = -1;
    this.body.vx += kx * 6;
    this.body.vz += kz * 6;
    this.body.vy = Math.max(this.body.vy, 4.2);
    // swap in the red-tinted model
    this.rebuildModel(buildModel(this.type, true));
  }

  private rebuildModel(m: MobModel): void {
    // preserve limb swing state
    this.model = m;
    this.group.clear();
    this.group.add(m.group);
  }

  clearHurtLook(): void {
    if (this.hurtT > 0) return;
    const fresh = buildModel(this.type, false);
    this.rebuildModel(fresh);
  }

  dispose(): void {
    this.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
    });
  }
}

/* ------------------------------------------------------------------ */
/* manager                                                             */
/* ------------------------------------------------------------------ */

export interface MobHostContext {
  isHost: boolean;
  /** players to chase / damage */
  players: { id: string; x: number; y: number; z: number }[];
  daylight: number;
  /** damage the LOCAL player; returns true if applied */
  damageLocal: (dmg: number, kx: number, kz: number) => boolean;
  damageRemote: (clientId: string, dmg: number, kx: number, kz: number) => void;
  /** blocks destroyed by explosions (already applied to the local world) */
  blocksChanged: (list: { x: number; y: number; z: number; id: number }[]) => void;
  /** spawn item drops at a position */
  dropLoot: (items: { item: string; n: number }[], x: number, y: number, z: number) => void;
  burst: (x: number, y: number, z: number, hex: string, n?: number) => void;
  sendMobHit: (id: number, dmg: number, kx: number, kz: number) => void;
  onMobsChanged: () => void;
  sfxZombie: () => void;
  sfxAnimal: (type: MobType) => void;
  sfxHit: () => void;
  sfxBoom: () => void;
}

const CHUNK_TOP = 96;

export class MobManager {
  mobs: Mob[] = [];
  private scene: THREE.Scene;
  private world: World;
  private nextId = 1;
  private spawnTimer = 2;
  private rng = mulberry32((Math.random() * 0xffffffff) >>> 0);

  constructor(scene: THREE.Scene, world: World) {
    this.scene = scene;
    this.world = world;
  }

  reset(): void {
    for (const m of this.mobs) { this.scene.remove(m.group); m.dispose(); }
    this.mobs = [];
    this.nextId = (this.rng() * 10000) | 0;
  }

  spawn(type: MobType, x: number, y: number, z: number, id?: number): Mob {
    const mob = new Mob(id ?? this.nextId++, type, x, y, z);
    this.scene.add(mob.group);
    this.mobs.push(mob);
    return mob;
  }

  remove(mob: Mob): void {
    const i = this.mobs.indexOf(mob);
    if (i >= 0) this.mobs.splice(i, 1);
    this.scene.remove(mob.group);
    mob.dispose();
  }

  byId(id: number): Mob | undefined {
    return this.mobs.find((m) => m.id === id);
  }

  /** find first mob hit by a ray (origin, dir normalized) within maxDist */
  raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDist: number): Mob | null {
    let best: Mob | null = null;
    let bestT = maxDist;
    for (const m of this.mobs) {
      if (m.dead) continue;
      const b = m.body;
      // AABB slab test
      const minx = b.x - b.w, maxx = b.x + b.w;
      const miny = b.y, maxy = b.y + b.h;
      const minz = b.z - b.w, maxz = b.z + b.w;
      let t0 = 0, t1 = bestT;
      let ok = true;
      for (const [o, d, mn, mx] of [[ox, dx, minx, maxx], [oy, dy, miny, maxy], [oz, dz, minz, maxz]] as const) {
        if (Math.abs(d) < 1e-9) {
          if (o < mn || o > mx) { ok = false; break; }
          continue;
        }
        let ta = (mn - o) / d, tb = (mx - o) / d;
        if (ta > tb) { const tmp = ta; ta = tb; tb = tmp; }
        t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
        if (t0 > t1) { ok = false; break; }
      }
      if (ok && t0 < bestT) { bestT = t0; best = m; }
    }
    return best;
  }

  private surfaceAt(x: number, z: number): number | null {
    // topmost solid block in a generated chunk; null if unloaded/underwater
    if (!this.world.hasDataAt(x, z)) return null;
    for (let y = CHUNK_TOP - 1; y > 0; y--) {
      const b = this.world.getBlock(Math.floor(x), y, Math.floor(z));
      if (b === Block.Water) return null;
      if (b !== Block.Air) {
        const above = this.world.getBlock(Math.floor(x), y + 1, Math.floor(z));
        if (above === Block.Air || above === Block.TallGrass) return y + 1;
        return null;
      }
    }
    return null;
  }

  /** periodic host-side spawning */
  private trySpawn(ctx: MobHostContext): void {
    const players = ctx.players;
    if (players.length === 0) return;
    const hostiles = this.mobs.filter((m) => m.def.hostile && !m.dead).length;
    const passives = this.mobs.length - hostiles;
    const night = ctx.daylight < 0.45;
    const wantHostile = night && hostiles < 8;
    const wantPassive = passives < 10;
    if (!wantHostile && !wantPassive) return;
    if (this.rng() > 0.55) return;

    const p = players[Math.floor(this.rng() * players.length)];
    const ang = this.rng() * Math.PI * 2;
    const dist = 22 + this.rng() * 26;
    const x = p.x + Math.cos(ang) * dist;
    const z = p.z + Math.sin(ang) * dist;
    const y = this.surfaceAt(x, z);
    if (y === null || y < 2) return;
    const ground = this.world.getBlock(Math.floor(x), y - 1, Math.floor(z));
    if (wantHostile) {
      this.spawn(this.rng() < 0.68 ? 'zombie' : 'creeper', x, y + 0.01, z);
    } else if (wantPassive && (ground === Block.Grass || ground === Block.SnowGrass)) {
      this.spawn(this.rng() < 0.5 ? 'sheep' : 'pig', x, y + 0.01, z);
    }
  }

  private skyExposed(x: number, y: number, z: number): boolean {
    const bx = Math.floor(x), bz = Math.floor(z);
    for (let yy = Math.floor(y) + 2; yy < CHUNK_TOP; yy++) {
      if (this.world.solidAt(bx, yy, bz)) return false;
    }
    return true;
  }

  /** full host simulation step */
  private simulate(m: Mob, dt: number, ctx: MobHostContext): void {
    const b = m.body;
    m.aiTimer -= dt;
    m.attackCd -= dt;

    // hurt model restore
    if (m.hurtT > 0) {
      m.hurtT -= dt;
      if (m.hurtT <= 0) m.clearHurtLook();
    }

    // pick behaviour
    let speed = 0;
    if (m.def.hostile) {
      // chase nearest player
      let near: { id: string; x: number; y: number; z: number } | null = null;
      let nd = 17 * 17;
      for (const p of ctx.players) {
        const d = (p.x - b.x) ** 2 + (p.y - b.y) ** 2 + (p.z - b.z) ** 2;
        if (d < nd) { nd = d; near = p; }
      }
      if (near) {
        m.yaw = Math.atan2(-(near.x - b.x), -(near.z - b.z));
        speed = m.def.speed;
        const distSq = (near.x - b.x) ** 2 + (near.y - b.y) ** 2 + (near.z - b.z) ** 2;
        // creeper: close in, then hiss & swell before blowing up
        if (m.type === 'creeper') {
          const d = Math.sqrt(distSq);
          if (d < 2.8) {
            speed = 0;
            if (m.fuse < 0) { m.fuse = 0; ctx.sfxZombie(); }
            m.fuse += dt;
            if (m.fuse >= 1.5) { this.explode(m, ctx); return; }
          } else if (d > 5.5 && m.fuse >= 0) {
            m.fuse = -1; // player escaped — defuse
          } else if (m.fuse >= 0) {
            m.fuse += dt * 0.4; // crawling slowly while fusing
          }
        } else if (distSq < 2.1 && m.attackCd <= 0) {
          m.attackCd = 1.1;
          const kx = (near.x - b.x), kz = (near.z - b.z);
          const kl = Math.hypot(kx, kz) || 1;
          if (near.id === 'local') ctx.damageLocal(m.def.damage, kx / kl, kz / kl);
          else ctx.damageRemote(near.id, m.def.damage, kx / kl, kz / kl);
        }
      } else if (m.aiTimer <= 0) {
        m.aiTimer = 2 + this.rng() * 3;
        m.wanderYaw = this.rng() * Math.PI * 2;
        m.wanderTime = this.rng() < 0.5 ? 0 : 1 + this.rng() * 1.6;
      }
      if (!near && m.wanderTime > 0) { m.yaw = m.wanderYaw; speed = m.def.speed * 0.45; m.wanderTime -= dt; }
      // burn in daylight
      if (ctx.daylight > 0.62 && this.skyExposed(b.x, b.y, b.z)) {
        m.burnT -= dt;
        if (m.burnT <= 0) {
          m.burnT = 1.4;
          m.health -= 2;
          ctx.burst(b.x, b.y + 1, b.z, '#ff8830', 8);
          if (m.health <= 0) this.kill(m, ctx);
        }
      }
    } else {
      // passive wander + flee
      if (m.aiTimer <= 0) {
        m.aiTimer = 2.5 + this.rng() * 3.5;
        m.wanderYaw = this.rng() * Math.PI * 2;
        m.wanderTime = this.rng() < 0.4 ? 0 : 1.2 + this.rng() * 2;
        if (this.rng() < 0.18) {
          // ambient sound occasionally
          const dist = this.nearestPlayerDist(ctx, b);
          if (dist < 14) ctx.sfxAnimal(m.type);
        }
      }
      if (m.hurtT > 0.05) {
        // flee direction = away from last knockback
        speed = m.def.speed * 1.6;
        m.yaw = Math.atan2(b.vx, b.vz) + Math.PI;
        m.wanderTime = 2.6;
        m.aiTimer = 2.6;
      } else if (m.wanderTime > 0) {
        speed = m.def.speed * 0.5;
        m.yaw = m.wanderYaw;
        m.wanderTime -= dt;
      }
    }

    // steer
    if (speed > 0 && !m.dead) {
      const sin = Math.sin(m.yaw), cos = Math.cos(m.yaw);
      b.vx += (-(sin) * speed - b.vx) * Math.min(1, dt * 8);
      b.vz += (-(cos) * speed - b.vz) * Math.min(1, dt * 8);
      m.moving = true;
    } else {
      b.vx *= Math.exp(-6 * dt);
      b.vz *= Math.exp(-6 * dt);
      m.moving = Math.hypot(b.vx, b.vz) > 0.25;
    }

    // float in water
    if (this.world.getBlock(Math.floor(b.x), Math.floor(b.y + 0.3), Math.floor(b.z)) === Block.Water) {
      b.vy += 22 * dt;
      if (b.vy > 2.4) b.vy = 2.4;
    }

    const preVx = b.vx, preVz = b.vz;
    stepBody(this.world, b, dt);
    // auto-jump when blocked
    if (m.moving && b.onGround && (Math.abs(preVx) > 0.4 && b.vx === 0 || Math.abs(preVz) > 0.4 && b.vz === 0)) {
      b.vy = 8.2;
    }
    // de-stuck
    if (b.onGround && (b.x !== b.x || b.y < -8)) {
      b.y = 70; b.vy = 0;
    }
  }

  private nearestPlayerDist(ctx: MobHostContext, b: Body): number {
    let d = 1e9;
    for (const p of ctx.players) d = Math.min(d, Math.hypot(p.x - b.x, p.y - b.y, p.z - b.z));
    return d;
  }

  kill(m: Mob, ctx: MobHostContext): void {
    if (m.dead) return;
    m.dead = true;
    m.deathT = 0;
    ctx.onMobsChanged();
  }

  /** creeper detonation: carve a crater, wreck players & mobs, go out loud */
  private explode(m: Mob, ctx: MobHostContext): void {
    const bx = m.body.x, by = m.body.y + m.body.h * 0.5, bz = m.body.z;
    const R = 2.6;
    const changed: { x: number; y: number; z: number; id: number }[] = [];
    const r = Math.ceil(R);
    for (let x = Math.floor(bx) - r; x <= Math.floor(bx) + r; x++) {
      for (let y = Math.max(1, Math.floor(by) - r); y <= Math.floor(by) + r; y++) {
        for (let z = Math.floor(bz) - r; z <= Math.floor(bz) + r; z++) {
          const d = Math.hypot(x + 0.5 - bx, y + 0.5 - by, z + 0.5 - bz);
          if (d > R + (this.rng() - 0.5) * 0.6) continue;
          const cur = this.world.getBlock(x, y, z);
          if (cur === Block.Air || cur === Block.Water || cur === Block.Bedrock) continue;
          this.world.setBlock(x, y, z, Block.Air);
          changed.push({ x, y, z, id: Block.Air });
        }
      }
    }
    if (changed.length) ctx.blocksChanged(changed);
    // blast damage falls off with distance
    for (const p of ctx.players) {
      const d = Math.hypot(p.x - bx, p.y + 0.9 - by, p.z - bz);
      if (d > 6) continue;
      const dmg = Math.round(15 * (1 - d / 6));
      if (dmg <= 0) continue;
      const kx = p.x - bx, kz = p.z - bz;
      const kl = Math.hypot(kx, kz) || 1;
      if (p.id === 'local') ctx.damageLocal(dmg, kx / kl, kz / kl);
      else ctx.damageRemote(p.id, dmg, kx / kl, kz / kl);
    }
    // chain damage other mobs (skipping the creeper itself)
    for (const other of [...this.mobs]) {
      if (other === m || other.dead) continue;
      const d = Math.hypot(other.body.x - bx, other.body.y + other.body.h * 0.5 - by, other.body.z - bz);
      if (d > 4.5) continue;
      const dmg = Math.round(15 * (1 - d / 4.5));
      if (dmg <= 0) continue;
      const kx = other.body.x - bx, kz = other.body.z - bz;
      const kl = Math.hypot(kx, kz) || 1;
      this.applyHit(other.id, dmg, kx / kl, kz / kl, ctx);
    }
    ctx.sfxBoom();
    for (let i = 0; i < 5; i++) {
      ctx.burst(bx + (this.rng() - 0.5) * 2, by + (this.rng() - 0.5) * 2, bz + (this.rng() - 0.5) * 2,
        i % 2 === 0 ? '#8890a0' : '#ffb050', 14);
    }
    this.kill(m, ctx);
    m.deathT = 0.8; // skip the topple animation — it's gone
    this.remove(m);
  }

  /** host: apply damage coming from any client (local attacker included) */
  applyHit(id: number, dmg: number, kx: number, kz: number, ctx: MobHostContext): void {
    const m = this.byId(id);
    if (!m || m.dead) return;
    m.hurt(dmg, kx, kz);
    ctx.sfxHit();
    ctx.burst(m.body.x, m.body.y + m.body.h * 0.6, m.body.z, '#c03030', 10);
    if (m.health <= 0) {
      this.kill(m, ctx);
      for (const d of m.def.drops) {
        const n = d.min + Math.floor(this.rng() * (d.max - d.min + 1));
        if (n > 0) ctx.dropLoot([{ item: d.item, n }], m.body.x, m.body.y + 0.4, m.body.z);
      }
    }
  }

  /** host: full update; returns the network snapshot */
  updateHost(dt: number, ctx: MobHostContext): MobState[] {
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0) {
      this.spawnTimer = 1.6;
      this.trySpawn(ctx);
    }
    // despawn far mobs
    for (const m of [...this.mobs]) {
      const d = this.nearestPlayerDist(ctx, m.body);
      if (!m.dead && d > 88) this.remove(m);
    }
    for (const m of [...this.mobs]) {
      if (m.dead) {
        m.deathT += dt;
        if (m.deathT > 0.8) this.remove(m);
        continue;
      }
      this.simulate(m, dt, ctx);
    }
    return this.mobs.map((m) => ({
      id: m.id, t: m.type,
      x: +m.body.x.toFixed(2), y: +m.body.y.toFixed(2), z: +m.body.z.toFixed(2),
      yaw: +m.yaw.toFixed(2), hp: m.health,
      anim: m.moving ? 1 : 0,
      dead: m.dead ? 1 : undefined,
      fuse: m.type === 'creeper' && m.fuse >= 0 ? +m.fuse.toFixed(2) : undefined,
    }));
  }

  /** client: apply a network snapshot (non-host) */
  applySnapshot(states: MobState[]): void {
    const seen = new Set<number>();
    for (const s of states) {
      seen.add(s.id);
      let m = this.byId(s.id);
      if (!m) {
        m = this.spawn(s.t, s.x, s.y, s.z, s.id);
        m.body.x = s.x; m.body.y = s.y; m.body.z = s.z;
      }
      m.netX = s.x; m.netY = s.y; m.netZ = s.z;
      m.netYaw = s.yaw;
      m.netMoving = s.anim;
      if (s.dead && !m.dead) { m.dead = true; m.deathT = 0.3; }
      m.health = s.hp;
      if (m.type === 'creeper') m.fuse = s.fuse ?? -1;
    }
    for (const m of [...this.mobs]) {
      if (!seen.has(m.id) && !m.dead) this.remove(m);
    }
  }

  /** render update for every mob (all peers) */
  render(dt: number, camPos: { x: number; y: number; z: number }, host: boolean): void {
    for (const m of this.mobs) {
      const b = m.body;
      if (m.dead) {
        const t = Math.min(1, m.deathT / 0.7);
        m.model.group.rotation.z = t * Math.PI * 0.5;
        m.model.group.position.y = -0.15 * t;
        continue;
      }
      if (!host) {
        // interpolate toward network state
        const k = Math.min(1, dt * 10);
        b.x += (m.netX - b.x) * k;
        b.y += (m.netY - b.y) * k;
        b.z += (m.netZ - b.z) * k;
        m.yaw = m.netYaw;
        m.moving = m.netMoving === 1;
      }
      const d = Math.hypot(camPos.x - b.x, camPos.z - b.z);
      m.group.visible = d < 90;
      if (!m.group.visible) continue;
      m.group.position.set(b.x, b.y, b.z);
      m.group.rotation.y = m.yaw;
      // creeper fuse: swell + shiver
      if (m.type === 'creeper' && m.fuse >= 0) {
        const pulse = 1 + Math.abs(Math.sin(m.fuse * 13)) * 0.22;
        m.group.scale.set(pulse, 1 + (pulse - 1) * 0.5, pulse);
        m.group.position.x += (this.rng() - 0.5) * 0.02;
        m.group.position.z += (this.rng() - 0.5) * 0.02;
      } else if (m.type === 'creeper') {
        m.group.scale.set(1, 1, 1);
      }
      // walk animation
      if (m.moving) m.walkPhase += dt * 9;
      const swing = m.moving ? Math.sin(m.walkPhase) * 0.55 : 0;
      const legs = m.model.legs;
      for (let i = 0; i < legs.length; i++) {
        legs[i].rotation.x = swing * (i % 2 === 0 ? 1 : -1);
      }
      for (let i = 0; i < m.model.arms.length; i++) {
        m.model.arms[i].rotation.x = -1.35 + Math.sin(m.walkPhase + i * Math.PI) * 0.12;
      }
    }
  }

  serializeHostSeed(): MobState[] {
    return this.mobs.map((m) => ({
      id: m.id, t: m.type, x: m.body.x, y: m.body.y, z: m.body.z,
      yaw: m.yaw, hp: m.health, anim: m.moving ? 1 : 0,
      fuse: m.type === 'creeper' && m.fuse >= 0 ? m.fuse : undefined,
    }));
  }
}

/** deterministic per-name player skin hue */
export const hueFor = (name: string): number => hashString(name) % 360;
