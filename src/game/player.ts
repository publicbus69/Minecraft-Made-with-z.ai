/* Player: AABB voxel physics — walk, sprint, sneak, jump, swim, fly. */
import * as THREE from 'three';
import { Block } from './blocks';
import type { World } from './world';

export interface InputState {
  forward: boolean;
  back: boolean;
  left: boolean;
  right: boolean;
  jump: boolean;
  sneak: boolean;
  sprint: boolean;
  /** touch joystick analog [-1,1] (optional) */
  analogX: number;
  analogY: number;
}

export const createInputState = (): InputState => ({
  forward: false, back: false, left: false, right: false,
  jump: false, sneak: false, sprint: false, analogX: 0, analogY: 0,
});

const WIDTH_HALF = 0.3;
const HEIGHT = 1.8;
export const EYE_HEIGHT = 1.62;

const GRAVITY = 28;
const JUMP_V = 9.0;
const TERMINAL = 55;

export class Player {
  pos = new THREE.Vector3(0.5, 60, 0.5);
  vel = new THREE.Vector3();
  yaw = 0;
  pitch = 0;
  onGround = false;
  flying = false;
  sprinting = false;
  inWater = false;
  headInWater = false;
  /** horizontal speed for view-bob / fov effects */
  horizSpeed = 0;
  /** hearts: 20 half-heart units = 10 hearts */
  health = 20;
  readonly maxHealth = 20;
  dead = false;
  /** seconds since last damage (drives regen + red flash) */
  sinceHurt = 99;
  private fallDist = 0;
  private regenAcc = 0;

  hurt(dmg: number, kx = 0, kz = 0): boolean {
    if (this.dead || this.flying || dmg <= 0) return false;
    this.health = Math.max(0, this.health - dmg);
    this.sinceHurt = 0;
    if (kx || kz) {
      this.vel.x += kx * 7;
      this.vel.z += kz * 7;
      this.vel.y = Math.max(this.vel.y, 4.6);
    }
    if (this.health <= 0) this.dead = true;
    return true;
  }

  heal(n: number): boolean {
    if (this.dead || this.health >= this.maxHealth) return false;
    this.health = Math.min(this.maxHealth, this.health + n);
    return true;
  }

  /** full reset at a respawn point */
  respawnAt(x: number, y: number, z: number): void {
    this.pos.set(x, y, z);
    this.vel.set(0, 0, 0);
    this.health = this.maxHealth;
    this.dead = false;
    this.fallDist = 0;
    this.sinceHurt = 99;
  }

  private world: World;

  constructor(world: World) {
    this.world = world;
  }

  eyePosition(target: THREE.Vector3): THREE.Vector3 {
    return target.set(this.pos.x, this.pos.y + EYE_HEIGHT, this.pos.z);
  }

  private blockAt(x: number, y: number, z: number): number {
    return this.world.getBlock(Math.floor(x), Math.floor(y), Math.floor(z));
  }

  private collides(px: number, py: number, pz: number): boolean {
    const x0 = Math.floor(px - WIDTH_HALF + 1e-7);
    const x1 = Math.floor(px + WIDTH_HALF - 1e-7);
    const y0 = Math.floor(py + 1e-7);
    const y1 = Math.floor(py + HEIGHT - 1e-7);
    const z0 = Math.floor(pz - WIDTH_HALF + 1e-7);
    const z1 = Math.floor(pz + WIDTH_HALF - 1e-7);
    for (let y = y0; y <= y1; y++) {
      for (let z = z0; z <= z1; z++) {
        for (let x = x0; x <= x1; x++) {
          if (this.world.solidAt(x, y, z)) return true;
        }
      }
    }
    return false;
  }

  /**
   * Push the player out of solid blocks they are somehow embedded in
   * (e.g. a chunk streamed in around them, a restored save inside terrain,
   * a teleport). Small bounded nudges — never a full-block teleport.
   * Upwards first, then along the four horizontal directions.
   */
  depenetrate(): void {
    const p = this.pos;
    // +0.02 tolerance so the normal "standing on ground" foot dip never triggers this
    if (!this.collides(p.x, p.y + 0.02, p.z)) return;
    const startY = p.y;
    for (let i = 0; i < 60 && this.collides(p.x, p.y + 0.02, p.z); i++) p.y += 0.05; // up to 3 blocks
    if (!this.collides(p.x, p.y + 0.02, p.z)) { this.vel.y = Math.max(0, this.vel.y); return; }
    p.y = startY;
    const sx = p.x, sz = p.z;
    const dirs: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (const [dx, dz] of dirs) {
      p.x = sx; p.z = sz;
      for (let i = 0; i < 18; i++) { // up to 0.9 blocks sideways
        p.x += dx * 0.05; p.z += dz * 0.05;
        if (!this.collides(p.x, p.y + 0.02, p.z)) { this.vel.set(0, Math.max(0, this.vel.y), 0); return; }
      }
    }
    p.x = sx; p.z = sz;
    // still stuck (deep embed) — leave position; player can mine out or respawn (R)
  }

  /** AABB intersection test used before placing blocks */
  intersectsBlock(bx: number, by: number, bz: number): boolean {
    return (
      bx + 1 > this.pos.x - WIDTH_HALF && bx < this.pos.x + WIDTH_HALF &&
      by + 1 > this.pos.y && by < this.pos.y + HEIGHT &&
      bz + 1 > this.pos.z - WIDTH_HALF && bz < this.pos.z + WIDTH_HALF
    );
  }

  update(dt: number, input: InputState): void {
    const world = this.world;

    // environment probes
    this.inWater = this.blockAt(this.pos.x, this.pos.y + 0.4, this.pos.z) === Block.Water ||
      this.blockAt(this.pos.x, this.pos.y + 0.9, this.pos.z) === Block.Water;
    const headBlock = this.blockAt(this.pos.x, this.pos.y + EYE_HEIGHT, this.pos.z);
    this.headInWater = headBlock === Block.Water;

    // wish direction (camera-relative)
    let fx = 0, fz = 0;
    const f = (input.forward ? 1 : 0) - (input.back ? 1 : 0) + input.analogY;
    const s = (input.right ? 1 : 0) - (input.left ? 1 : 0) + input.analogX;
    const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
    // yaw: 0 looks toward -Z (three.js convention)
    fx = -sin * f + cos * s;
    fz = -cos * f - sin * s;
    const flen = Math.hypot(fx, fz);
    if (flen > 1) { fx /= flen; fz /= flen; }
    const moving = flen > 0.05;

    this.sprinting = input.sprint && moving && !input.sneak;

    let speed = input.sneak && !this.flying ? 1.9 : this.sprinting ? 5.8 : 4.4;
    if (this.flying) speed = this.sprinting ? 21 : 10.5;
    if (this.inWater && !this.flying) speed *= 0.55;

    // horizontal velocity: exponential approach to wish velocity
    const wx = fx * speed, wz = fz * speed;
    const rate = this.flying ? 8 : this.onGround ? 14 : this.inWater ? 6 : 3.2;
    const k = 1 - Math.exp(-rate * dt);
    this.vel.x += (wx - this.vel.x) * k;
    this.vel.z += (wz - this.vel.z) * k;

    // vertical
    if (this.flying) {
      this.fallDist = 0;
      const vy = (input.jump ? 1 : 0) - (input.sneak ? 1 : 0);
      this.vel.y += (vy * speed * 0.8 - this.vel.y) * (1 - Math.exp(-10 * dt));
    } else if (this.inWater) {
      this.fallDist = 0;
      this.vel.y -= 7 * dt;
      this.vel.y *= Math.exp(-2.2 * dt);
      if (input.jump) this.vel.y = Math.min(this.vel.y + 24 * dt, 4.4);
    } else {
      this.vel.y -= GRAVITY * dt;
      if (this.vel.y < -TERMINAL) this.vel.y = -TERMINAL;
      if (input.jump && this.onGround) {
        this.vel.y = JUMP_V;
        this.onGround = false;
      }
      if (this.vel.y < 0) this.fallDist += -this.vel.y * dt;
    }

    // slow natural regeneration when out of combat
    this.sinceHurt += dt;
    if (!this.dead && this.sinceHurt > 8 && this.health < this.maxHealth) {
      this.regenAcc += dt;
      if (this.regenAcc >= 3) {
        this.regenAcc = 0;
        this.health = Math.min(this.maxHealth, this.health + 1);
      }
    }

    // integrate + collide, axis by axis.
    // Each axis: remember the pre-move position (known collision-free), move,
    // and on collision snap flush against the face we hit. If the snap ever
    // fails, revert to the pre-move position — the player can never end a
    // step inside a block, so no wall-teleports and no falling through floors.
    const eps = 1e-4;
    this.onGround = false;

    // de-penetrate if we somehow started inside solids (chunk streamed in
    // around us, restored save, teleport)
    this.depenetrate();

    // Y
    const prevY = this.pos.y;
    this.pos.y += this.vel.y * dt;
    if (this.collides(this.pos.x, this.pos.y, this.pos.z)) {
      if (this.vel.y <= 0) {
        // landed: feet flush on top of the block below
        this.pos.y = Math.floor(this.pos.y + 1e-7) + 1 + eps;
        this.onGround = true;
        // fall damage (survived falls under ~3.5 blocks are safe)
        const dmg = Math.floor(this.fallDist - 3.2);
        if (dmg > 0 && !this.dead) this.hurt(dmg, 0, 0);
        this.fallDist = 0;
      } else {
        // jumped into a ceiling: head flush against its underside
        this.pos.y = Math.floor(this.pos.y + HEIGHT - 1e-7) - HEIGHT - eps;
      }
      if (this.collides(this.pos.x, this.pos.y, this.pos.z)) this.pos.y = prevY;
      this.vel.y = 0;
    }

    // X
    const prevX = this.pos.x;
    this.pos.x += this.vel.x * dt;
    if (this.collides(this.pos.x, this.pos.y, this.pos.z)) {
      if (this.vel.x > 0) this.pos.x = Math.floor(this.pos.x + WIDTH_HALF - 1e-7) - WIDTH_HALF - eps;
      else if (this.vel.x < 0) this.pos.x = Math.floor(this.pos.x - WIDTH_HALF + 1e-7) + 1 + WIDTH_HALF + eps;
      if (this.collides(this.pos.x, this.pos.y, this.pos.z)) this.pos.x = prevX;
      this.vel.x = 0;
    }

    // Z
    const prevZ = this.pos.z;
    this.pos.z += this.vel.z * dt;
    if (this.collides(this.pos.x, this.pos.y, this.pos.z)) {
      if (this.vel.z > 0) this.pos.z = Math.floor(this.pos.z + WIDTH_HALF - 1e-7) - WIDTH_HALF - eps;
      else if (this.vel.z < 0) this.pos.z = Math.floor(this.pos.z - WIDTH_HALF + 1e-7) + 1 + WIDTH_HALF + eps;
      if (this.collides(this.pos.z, this.pos.y, this.pos.z)) this.pos.z = prevZ;
      this.vel.z = 0;
    }

    this.horizSpeed = Math.hypot(this.vel.x, this.vel.z);
  }
}
