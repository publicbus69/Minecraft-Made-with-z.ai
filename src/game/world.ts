/* World: chunk storage, streaming, block access, edits, persistence. */
import * as THREE from 'three';
import { Block, isSolid } from './blocks';
import { CHUNK_X, CHUNK_Y, CHUNK_Z, WorldGen } from './worldgen';
import { buildChunkGeometry } from './mesher';
import type { TextureAtlas } from './atlas';
import type { Stack } from './items';

export class Chunk {
  readonly cx: number;
  readonly cz: number;
  readonly data = new Uint8Array(CHUNK_X * CHUNK_Y * CHUNK_Z);
  generated = false;
  dirty = true;
  meshes: THREE.Mesh[] = [];
  triangleCount = 0;

  constructor(cx: number, cz: number) {
    this.cx = cx;
    this.cz = cz;
  }
}

export interface SavedPlayerState {
  x: number; y: number; z: number;
  yaw: number; pitch: number;
  flying: boolean;
}

const chebDist = (ax: number, az: number, bx: number, bz: number) =>
  Math.max(Math.abs(ax - bx), Math.abs(az - bz));

export class World {
  readonly gen: WorldGen;
  readonly group = new THREE.Group();
  readonly chunks = new Map<string, Chunk>();
  /** chunkKey -> (voxel index -> block id) */
  readonly edits = new Map<string, Map<number, number>>();
  renderRadius = 6;
  seed: number;

  private atlas: TextureAtlas;
  private matOpaque: THREE.MeshBasicMaterial;
  private matFoliage: THREE.MeshBasicMaterial;
  private matWater: THREE.MeshBasicMaterial;
  private lastPcx = Number.NaN;
  private lastPcz = Number.NaN;
  private genQueue: [number, number][] = [];
  private meshQueue: [number, number][] = [];
  private frameNo = 0;
  editsDirty = false;

  constructor(scene: THREE.Scene, atlas: TextureAtlas, seed: number) {
    this.atlas = atlas;
    this.seed = seed;
    this.gen = new WorldGen(seed);
    this.matOpaque = new THREE.MeshBasicMaterial({ map: atlas.texture, vertexColors: true });
    this.matFoliage = new THREE.MeshBasicMaterial({
      map: atlas.texture, vertexColors: true, alphaTest: 0.5, side: THREE.DoubleSide,
    });
    this.matWater = new THREE.MeshBasicMaterial({
      map: atlas.waterTexture, vertexColors: true, transparent: true, opacity: 0.72,
      side: THREE.DoubleSide, depthWrite: false,
    });
    scene.add(this.group);
  }

  key(cx: number, cz: number): string {
    return cx + ',' + cz;
  }

  getChunk(cx: number, cz: number): Chunk | undefined {
    return this.chunks.get(this.key(cx, cz));
  }

  hasDataAt(x: number, z: number): boolean {
    const c = this.getChunk(Math.floor(x) >> 4, Math.floor(z) >> 4);
    return !!c && c.generated;
  }

  ensureData(cx: number, cz: number): Chunk {
    const k = this.key(cx, cz);
    let c = this.chunks.get(k);
    if (!c) {
      c = new Chunk(cx, cz);
      this.chunks.set(k, c);
    }
    if (!c.generated) {
      this.gen.generate(c.data, cx, cz);
      const e = this.edits.get(k);
      if (e) for (const [i, id] of e) c.data[i] = id;
      c.generated = true;
      c.dirty = true;
    }
    return c;
  }

  getBlock(x: number, y: number, z: number): number {
    if (y < 0 || y >= CHUNK_Y) return Block.Air;
    const c = this.getChunk(Math.floor(x) >> 4, Math.floor(z) >> 4);
    if (!c || !c.generated) return Block.Air;
    return c.data[(y * CHUNK_Z + (Math.floor(z) & 15)) * CHUNK_X + (Math.floor(x) & 15)];
  }

  /**
   * Collision query used by the player physics. Unlike getBlock, space inside
   * chunks that are not loaded/generated yet is treated as SOLID, so the
   * player can never walk, sprint or fly past the streaming frontier and
   * noclip into the void. Below y=0 there is an invisible floor as a final
   * safety net.
   */
  solidAt(x: number, y: number, z: number): boolean {
    const bx = Math.floor(x), by = Math.floor(y), bz = Math.floor(z);
    if (by < 0) return true;
    if (by >= CHUNK_Y) return false;
    const c = this.getChunk(bx >> 4, bz >> 4);
    if (!c || !c.generated) return true;
    return isSolid(c.data[(by * CHUNK_Z + (bz & 15)) * CHUNK_X + (bx & 15)]);
  }

  /** returns affected chunk keys, or null if chunk missing */
  setBlock(x: number, y: number, z: number, id: number): string[] | null {
    if (y < 0 || y >= CHUNK_Y) return null;
    const cx = Math.floor(x) >> 4, cz = Math.floor(z) >> 4;
    const c = this.getChunk(cx, cz);
    if (!c || !c.generated) return null;
    const lx = Math.floor(x) & 15;
    const lz = Math.floor(z) & 15;
    const i = (y * CHUNK_Z + lz) * CHUNK_X + lx;
    if (c.data[i] === id) return [];
    c.data[i] = id;

    const k = this.key(cx, cz);
    let e = this.edits.get(k);
    if (!e) { e = new Map(); this.edits.set(k, e); }
    e.set(i, id);
    this.editsDirty = true;

    // remesh this chunk + border/diagonal neighbors synchronously
    const affected: string[] = [];
    const mark = (ax: number, az: number) => {
      const n = this.getChunk(ax, az);
      if (n && n.generated) {
        n.dirty = true;
        this.meshChunk(n);
        affected.push(this.key(ax, az));
      }
    };
    mark(cx, cz);
    if (lx === 0) mark(cx - 1, cz);
    if (lx === CHUNK_X - 1) mark(cx + 1, cz);
    if (lz === 0) mark(cx, cz - 1);
    if (lz === CHUNK_Z - 1) mark(cx, cz + 1);
    if (lx === 0 && lz === 0) mark(cx - 1, cz - 1);
    if (lx === 0 && lz === CHUNK_Z - 1) mark(cx - 1, cz + 1);
    if (lx === CHUNK_X - 1 && lz === 0) mark(cx + 1, cz - 1);
    if (lx === CHUNK_X - 1 && lz === CHUNK_Z - 1) mark(cx + 1, cz + 1);
    return affected;
  }

  neighborsGenerated(cx: number, cz: number): boolean {
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const c = this.getChunk(cx + dx, cz + dz);
        if (!c || !c.generated) return false;
      }
    }
    return true;
  }

  meshChunk(c: Chunk): void {
    // dispose old
    for (const m of c.meshes) {
      this.group.remove(m);
      m.geometry.dispose();
    }
    c.meshes.length = 0;
    c.triangleCount = 0;

    const geos = buildChunkGeometry(this, this.atlas, c.cx, c.cz);
    const add = (g: THREE.BufferGeometry | null, mat: THREE.Material, order = 0) => {
      if (!g) return;
      const mesh = new THREE.Mesh(g, mat);
      mesh.position.set(c.cx * CHUNK_X, 0, c.cz * CHUNK_Z);
      mesh.renderOrder = order;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      this.group.add(mesh);
      c.meshes.push(mesh);
      const idx = g.getIndex();
      c.triangleCount += idx ? idx.count / 3 : 0;
    };
    add(geos.opaque, this.matOpaque, 0);
    add(geos.foliage, this.matFoliage, 0);
    add(geos.water, this.matWater, 10);
    c.dirty = false;
  }

  /** per-frame streaming; px/pz are world coords of the player */
  update(px: number, pz: number): void {
    this.frameNo++;
    const pcx = Math.floor(px) >> 4;
    const pcz = Math.floor(pz) >> 4;

    if (pcx !== this.lastPcx || pcz !== this.lastPcz) {
      this.lastPcx = pcx;
      this.lastPcz = pcz;
      this.rebuildQueues(pcx, pcz);
      if (this.frameNo % 2 === 0) this.unloadFar(pcx, pcz);
    }

    const t0 = performance.now();
    while (this.genQueue.length && performance.now() - t0 < 6) {
      const [cx, cz] = this.genQueue.shift()!;
      this.ensureData(cx, cz);
    }
    while (this.meshQueue.length && performance.now() - t0 < 11) {
      const [cx, cz] = this.meshQueue.shift()!;
      const c = this.getChunk(cx, cz);
      if (!c || !c.generated || !c.dirty) continue;
      if (!this.neighborsGenerated(cx, cz)) continue;
      this.meshChunk(c);
    }
    // occasionally rescan for chunks that became meshable (neighbors arrived)
    if (this.frameNo % 30 === 0 && this.meshQueue.length === 0) {
      this.rebuildQueues(pcx, pcz);
    }
  }

  private rebuildQueues(pcx: number, pcz: number): void {
    const R = this.renderRadius;
    this.genQueue = [];
    this.meshQueue = [];
    for (let dz = -R - 1; dz <= R + 1; dz++) {
      for (let dx = -R - 1; dx <= R + 1; dx++) {
        const cx = pcx + dx, cz = pcz + dz;
        const c = this.getChunk(cx, cz);
        if (!c || !c.generated) this.genQueue.push([cx, cz]);
        else if (c.dirty && Math.max(Math.abs(dx), Math.abs(dz)) <= R) this.meshQueue.push([cx, cz]);
      }
    }
    // sort by distance to player
    const sortKey = (q: [number, number][]) =>
      q.sort((a, b) => (Math.abs(a[0] - pcx) + Math.abs(a[1] - pcz)) - (Math.abs(b[0] - pcx) + Math.abs(b[1] - pcz)));
    sortKey(this.genQueue);
    sortKey(this.meshQueue);
  }

  private unloadFar(pcx: number, pcz: number): void {
    const R = this.renderRadius + 3;
    for (const [k, c] of this.chunks) {
      if (chebDist(c.cx, c.cz, pcx, pcz) > R) {
        for (const m of c.meshes) {
          this.group.remove(m);
          m.geometry.dispose();
        }
        c.meshes.length = 0;
        this.chunks.delete(k);
      }
    }
  }

  /** number of chunks that still need a mesh (for debug HUD) */
  pendingMeshCount(): number {
    let n = 0;
    for (const c of this.chunks.values()) if (c.generated && c.dirty) n++;
    return n;
  }

  /** force queue rebuild on next update (e.g. after render-distance change) */
  forceQueueRebuild(): void {
    this.lastPcx = Number.NaN;
  }

  loadedCount(): number {
    let n = 0;
    for (const c of this.chunks.values()) if (c.generated) n++;
    return n;
  }

  setDaylight(v: number): void {
    this.matOpaque.color.setScalar(v);
    this.matFoliage.color.setScalar(v);
    // keep some blue in water at night
    this.matWater.color.setRGB(v, v, Math.min(1, v * 1.1));
  }

  animateWater(t: number): void {
    this.matWater.map!.offset.set(t * 0.008, t * 0.013);
  }

  /* ---------------- persistence ---------------- */

  save(
    player: SavedPlayerState,
    time: number,
    data: { hotbar: (Stack | null)[]; main: (Stack | null)[]; hp: number; selected: number },
  ): void {
    try {
      const edits: [string, [number, number][]][] = [];
      for (const [k, m] of this.edits) edits.push([k, Array.from(m)]);
      localStorage.setItem(
        'voxelcraft:' + this.seed,
        JSON.stringify({ edits, player, time, ...data, v: 2 })
      );
      this.editsDirty = false;
    } catch { /* storage full/unavailable — ignore */ }
  }

  load(): {
    player: SavedPlayerState;
    time: number;
    hotbar: (Stack | null)[];
    main: (Stack | null)[];
    hp: number;
    selected: number;
  } | null {
    try {
      const raw = localStorage.getItem('voxelcraft:' + this.seed);
      if (!raw) return null;
      const d = JSON.parse(raw) as {
        edits: [string, [number, number][]][];
        player: SavedPlayerState;
        time: number;
        hotbar?: unknown;
        main?: unknown;
        hp?: number;
        selected?: number;
        v?: number;
      };
      for (const [k, arr] of d.edits) this.edits.set(k, new Map(arr));
      // v2: stacked inventory; v1 legacy: hotbar was Block[] — convert to 64-stacks
      let hotbar: (Stack | null)[] = new Array(9).fill(null);
      let main: (Stack | null)[] = new Array(27).fill(null);
      if (Array.isArray(d.hotbar) && d.v === 2) {
        hotbar = d.hotbar as (Stack | null)[];
        main = (d.main as (Stack | null)[]) ?? main;
      } else if (Array.isArray(d.hotbar)) {
        hotbar = (d.hotbar as number[]).slice(0, 9).map((b) => (b ? { id: 'block:' + b, n: 64 } : null));
      }
      return {
        player: d.player,
        time: d.time,
        hotbar, main,
        hp: typeof d.hp === 'number' ? d.hp : 20,
        selected: Math.min(8, Math.max(0, d.selected ?? 0)),
      };
    } catch {
      return null;
    }
  }

  static hasSave(seed: number): boolean {
    try {
      return !!localStorage.getItem('voxelcraft:' + seed);
    } catch {
      return false;
    }
  }

  dispose(): void {
    for (const c of this.chunks.values()) {
      for (const m of c.meshes) {
        this.group.remove(m);
        m.geometry.dispose();
      }
    }
    this.chunks.clear();
    this.matOpaque.dispose();
    this.matFoliage.dispose();
    this.matWater.dispose();
  }
}
