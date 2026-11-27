/* Chunk mesher: culled faces, per-vertex ambient occlusion, layered outputs. */
import * as THREE from 'three';
import { Block, isOpaque, BLOCKS } from './blocks';
import { CHUNK_X, CHUNK_Y, CHUNK_Z } from './worldgen';
import type { World } from './world';
import type { TextureAtlas } from './atlas';

interface FaceDef {
  dir: [number, number, number];
  corners: [number, number, number][];
  t1: [number, number, number];
  t2: [number, number, number];
  shade: number;
  tileIndex: 0 | 1 | 2; // top / side / bottom
}

const FACES: FaceDef[] = [
  { // +X east
    dir: [1, 0, 0],
    corners: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]],
    t1: [0, 0, -1], t2: [0, 1, 0],
    shade: 0.65, tileIndex: 1,
  },
  { // -X west
    dir: [-1, 0, 0],
    corners: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]],
    t1: [0, 0, 1], t2: [0, 1, 0],
    shade: 0.65, tileIndex: 1,
  },
  { // +Y top
    dir: [0, 1, 0],
    corners: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]],
    t1: [1, 0, 0], t2: [0, 0, -1],
    shade: 1.0, tileIndex: 0,
  },
  { // -Y bottom
    dir: [0, -1, 0],
    corners: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]],
    t1: [1, 0, 0], t2: [0, 0, 1],
    shade: 0.55, tileIndex: 2,
  },
  { // +Z south
    dir: [0, 0, 1],
    corners: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]],
    t1: [1, 0, 0], t2: [0, 1, 0],
    shade: 0.82, tileIndex: 1,
  },
  { // -Z north
    dir: [0, 0, -1],
    corners: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]],
    t1: [-1, 0, 0], t2: [0, 1, 0],
    shade: 0.82, tileIndex: 1,
  },
];

// per-corner (du, dv) in face plane for AO sampling (v0..v3)
const AO_CORNERS: [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
const AO_LEVELS = [0.45, 0.66, 0.83, 1.0];

const aoSolid = (id: number): boolean =>
  isOpaque(id) || id === Block.Leaves || id === Block.SpruceLeaves;

interface MeshBuilder {
  pos: number[];
  uv: number[];
  col: number[];
  idx: number[];
  v: number;
}
const newBuilder = (): MeshBuilder => ({ pos: [], uv: [], col: [], idx: [], v: 0 });

function buildGeometry(b: MeshBuilder): THREE.BufferGeometry | null {
  if (b.idx.length === 0) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3));
  g.setIndex(b.idx);
  g.computeBoundingSphere();
  return g;
}

export interface ChunkGeometries {
  opaque: THREE.BufferGeometry | null;
  foliage: THREE.BufferGeometry | null;
  water: THREE.BufferGeometry | null;
}

/**
 * Builds all render geometry for one chunk. Assumes the 3x3 chunk
 * neighborhood has generated data (world guarantees this before meshing).
 */
export function buildChunkGeometry(world: World, atlas: TextureAtlas, cx: number, cz: number): ChunkGeometries {
  const chunk = world.getChunk(cx, cz)!;
  const data = chunk.data;

  // 3x3 neighborhood data cache for fast border lookups
  const neigh: (Uint8Array | null)[] = [];
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      const c = world.getChunk(cx + dx, cz + dz);
      neigh.push(c && c.generated ? c.data : null);
    }
  }
  const get = (x: number, y: number, z: number): number => {
    if (y < 0 || y >= CHUNK_Y) return Block.Air;
    const ncx = (x >> 4) + 1, ncz = (z >> 4) + 1; // index into neigh (0..2)
    const arr = neigh[ncz * 3 + ncx];
    if (!arr) return Block.Air;
    return arr[(y * CHUNK_Z + (z & 15)) * CHUNK_X + (x & 15)];
  };

  const opaque = newBuilder();
  const foliage = newBuilder();
  const water = newBuilder();

  const pushFace = (
    b: MeshBuilder,
    x: number, y: number, z: number,
    f: FaceDef,
    rect: { u0: number; v0: number; u1: number; v1: number },
    bright: number[], // per corner
    yScale = 1, // for water surface height
  ) => {
    const base = b.v;
    for (let i = 0; i < 4; i++) {
      const c = f.corners[i];
      b.pos.push(x + c[0], y + c[1] * yScale, z + c[2]);
      const uc = i === 0 || i === 3 ? 0 : 1;
      const vc = i < 2 ? 0 : 1;
      b.uv.push(rect.u0 + (rect.u1 - rect.u0) * uc, rect.v0 + (rect.v1 - rect.v0) * vc);
      const br = bright[i];
      b.col.push(br, br, br);
    }
    // flipped diagonal for AO anisotropy fix
    if (bright[0] + bright[2] >= bright[1] + bright[3]) {
      b.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    } else {
      b.idx.push(base + 1, base + 2, base + 3, base + 1, base + 3, base);
    }
    b.v += 4;
  };

  const aoBright = (x: number, y: number, z: number, f: FaceDef): number[] => {
    const nx = x + f.dir[0], ny = y + f.dir[1], nz = z + f.dir[2];
    const out: number[] = [];
    for (let i = 0; i < 4; i++) {
      const [du, dv] = AO_CORNERS[i];
      const s1 = aoSolid(get(nx + du * f.t1[0], ny + du * f.t1[1], nz + du * f.t1[2])) ? 1 : 0;
      const s2 = aoSolid(get(nx + dv * f.t2[0], ny + dv * f.t2[1], nz + dv * f.t2[2])) ? 1 : 0;
      const co = aoSolid(get(
        nx + du * f.t1[0] + dv * f.t2[0],
        ny + du * f.t1[1] + dv * f.t2[1],
        nz + du * f.t1[2] + dv * f.t2[2],
      )) ? 1 : 0;
      const ao = s1 && s2 ? 0 : 3 - (s1 + s2 + co);
      out.push(f.shade * AO_LEVELS[ao]);
    }
    return out;
  };

  for (let y = 0; y < CHUNK_Y; y++) {
    for (let z = 0; z < CHUNK_Z; z++) {
      for (let x = 0; x < CHUNK_X; x++) {
        const id = data[(y * CHUNK_Z + z) * CHUNK_X + x];
        if (id === Block.Air) continue;
        const def = BLOCKS[id];

        if (def.cross) {
          const rect = atlas.uv(def.tiles[0]);
          const b = 0.92;
          // two crossed quads (double-sided material)
          for (const [ax, az, bx, bz] of [
            [0.15, 0.15, 0.85, 0.85], [0.85, 0.15, 0.15, 0.85],
          ] as const) {
            const base = foliage.v;
            foliage.pos.push(x + ax, y, z + az, x + bx, y, z + bz, x + bx, y + 1, z + bz, x + ax, y + 1, z + az);
            foliage.uv.push(rect.u0, rect.v0, rect.u1, rect.v0, rect.u1, rect.v1, rect.u0, rect.v1);
            for (let i = 0; i < 4; i++) foliage.col.push(b, b, b);
            foliage.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
            foliage.v += 4;
          }
          continue;
        }

        if (def.liquid) {
          const above = get(x, y + 1, z);
          const topY = above === Block.Water ? 1 : 0.875;
          for (const f of FACES) {
            const nb = get(x + f.dir[0], y + f.dir[1], z + f.dir[2]);
            if (f.dir[1] === 1) {
              if (nb === Block.Water) continue;
            } else if (nb === Block.Water || isOpaque(nb)) continue;
            if (f.dir[1] === -1 && y === 0) continue;
            const rect = atlas.uv('water');
            const bright = [f.shade, f.shade, f.shade, f.shade];
            pushFace(water, x, y, z, f, rect, bright, topY);
          }
          continue;
        }

        const builder = def.foliage ? foliage : opaque;
        for (const f of FACES) {
          if (f.dir[1] === -1 && y === 0) continue; // hide world's bottom
          const nb = get(x + f.dir[0], y + f.dir[1], z + f.dir[2]);
          if (isOpaque(nb)) continue;
          if (nb === id) continue; // cull glass-glass, leaf-leaf
          const tile = def.tiles[f.tileIndex];
          const rect = atlas.uv(tile);
          const bright = aoBright(x, y, z, f);
          pushFace(builder, x, y, z, f, rect, bright);
        }
      }
    }
  }

  return {
    opaque: buildGeometry(opaque),
    foliage: buildGeometry(foliage),
    water: buildGeometry(water),
  };
}
