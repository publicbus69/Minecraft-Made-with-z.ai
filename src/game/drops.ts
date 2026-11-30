/* Item drops: spinning pickup entities with magnet collection. */
import * as THREE from 'three';
import { Block, BLOCKS } from './blocks';
import { stepBody, type Body } from './physics';
import { itemIcon, type Stack } from './items';
import type { TextureAtlas } from './atlas';
import type { World } from './world';

interface DropVisual { mesh: THREE.Mesh }

export class Drop {
  body: Body;
  stack: Stack;
  id: number;
  age = 0;
  pickupDelay = 0.5;
  mesh: THREE.Mesh;
  dead = false;
  netX?: number; netY?: number; netZ?: number;

  constructor(id: number, stack: Stack, x: number, y: number, z: number, atlas: TextureAtlas, scene: THREE.Scene) {
    this.id = id;
    this.stack = stack;
    this.body = { x, y, z, vx: (Math.random() - 0.5) * 2.4, vy: 3 + Math.random() * 1.5, vz: (Math.random() - 0.5) * 2.4, w: 0.12, h: 0.24, onGround: false };
    this.mesh = Drop.buildMesh(stack, atlas);
    this.mesh.position.set(x, y + 0.1, z);
    scene.add(this.mesh);
  }

  static buildMesh(s: Stack, atlas: TextureAtlas): THREE.Mesh {
    const def = itemDefOrBlock(s.id);
    let mesh: THREE.Mesh;
    if (def.block !== undefined && !BLOCKS[def.block]?.cross) {
      // mini textured cube
      const bdef = BLOCKS[def.block]!;
      const mats = [
        atlas.shadedMat(bdef.tiles[1], 0.78),
        atlas.shadedMat(bdef.tiles[1], 0.58),
        atlas.shadedMat(bdef.tiles[0], 1),
        atlas.shadedMat(bdef.tiles[2], 0.7),
        atlas.shadedMat(bdef.tiles[1], 0.82),
        atlas.shadedMat(bdef.tiles[1], 0.82),
      ];
      mesh = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.28, 0.28), mats);
    } else {
      // flat item sprite (tools, food, flowers)
      const tex = Drop.spriteTexture(s.id, def, atlas);
      mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(0.3, 0.3),
        new THREE.MeshBasicMaterial({ map: tex, transparent: true, alphaTest: 0.4, side: THREE.DoubleSide }),
      );
    }
    return mesh;
  }

  private static spriteCache = new Map<string, THREE.Texture>();
  private static spriteTexture(id: string, def: { block?: number }, atlas: TextureAtlas): THREE.Texture {
    const key = id;
    const hit = Drop.spriteCache.get(key);
    if (hit) return hit;
    const c = document.createElement('canvas');
    c.width = 16; c.height = 16;
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingEnabled = false;
    if (def.block !== undefined) {
      ctx.drawImage(atlas.shadedTile(BLOCKS[def.block]!.tiles[0], 1), 0, 0);
    } else {
      ctx.drawImage(itemIcon(id), 0, 0);
    }
    const t = new THREE.CanvasTexture(c);
    t.magFilter = THREE.NearestFilter;
    t.colorSpace = THREE.SRGBColorSpace;
    Drop.spriteCache.set(key, t);
    return t;
  }

  update(dt: number, world: World, scene: THREE.Scene): void {
    this.age += dt;
    this.pickupDelay -= dt;
    if (this.netX !== undefined && this.netY !== undefined && this.netZ !== undefined) {
      // remote drop: just follow the network position
      this.mesh.position.set(this.netX, this.netY + 0.12 + Math.sin(this.age * 2.4) * 0.05, this.netZ);
      this.mesh.rotation.y = this.age * 1.6;
      return;
    }
    // damp horizontal quickly
    this.body.vx *= Math.exp(-4 * dt);
    this.body.vz *= Math.exp(-4 * dt);
    stepBody(world, this.body, dt, 22, 30);
    this.mesh.position.set(this.body.x, this.body.y + 0.12 + Math.sin(this.age * 2.4) * 0.045, this.body.z);
    this.mesh.rotation.y = this.age * 1.6;
    // despawn after 4 minutes
    if (this.age > 240) { this.dead = true; scene.remove(this.mesh); }
  }

  dispose(scene: THREE.Scene): void {
    scene.remove(this.mesh);
    this.mesh.geometry.dispose();
  }
}

function itemDefOrBlock(id: string): { block?: number } {
  if (id.startsWith('block:')) return { block: parseInt(id.slice(6), 10) };
  return {};
}

export class DropManager {
  drops: Drop[] = [];
  private scene: THREE.Scene;
  private atlas: TextureAtlas;
  private nextId = 1;

  constructor(scene: THREE.Scene, atlas: TextureAtlas) {
    this.scene = scene;
    this.atlas = atlas;
  }

  reset(): void {
    for (const d of this.drops) d.dispose(this.scene);
    this.drops = [];
  }

  spawn(stack: Stack, x: number, y: number, z: number, id?: number): Drop {
    const d = new Drop(id ?? this.nextId++, stack, x, y, z, this.atlas, this.scene);
    this.drops.push(d);
    return d;
  }

  remove(d: Drop): void {
    const i = this.drops.indexOf(d);
    if (i >= 0) this.drops.splice(i, 1);
    d.dispose(this.scene);
  }

  byId(id: number): Drop | undefined {
    return this.drops.find((d) => d.id === id);
  }

  /** update all; magnet+collect into inv for local player; returns collected stacks */
  update(
    dt: number,
    world: World,
    px: number, py: number, pz: number,
    collect: (s: Stack) => boolean,
    onRemotePickup?: (id: number) => void,
  ): Stack[] {
    const got: Stack[] = [];
    for (const d of [...this.drops]) {
      d.update(dt, world, this.scene);
      if (d.dead) { this.remove(d); continue; }
      if (d.netX !== undefined) continue; // remote drops: not collectible by us
      if (d.pickupDelay > 0) continue;
      const dist = Math.hypot(d.body.x - px, d.body.y + 0.15 - (py + 0.9), d.body.z - pz);
      if (dist < 1.7) {
        // magnet
        const k = Math.min(1, dt * 9);
        d.body.x += (px - d.body.x) * k;
        d.body.y += (py + 0.8 - d.body.y) * k;
        d.body.z += (pz - d.body.z) * k;
      }
      if (dist < 0.9) {
        if (collect(d.stack)) {
          got.push(d.stack);
          this.remove(d);
          onRemotePickup?.(d.id);
        }
      }
    }
    return got;
  }

  serialize(): { id: number; item: string; n: number; x: number; y: number; z: number }[] {
    return this.drops
      .filter((d) => d.netX === undefined)
      .map((d) => ({ id: d.id, item: d.stack.id, n: d.stack.n, x: +d.body.x.toFixed(2), y: +d.body.y.toFixed(2), z: +d.body.z.toFixed(2) }));
  }
}
