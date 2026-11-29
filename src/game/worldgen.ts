/* Terrain generation: biomes, heightmap, caves, ores, trees, decorations. */
import { Simplex, hash2, mulberry32 } from './noise';
import { Block } from './blocks';

export const CHUNK_X = 16;
export const CHUNK_Y = 96;
export const CHUNK_Z = 16;
export const SEA_LEVEL = 30;

export type Biome = 'plains' | 'forest' | 'desert' | 'snow' | 'mountain' | 'ocean';

export class WorldGen {
  readonly seed: number;
  private heightN: Simplex;
  private hillN: Simplex;
  private mountN: Simplex;
  private tempN: Simplex;
  private moistN: Simplex;
  private caveN1: Simplex;
  private caveN2: Simplex;
  private oreN: Simplex;

  constructor(seed: number) {
    this.seed = seed | 0;
    this.heightN = new Simplex(seed ^ 0x1111);
    this.hillN = new Simplex(seed ^ 0x2222);
    this.mountN = new Simplex(seed ^ 0x3333);
    this.tempN = new Simplex(seed ^ 0x4444);
    this.moistN = new Simplex(seed ^ 0x5555);
    this.caveN1 = new Simplex(seed ^ 0x6666);
    this.caveN2 = new Simplex(seed ^ 0x7777);
    this.oreN = new Simplex(seed ^ 0x8888);
  }

  /** terrain surface height (last solid ground) for column (x,z) */
  heightAt(x: number, z: number): number {
    const base = this.heightN.fbm2(x / 340, z / 340, 4) * 24;
    const hills = this.hillN.fbm2(x / 70, z / 70, 3) * 7;
    // ridged mountains gated by a mask
    const mask = Math.max(0, this.mountN.fbm2(x / 260, z / 260, 2) - 0.18) * 1.6;
    const ridge = 1 - Math.abs(this.mountN.noise2(x / 90, z / 90));
    const mountains = mask * ridge * ridge * 34;
    let h = 34 + base + hills + mountains;
    // flatten shallow ocean floors a bit
    if (h < SEA_LEVEL - 2) h = SEA_LEVEL - 2 + (h - (SEA_LEVEL - 2)) * 0.6;
    return Math.max(4, Math.min(CHUNK_Y - 10, Math.round(h)));
  }

  biomeAt(x: number, z: number, h: number): Biome {
    if (h < SEA_LEVEL - 1) return 'ocean';
    const temp = this.tempN.fbm2(x / 420, z / 420, 2);
    const moist = this.moistN.fbm2(x / 300, z / 300, 2);
    if (h > 62) return 'mountain';
    if (h > 56 && temp < 0.2) return 'snow';
    if (temp > 0.32 && moist < 0.02) return 'desert';
    if (moist > 0.08) return 'forest';
    return 'plains';
  }

  private isCave(x: number, y: number, z: number): boolean {
    if (y < 6 || y > 52) return false;
    const n1 = this.caveN1.noise3(x / 42, y / 26, z / 42);
    const n2 = this.caveN2.noise3(x / 42 + 100, y / 26 + 100, z / 42 + 100);
    const r = 0.085;
    if (n1 * n1 + n2 * n2 < r * r) return true;
    // larger caverns deep down
    if (y < 30) {
      const c = this.caveN1.fbm3(x / 30, y / 20, z / 30, 2);
      if (c > 0.52) return true;
    }
    return false;
  }

  private isOre(x: number, y: number, z: number, surface: number): Block | null {
    const n = this.oreN.noise3(x / 7, y / 7, z / 7);
    if (y < surface - 6 && n > 0.72) return Block.CoalOre;
    if (y < 38 && this.oreN.noise3(x / 9 + 40, y / 9 + 40, z / 9 + 40) > 0.78) return Block.IronOre;
    return null;
  }

  /** Fill a chunk's data array. */
  generate(data: Uint8Array, cx: number, cz: number): void {
    const ox = cx * CHUNK_X;
    const oz = cz * CHUNK_Z;
    const idx = (x: number, y: number, z: number) => (y * CHUNK_Z + z) * CHUNK_X + x;

    // per-column heights for this chunk (with margin for trees)
    const heights: number[] = [];
    for (let z = 0; z < CHUNK_Z; z++) {
      for (let x = 0; x < CHUNK_X; x++) {
        heights.push(this.heightAt(ox + x, oz + z));
      }
    }

    for (let z = 0; z < CHUNK_Z; z++) {
      for (let x = 0; x < CHUNK_X; x++) {
        const wx = ox + x;
        const wz = oz + z;
        const h = heights[z * CHUNK_X + x];
        const biome = this.biomeAt(wx, wz, h);

        for (let y = 0; y <= Math.max(h, SEA_LEVEL); y++) {
          let block: Block = Block.Air;
          if (y === 0) {
            block = Block.Bedrock;
          } else if (y <= h) {
            const depth = h - y;
            if (biome === 'desert') {
              block = depth === 0 ? Block.Sand : depth < 4 ? Block.Sand : depth < 7 ? Block.Sandstone : Block.Stone;
            } else if (biome === 'ocean') {
              block = depth === 0 ? Block.Sand : depth < 3 ? Block.Sand : Block.Stone;
            } else if (biome === 'snow') {
              block = depth === 0 ? Block.SnowGrass : depth < 4 ? Block.Dirt : Block.Stone;
            } else if (biome === 'mountain') {
              block = depth === 0 ? (h > 68 ? Block.Snow : Block.Stone) : Block.Stone;
            } else {
              block = depth === 0 ? Block.Grass : depth < 4 ? Block.Dirt : Block.Stone;
            }
            if (block === Block.Stone && depth > 3) {
              const ore = this.isOre(wx, y, wz, h);
              if (ore) block = ore;
            }
            // caves (keep a sealed shell under oceans)
            if (depth > 4 && this.isCave(wx, y, wz)) {
              block = Block.Air;
            }
          } else if (y <= SEA_LEVEL) {
            block = Block.Water;
          }
          if (block !== Block.Air) data[idx(x, y, z)] = block;
        }

        // gravel patches on ocean floor / underwater dirt
        if (h < SEA_LEVEL - 3 && data[idx(x, h, z)] === Block.Sand && hash2(wx * 7, wz * 13, this.seed) < 0.25) {
          data[idx(x, h, z)] = Block.Gravel;
        }
      }
    }

    this.decorate(data, cx, cz);
  }

  /** trees, cacti, flowers — deterministic, scanned with margin so trees cross chunk borders seamlessly */
  private decorate(data: Uint8Array, cx: number, cz: number): void {
    const ox = cx * CHUNK_X;
    const oz = cz * CHUNK_Z;
    const idx = (x: number, y: number, z: number) => (y * CHUNK_Z + z) * CHUNK_X + x;

    for (let dz = -3; dz < CHUNK_Z + 3; dz++) {
      for (let dx = -3; dx < CHUNK_X + 3; dx++) {
        const wx = ox + dx;
        const wz = oz + dz;
        const r = hash2(wx, wz, this.seed ^ 0xABCD);
        const h = this.heightAt(wx, wz);
        if (h < SEA_LEVEL + 1) continue; // nothing grows at/below waterline
        const biome = this.biomeAt(wx, wz, h);

        const put = (x: number, y: number, z: number, b: Block, overwrite = false) => {
          if (x < 0 || x >= CHUNK_X || z < 0 || z >= CHUNK_Z || y < 0 || y >= CHUNK_Y) return;
          const cur = data[idx(x, y, z)];
          if (!overwrite && cur !== Block.Air && cur !== Block.Leaves && cur !== Block.SpruceLeaves) return;
          data[idx(x, y, z)] = b;
        };

        if (biome === 'desert') {
          // cactus
          if (r < 0.006) {
            const ch = 2 + Math.floor(hash2(wx, wz, this.seed ^ 0x11) * 2.99);
            for (let i = 1; i <= ch; i++) put(dx, h + i, dz, Block.Cactus, true);
          }
          continue;
        }

        if (biome === 'forest' && r < 0.028) {
          this.buildTree(put, dx, h, dz, wx, wz, 'oak');
          continue;
        }
        if (biome === 'plains' && r < 0.005) {
          this.buildTree(put, dx, h, dz, wx, wz, 'oak');
          continue;
        }
        if ((biome === 'snow' || biome === 'mountain') && h < 66 && r < 0.02) {
          this.buildTree(put, dx, h, dz, wx, wz, 'spruce');
          continue;
        }
        if (biome === 'forest' && r > 0.995) {
          this.buildTree(put, dx, h, dz, wx, wz, 'birch');
          continue;
        }

        // flowers & tall grass on grassy surface
        if (dx >= 0 && dx < CHUNK_X && dz >= 0 && dz < CHUNK_Z) {
          const surf = data[idx(dx, h, dz)];
          if (surf !== Block.Grass || h + 1 >= CHUNK_Y) continue;
          const fr = hash2(wx * 3 + 7, wz * 5 + 3, this.seed ^ 0xF10);
          if (biome === 'plains' || biome === 'forest') {
            if (fr < 0.018) data[idx(dx, h + 1, dz)] = Block.FlowerRed;
            else if (fr < 0.036) data[idx(dx, h + 1, dz)] = Block.FlowerYellow;
            else if (fr < 0.16) data[idx(dx, h + 1, dz)] = Block.TallGrass;
          }
        }
      }
    }
  }

  private buildTree(
    put: (x: number, y: number, z: number, b: Block, overwrite?: boolean) => void,
    x: number, h: number, z: number, wx: number, wz: number, kind: 'oak' | 'spruce' | 'birch'
  ) {
    const rnd = mulberry32(hash2(wx * 31, wz * 17, this.seed ^ 0x7EE) * 0xffffffff);
    if (kind === 'spruce') {
      const trunk = 6 + Math.floor(rnd() * 3);
      for (let i = 1; i <= trunk; i++) put(x, h + i, z, Block.SpruceLog, true);
      // conical canopy
      let radius = 2.6;
      for (let ly = trunk + 1; ly >= 2; ly--) {
        const r = Math.max(0, Math.round(radius));
        for (let lx = -r; lx <= r; lx++) {
          for (let lz = -r; lz <= r; lz++) {
            if (Math.abs(lx) + Math.abs(lz) > r + 0.6) continue;
            if (lx === 0 && lz === 0 && ly <= trunk) continue;
            put(x + lx, h + ly, z + lz, Block.SpruceLeaves);
          }
        }
        radius -= 0.45;
        if (ly % 2 === 0) radius -= 0.4;
      }
      put(x, h + trunk + 1, z, Block.SpruceLeaves);
    } else {
      const log = kind === 'birch' ? Block.BirchLog : Block.Log;
      const leaf = Block.Leaves;
      const trunk = 4 + Math.floor(rnd() * 3);
      for (let i = 1; i <= trunk; i++) put(x, h + i, z, log, true);
      // canopy: blob around top
      const cy = h + trunk;
      for (let ly = -2; ly <= 2; ly++) {
        const rr = ly === 0 || ly === 1 ? 2.4 : ly === -2 || ly === 2 ? 1.4 : 2.2;
        for (let lx = -3; lx <= 3; lx++) {
          for (let lz = -3; lz <= 3; lz++) {
            const d = Math.hypot(lx, lz * (ly >= 1 ? 0.85 : 1));
            if (d > rr + rnd() * 0.5) continue;
            if (lx === 0 && lz === 0 && ly <= 0 && ly >= -trunk) continue;
            put(x + lx, cy + ly, z + lz, leaf);
          }
        }
      }
      put(x, cy + 2, z, leaf);
    }
  }

  /** find a safe spawn near origin (spiral out until dry land) */
  findSpawn(): { x: number; y: number; z: number } {
    for (let r = 0; r < 40; r++) {
      for (let a = 0; a < Math.max(1, r * 6); a++) {
        const ang = (a / Math.max(1, r * 6)) * Math.PI * 2;
        const x = Math.round(Math.cos(ang) * r * 8);
        const z = Math.round(Math.sin(ang) * r * 8);
        const h = this.heightAt(x, z);
        if (h > SEA_LEVEL + 1 && h < 60) {
          const b = this.biomeAt(x, z, h);
          if (b !== 'ocean') return { x: x + 0.5, y: h + 2.6, z: z + 0.5 };
        }
      }
    }
    return { x: 0.5, y: this.heightAt(0, 0) + 3, z: 0.5 };
  }
}
