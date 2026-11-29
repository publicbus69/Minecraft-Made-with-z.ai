/* Procedurally painted 16x16 pixel-art texture atlas — zero external assets. */
import * as THREE from 'three';
import { hashString, mulberry32 } from './noise';

export interface UVRect { u0: number; v0: number; u1: number; v1: number }

const TILE = 16;
const CELL = 32; // 16px tile + 8px padding each side (mipmap bleed guard)
const COLS = 8;
const ROWS = 8;

type PaintFn = (p: Painter) => void;

class Painter {
  data: Uint8ClampedArray;
  private rng: () => number;
  /** arrow-bound so it can be passed as a bare callback */
  next: () => number;
  constructor(seed: number) {
    this.data = new Uint8ClampedArray(TILE * TILE * 4);
    this.rng = mulberry32(seed);
    this.next = () => this.rng();
  }
  set(x: number, y: number, hex: string, alpha = 255) {
    if (x < 0 || y < 0 || x >= TILE || y >= TILE) return;
    const i = (y * TILE + x) * 4;
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    this.data[i] = r; this.data[i + 1] = g; this.data[i + 2] = b; this.data[i + 3] = alpha;
  }
  /** weighted random palette pick per pixel */
  noiseFill(palette: string[], weights?: number[]) {
    for (let y = 0; y < TILE; y++) {
      for (let x = 0; x < TILE; x++) {
        this.set(x, y, pickWeighted(this.rng, palette, weights));
      }
    }
  }
  blob(cx: number, cy: number, r: number, hex: string, jitter = 0.35) {
    for (let y = Math.floor(cy - r); y <= cy + r; y++) {
      for (let x = Math.floor(cx - r); x <= cx + r; x++) {
        const d = Math.hypot(x - cx, y - cy);
        if (d <= r * (1 - jitter) + this.rng() * r * jitter) this.set(x, y, hex);
      }
    }
  }
  rect(x0: number, y0: number, w: number, h: number, hex: string, alpha = 255) {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) this.set(x, y, hex, alpha);
  }
  line(x0: number, y0: number, x1: number, y1: number, hex: string, alpha = 255) {
    const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
    for (let i = 0; i <= n; i++) {
      const t = n === 0 ? 0 : i / n;
      this.set(Math.round(x0 + (x1 - x0) * t), Math.round(y0 + (y1 - y0) * t), hex, alpha);
    }
  }
  clear() { this.data.fill(0); }
}

function pickWeighted(rng: () => number, palette: string[], weights?: number[]): string {
  if (!weights) return palette[Math.floor(rng() * palette.length)];
  let sum = 0;
  for (const w of weights) sum += w;
  let t = rng() * sum;
  for (let i = 0; i < palette.length; i++) {
    t -= weights[i];
    if (t <= 0) return palette[i];
  }
  return palette[palette.length - 1];
}

/* ------------------------------------------------------------------ */
/* tile painters                                                       */
/* ------------------------------------------------------------------ */

const painters: Record<string, PaintFn> = {
  grass_top: (p) => {
    p.noiseFill(['#5d9c3f', '#63a744', '#578f3a', '#6cb04a', '#4f8534'], [3, 3, 2, 2, 1]);
  },
  dirt: (p) => {
    p.noiseFill(['#8a5f3c', '#7d5535', '#96684a', '#71492c'], [4, 3, 2, 1]);
  },
  grass_side: (p) => {
    painters.dirt(p);
    for (let x = 0; x < TILE; x++) {
      const depth = 2 + Math.floor(p.next() * 2.6);
      for (let y = 0; y < depth; y++) {
        p.set(x, y, pickWeighted(p.next, ['#5d9c3f', '#63a744', '#4f8534']));
      }
    }
  },
  stone: (p) => {
    p.noiseFill(['#8a8a8a', '#808080', '#909090', '#767676'], [4, 3, 2, 2]);
    for (let i = 0; i < 4; i++) {
      const x = Math.floor(p.next() * 13), y = Math.floor(p.next() * 16);
      p.set(x, y, '#6e6e6e'); p.set(x + 1, y, '#6e6e6e'); p.set(x + 2, y, '#7a7a7a');
    }
  },
  sand: (p) => {
    p.noiseFill(['#dcd3a0', '#d4c98f', '#e2daac', '#cfc487'], [4, 3, 2, 1]);
  },
  log_side: (p) => {
    for (let x = 0; x < TILE; x++) {
      const tone = pickWeighted(p.next, ['#6b5232', '#5d4527', '#755c3a']);
      for (let y = 0; y < TILE; y++) {
        p.set(x, y, p.next() < 0.12 ? '#4a3620' : tone);
      }
    }
    p.set(4, 5, '#3c2c18'); p.set(11, 12, '#3c2c18'); p.set(7, 3, '#3c2c18');
  },
  log_top: (p) => {
    for (let y = 0; y < TILE; y++) {
      for (let x = 0; x < TILE; x++) {
        const d = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5));
        if (d > 6.5) p.set(x, y, '#5d4527');
        else p.set(x, y, Math.floor(d) % 2 === 0 ? '#a3824f' : '#8a6b3e');
      }
    }
  },
  leaves: (p) => {
    for (let y = 0; y < TILE; y++) {
      for (let x = 0; x < TILE; x++) {
        if (p.next() < 0.12) continue; // hole
        p.set(x, y, pickWeighted(p.next, ['#3e6c22', '#467a28', '#356018', '#4f8630']));
      }
    }
  },
  planks: (p) => {
    for (let y = 0; y < TILE; y++) {
      const board = Math.floor(y / 4);
      const boardTone = ['#a3824f', '#9a7a48', '#a8875a', '#967544'][board & 3];
      for (let x = 0; x < TILE; x++) {
        if (y % 4 === 3) p.set(x, y, '#6b5232');
        else p.set(x, y, p.next() < 0.15 ? '#8a6b3e' : boardTone);
      }
    }
    p.set(5, 0, '#6b5232'); p.set(5, 1, '#6b5232'); p.set(5, 2, '#6b5232');
    p.set(11, 4, '#6b5232'); p.set(11, 5, '#6b5232'); p.set(11, 6, '#6b5232');
    p.set(3, 8, '#6b5232'); p.set(3, 9, '#6b5232'); p.set(3, 10, '#6b5232');
    p.set(9, 12, '#6b5232'); p.set(9, 13, '#6b5232'); p.set(9, 14, '#6b5232');
  },
  cobble: (p) => {
    const seeds: { x: number; y: number; c: string }[] = [];
    for (let i = 0; i < 7; i++) {
      seeds.push({
        x: p.next() * 16, y: p.next() * 16,
        c: pickWeighted(p.next, ['#8a8a8a', '#7a7a7a', '#969696', '#6e6e6e']),
      });
    }
    for (let y = 0; y < TILE; y++) {
      for (let x = 0; x < TILE; x++) {
        let best = 1e9, second = 1e9, bc = '#888';
        for (const s of seeds) {
          const d = Math.hypot(x - s.x, y - s.y);
          if (d < best) { second = best; best = d; bc = s.c; }
          else if (d < second) second = d;
        }
        p.set(x, y, second - best < 1.1 ? '#4f4f4f' : bc);
      }
    }
  },
  brick: (p) => {
    for (let y = 0; y < TILE; y++) {
      for (let x = 0; x < TILE; x++) {
        const row = Math.floor(y / 4);
        const mortar = y % 4 === 0 || (x + (row % 2) * 4) % 8 === 0;
        if (mortar) p.set(x, y, '#9a8f88');
        else p.set(x, y, pickWeighted(p.next, ['#9c5545', '#a35c4c', '#8f4a3c']));
      }
    }
  },
  snow: (p) => {
    p.noiseFill(['#f4f8f8', '#eef4f4', '#e8f0f0'], [4, 3, 2]);
  },
  snow_side: (p) => {
    painters.dirt(p);
    for (let x = 0; x < TILE; x++) {
      const depth = 3 + Math.floor(p.next() * 2.4);
      for (let y = 0; y < depth; y++) p.set(x, y, pickWeighted(p.next, ['#f4f8f8', '#eef4f4']));
    }
  },
  bedrock: (p) => {
    p.noiseFill(['#565656', '#3a3a3a', '#2c2c2c', '#484848'], [2, 3, 3, 2]);
    for (let i = 0; i < 6; i++) p.blob(p.next() * 16, p.next() * 16, 1.6, '#222222', 0.5);
  },
  coal_ore: (p) => {
    painters.stone(p);
    for (let i = 0; i < 4; i++) p.blob(2 + p.next() * 12, 2 + p.next() * 12, 1.7, '#2a2a2a');
    for (let i = 0; i < 4; i++) p.blob(2 + p.next() * 12, 2 + p.next() * 12, 0.9, '#1a1a1a');
  },
  iron_ore: (p) => {
    painters.stone(p);
    for (let i = 0; i < 4; i++) p.blob(2 + p.next() * 12, 2 + p.next() * 12, 1.6, '#d8b092');
    for (let i = 0; i < 3; i++) p.blob(2 + p.next() * 12, 2 + p.next() * 12, 0.8, '#c89870');
  },
  glass: (p) => {
    for (let i = 0; i < TILE; i++) {
      p.set(i, 0, '#e8f4f8', 210); p.set(i, 15, '#e8f4f8', 210);
      p.set(0, i, '#e8f4f8', 210); p.set(15, i, '#e8f4f8', 210);
    }
    p.line(3, 12, 12, 3, '#ffffff', 150);
    p.line(4, 13, 13, 4, '#ffffff', 90);
  },
  glowstone: (p) => {
    p.noiseFill(['#f8d878', '#e8b858', '#d09848', '#fce8a0'], [3, 3, 2, 2]);
    for (let i = 0; i < 5; i++) p.blob(p.next() * 16, p.next() * 16, 1.2, '#fff4c8');
  },
  flower_red: (p) => {
    p.line(8, 15, 8, 8, '#3a6b24');
    p.set(7, 11, '#3a6b24'); p.set(9, 13, '#3a6b24');
    p.blob(8, 6, 2.4, '#d03838');
    p.set(8, 5, '#f06060'); p.set(7, 6, '#b02828'); p.set(8, 6, '#801818');
  },
  flower_yellow: (p) => {
    p.line(8, 15, 8, 9, '#3a6b24');
    p.set(7, 12, '#3a6b24'); p.set(9, 14, '#3a6b24');
    p.blob(8, 6, 2.2, '#e8c832');
    p.set(8, 6, '#f8e888'); p.set(7, 6, '#c8a020'); p.set(9, 7, '#c8a020');
  },
  tallgrass: (p) => {
    for (let b = 0; b < 7; b++) {
      const x0 = 1 + Math.floor(p.next() * 14);
      const h = 5 + Math.floor(p.next() * 8);
      const lean = p.next() < 0.5 ? -1 : 1;
      const c = pickWeighted(p.next, ['#5d9c3f', '#4f8534', '#6cb04a']);
      for (let i = 0; i < h; i++) {
        const y = 15 - i;
        const x = x0 + (i > h * 0.6 ? lean : 0);
        p.set(x, y, c);
      }
    }
  },
  cactus_side: (p) => {
    for (let y = 0; y < TILE; y++) {
      for (let x = 0; x < TILE; x++) {
        let c = pickWeighted(p.next, ['#2f6b22', '#377a28', '#28601d']);
        if (x === 0 || x === 15) c = '#488c34';
        if (x === 4 || x === 11) c = '#1e4d14';
        p.set(x, y, c);
      }
    }
    for (let i = 0; i < 8; i++) p.set(4, Math.floor(p.next() * 16), '#cfe0a0');
    for (let i = 0; i < 8; i++) p.set(11, Math.floor(p.next() * 16), '#cfe0a0');
  },
  cactus_top: (p) => {
    p.noiseFill(['#377a28', '#2f6b22', '#40882f']);
    for (let i = 0; i < TILE; i++) {
      p.set(i, 0, '#488c34'); p.set(i, 15, '#488c34');
      p.set(0, i, '#488c34'); p.set(15, i, '#488c34');
    }
    p.rect(6, 6, 4, 4, '#1e4d14');
  },
  gravel: (p) => {
    for (let y = 0; y < TILE; y += 2) {
      for (let x = 0; x < TILE; x += 2) {
        const c = pickWeighted(p.next, ['#8a8078', '#7a7068', '#968c84', '#6e645c', '#a09488']);
        p.set(x, y, c); p.set(x + 1, y, c);
        p.set(x, y + 1, c); p.set(x + 1, y + 1, p.next() < 0.3 ? '#5e564e' : c);
      }
    }
  },
  sandstone: (p) => {
    p.noiseFill(['#d6c78f', '#cdbc82', '#ddd098']);
    for (let y = 3; y < TILE; y += 4) {
      for (let x = 0; x < TILE; x++) if (p.next() < 0.75) p.set(x, y, '#b8a870');
    }
  },
  sandstone_top: (p) => {
    p.noiseFill(['#d6c78f', '#cdbc82', '#ddd098']);
    for (let i = 0; i < TILE; i++) {
      p.set(i, 0, '#c0b078'); p.set(i, 15, '#c0b078');
      p.set(0, i, '#c0b078'); p.set(15, i, '#c0b078');
    }
  },
  spruce_log: (p) => {
    for (let x = 0; x < TILE; x++) {
      const tone = pickWeighted(p.next, ['#3a2c1c', '#322616', '#42341f']);
      for (let y = 0; y < TILE; y++) p.set(x, y, p.next() < 0.1 ? '#241a0e' : tone);
    }
  },
  spruce_log_top: (p) => {
    for (let y = 0; y < TILE; y++) {
      for (let x = 0; x < TILE; x++) {
        const d = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5));
        if (d > 6.5) p.set(x, y, '#3a2c1c');
        else p.set(x, y, Math.floor(d) % 2 === 0 ? '#7a5c38' : '#654c2c');
      }
    }
  },
  birch_log: (p) => {
    p.noiseFill(['#e0d8c8', '#d8d0be', '#e8e0d0']);
    for (let i = 0; i < 6; i++) {
      const y = Math.floor(p.next() * 16);
      const x = Math.floor(p.next() * 12);
      const len = 2 + Math.floor(p.next() * 3);
      p.rect(x, y, len, 1, '#2c2c2c');
    }
  },
  birch_log_top: (p) => {
    for (let y = 0; y < TILE; y++) {
      for (let x = 0; x < TILE; x++) {
        const d = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5));
        if (d > 6.5) p.set(x, y, '#d8d0be');
        else p.set(x, y, Math.floor(d) % 2 === 0 ? '#c8b898' : '#b8a888');
      }
    }
  },
  spruce_leaves: (p) => {
    for (let y = 0; y < TILE; y++) {
      for (let x = 0; x < TILE; x++) {
        if (p.next() < 0.1) continue;
        p.set(x, y, pickWeighted(p.next, ['#2e5232', '#274429', '#356038', '#1e3a22']));
      }
    }
  },
  wool: (p) => {
    p.noiseFill(['#e8e8e8', '#e2e2e2', '#dedede', '#f0f0f0'], [4, 3, 3, 2]);
    // woven strands
    for (let y = 0; y < TILE; y += 3) {
      for (let x = 0; x < TILE; x++) if (p.next() < 0.5) p.set(x, y, '#d8d8d8');
    }
    for (let x = 0; x < TILE; x += 3) {
      for (let y = 0; y < TILE; y++) if (p.next() < 0.5) p.set(x, y, '#d8d8d8');
    }
  },
  crafting_top: (p) => {
    painters.planks(p);
    // dark grid lines for the 3x3 craft pattern
    for (let i = 2; i < TILE; i += 4) {
      p.rect(i, 1, 1, 14, '#5a4428');
      p.rect(1, i, 14, 1, '#5a4428');
    }
    p.rect(0, 0, TILE, 1, '#6b5232'); p.rect(0, 15, TILE, 1, '#6b5232');
    p.rect(0, 0, 1, TILE, '#6b5232'); p.rect(15, 0, 1, TILE, '#6b5232');
  },
  crafting_side: (p) => {
    painters.planks(p);
    // tool motifs
    p.rect(2, 3, 4, 5, '#8a8a8a'); p.rect(3, 2, 2, 2, '#6e6e6e'); // hammer head
    p.rect(3, 8, 1, 5, '#6b5232');                                 // handle
    p.rect(10, 4, 3, 2, '#9c5545'); p.rect(11, 6, 1, 6, '#6b5232'); // saw
  },
};

function paintCrack(stage: number, p: Painter) {
  p.clear();
  const cracks = 2 + stage * 2;
  for (let c = 0; c < cracks; c++) {
    let x = 8 + (p.next() - 0.5) * 6;
    let y = 8 + (p.next() - 0.5) * 6;
    const segs = 3 + stage * 1.5 + p.next() * 3;
    let dx = p.next() < 0.5 ? -1 : 1;
    let dy = p.next() < 0.5 ? -1 : 1;
    for (let i = 0; i < segs; i++) {
      p.set(Math.round(x), Math.round(y), '#1a1a1a', 200);
      p.set(Math.round(x) + 1, Math.round(y), '#1a1a1a', 120);
      x += (p.next() - 0.35) * 2.2 * dx;
      y += (p.next() - 0.35) * 2.2 * dy;
      if (p.next() < 0.25) dx = -dx;
      if (p.next() < 0.25) dy = -dy;
    }
  }
}

/* ------------------------------------------------------------------ */

const TILE_NAMES = [
  'grass_top', 'grass_side', 'dirt', 'stone', 'sand', 'log_side', 'log_top', 'leaves',
  'planks', 'cobble', 'brick', 'snow', 'snow_side', 'bedrock', 'coal_ore', 'iron_ore',
  'glass', 'glowstone', 'flower_red', 'flower_yellow', 'tallgrass', 'cactus_side', 'cactus_top', 'gravel',
  'sandstone', 'sandstone_top', 'spruce_log', 'spruce_log_top', 'birch_log', 'birch_log_top', 'spruce_leaves', 'water',
  'wool', 'crafting_top', 'crafting_side',
];

function makeTileCanvas(name: string): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = TILE; c.height = TILE;
  const ctx = c.getContext('2d')!;
  const painter = new Painter(hashString(name) ^ 0x9e3779b9);
  if (name === 'water') {
    // animated separately; base texture painted here
    painter.noiseFill(['#3a66c8', '#3a5fc0', '#4070d0', '#3560b8'], [4, 3, 2, 2]);
    for (let i = 0; i < 5; i++) {
      const y = Math.floor(painter.next() * 16);
      const x = Math.floor(painter.next() * 10);
      painter.rect(x, y, 4 + Math.floor(painter.next() * 4), 1, '#5580dd');
    }
  } else {
    const fn = painters[name];
    if (fn) fn(painter);
  }
  const img = ctx.createImageData(TILE, TILE);
  img.data.set(painter.data);
  ctx.putImageData(img, 0, 0);
  return c;
}

function makeCrackCanvas(stage: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = TILE; c.height = TILE;
  const ctx = c.getContext('2d')!;
  const painter = new Painter(0xC0FFEE + stage * 7919);
  paintCrack(stage, painter);
  const img = ctx.createImageData(TILE, TILE);
  img.data.set(painter.data);
  ctx.putImageData(img, 0, 0);
  return c;
}

export class TextureAtlas {
  readonly canvas: HTMLCanvasElement;
  readonly texture: THREE.CanvasTexture;
  readonly waterTexture: THREE.CanvasTexture;
  readonly crackTextures: THREE.CanvasTexture[] = [];
  private tileMap = new Map<string, HTMLCanvasElement>();
  private uvCache = new Map<string, UVRect>();
  private avgCache = new Map<string, string>();

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = COLS * CELL;
    this.canvas.height = ROWS * CELL;
    const ctx = this.canvas.getContext('2d')!;
    ctx.imageSmoothingEnabled = false;

    TILE_NAMES.forEach((name, i) => {
      const tile = makeTileCanvas(name);
      this.tileMap.set(name, tile);
      const col = i % COLS, row = Math.floor(i / COLS);
      const ox = col * CELL + (CELL - TILE) / 2;
      const oy = row * CELL + (CELL - TILE) / 2;
      // 3x3 edge-extended draw to fill padding
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          ctx.drawImage(tile, ox + dx * TILE, oy + dy * TILE);
        }
      }
    });

    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.magFilter = THREE.NearestFilter;
    this.texture.minFilter = THREE.LinearMipmapLinearFilter;
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.generateMipmaps = true;
    this.texture.anisotropy = 4;

    // dedicated water texture (repeatable, animated by offset)
    const wc = document.createElement('canvas');
    wc.width = 32; wc.height = 32;
    const wctx = wc.getContext('2d')!;
    const wp = new Painter(0x5EA1CE);
    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < 32; x++) {
        const w = wp.next();
        wctx.fillStyle = w < 0.55 ? '#3a66c8' : w < 0.8 ? '#3a5fc0' : w < 0.92 ? '#4070d0' : '#4d7cd8';
        wctx.fillRect(x, y, 1, 1);
      }
    }
    wctx.fillStyle = 'rgba(90,130,225,0.8)';
    for (let i = 0; i < 7; i++) {
      wctx.fillRect(Math.floor(wp.next() * 26), Math.floor(wp.next() * 32), 4 + Math.floor(wp.next() * 5), 1);
    }
    this.waterTexture = new THREE.CanvasTexture(wc);
    this.waterTexture.wrapS = this.waterTexture.wrapT = THREE.RepeatWrapping;
    this.waterTexture.magFilter = THREE.NearestFilter;
    this.waterTexture.minFilter = THREE.LinearMipmapLinearFilter;
    this.waterTexture.colorSpace = THREE.SRGBColorSpace;

    for (let s = 0; s < 5; s++) {
      const t = new THREE.CanvasTexture(makeCrackCanvas(s));
      t.magFilter = THREE.NearestFilter;
      t.colorSpace = THREE.SRGBColorSpace;
      this.crackTextures.push(t);
    }
  }

  uv(name: string): UVRect {
    const cached = this.uvCache.get(name);
    if (cached) return cached;
    const i = TILE_NAMES.indexOf(name);
    if (i < 0) throw new Error(`unknown tile: ${name}`);
    const col = i % COLS, row = Math.floor(i / COLS);
    const x0 = col * CELL + (CELL - TILE) / 2;
    const y0 = row * CELL + (CELL - TILE) / 2;
    const W = this.canvas.width, H = this.canvas.height;
    const e = 0.02; // half-texel inset guard
    const rect: UVRect = {
      u0: (x0 + e) / W,
      u1: (x0 + TILE - e) / W,
      v1: 1 - (y0 + e) / H,
      v0: 1 - (y0 + TILE - e) / H,
    };
    this.uvCache.set(name, rect);
    return rect;
  }

  tileCanvas(name: string): HTMLCanvasElement {
    const t = this.tileMap.get(name);
    if (!t) throw new Error(`unknown tile: ${name}`);
    return t;
  }

  /** average tile color (for particles) */
  avgColor(name: string): string {
    const cached = this.avgCache.get(name);
    if (cached) return cached;
    const c = this.tileCanvas(name);
    const ctx = c.getContext('2d')!;
    const d = ctx.getImageData(0, 0, TILE, TILE).data;
    let r = 0, g = 0, b = 0, n = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 128) continue;
      r += d[i]; g += d[i + 1]; b += d[i + 2]; n++;
    }
    if (n === 0) n = 1;
    const hex = '#' + [r / n, g / n, b / n].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
    this.avgCache.set(name, hex);
    return hex;
  }

  /** pre-shaded tile canvas for icon painting */
  shadedTile(name: string, factor: number): HTMLCanvasElement {
    const src = this.tileCanvas(name);
    const c = document.createElement('canvas');
    c.width = TILE; c.height = TILE;
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(src, 0, 0);
    if (factor < 1) {
      ctx.globalCompositeOperation = 'source-atop';
      ctx.fillStyle = `rgba(0,0,0,${1 - factor})`;
      ctx.fillRect(0, 0, TILE, TILE);
    }
    return c;
  }

  /** pre-shaded material for mini cube meshes (drops, held items) */
  shadedMat(name: string, factor: number): THREE.MeshBasicMaterial {
    const c = this.shadedTile(name, factor);
    const t = new THREE.CanvasTexture(c);
    t.magFilter = THREE.NearestFilter;
    t.minFilter = THREE.LinearFilter;
    t.colorSpace = THREE.SRGBColorSpace;
    return new THREE.MeshBasicMaterial({ map: t });
  }
}
