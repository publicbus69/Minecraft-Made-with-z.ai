/* Shared AABB voxel physics for mobs and item drops. */
import type { World } from './world';

export interface Body {
  x: number; y: number; z: number; // feet-center position
  vx: number; vy: number; vz: number;
  w: number; h: number;            // half-width, height
  onGround: boolean;
}

const EPS = 1e-4;

function collides(world: World, b: Body, px: number, py: number, pz: number): boolean {
  const x0 = Math.floor(px - b.w + 1e-7);
  const x1 = Math.floor(px + b.w - 1e-7);
  const y0 = Math.floor(py + 1e-7);
  const y1 = Math.floor(py + b.h - 1e-7);
  const z0 = Math.floor(pz - b.w + 1e-7);
  const z1 = Math.floor(pz + b.w - 1e-7);
  for (let y = y0; y <= y1; y++)
    for (let z = z0; z <= z1; z++)
      for (let x = x0; x <= x1; x++)
        if (world.solidAt(x, y, z)) return true;
  return false;
}

/**
 * Integrate a body one fixed step with axis-by-axis collision resolution:
 * snap flush against the hit face, or revert to the pre-move position —
 * a step can never end inside solid blocks.
 */
export function stepBody(world: World, b: Body, dt: number, gravity = 28, terminal = 55): void {
  b.vy -= gravity * dt;
  if (b.vy < -terminal) b.vy = -terminal;
  b.onGround = false;

  // Y
  const py = b.y;
  b.y += b.vy * dt;
  if (collides(world, b, b.x, b.y, b.z)) {
    if (b.vy <= 0) {
      b.y = Math.floor(b.y + 1e-7) + 1 + EPS;
      b.onGround = true;
    } else {
      b.y = Math.floor(b.y + b.h - 1e-7) - b.h - EPS;
    }
    if (collides(world, b, b.x, b.y, b.z)) b.y = py;
    b.vy = 0;
  }

  // X
  const px = b.x;
  b.x += b.vx * dt;
  if (collides(world, b, b.x, b.y, b.z)) {
    if (b.vx > 0) b.x = Math.floor(b.x + b.w - 1e-7) - b.w - EPS;
    else if (b.vx < 0) b.x = Math.floor(b.x - b.w + 1e-7) + 1 + b.w + EPS;
    if (collides(world, b, b.x, b.y, b.z)) b.x = px;
    b.vx = 0;
  }

  // Z
  const pz = b.z;
  b.z += b.vz * dt;
  if (collides(world, b, b.x, b.y, b.z)) {
    if (b.vz > 0) b.z = Math.floor(b.z + b.w - 1e-7) - b.w - EPS;
    else if (b.vz < 0) b.z = Math.floor(b.z - b.w + 1e-7) + 1 + b.w + EPS;
    if (collides(world, b, b.x, b.y, b.z)) b.z = pz;
    b.vz = 0;
  }
}

/** is a mob/drop stuck inside solids (e.g. terrain streamed in around it)? */
export function bodyStuck(world: World, b: Body): boolean {
  return collides(world, b, b.x, b.y + 0.05, b.z);
}
