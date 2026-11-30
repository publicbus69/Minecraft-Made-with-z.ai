/* Item registry: block items, tools, weapons, food, materials + pixel-art icons. */
import { Block, BLOCKS } from './blocks';
import { mulberry32 } from './noise';
import type { TextureAtlas } from './atlas';

export interface Stack {
  id: string;
  n: number;
}

export type ToolType = 'pickaxe' | 'axe' | 'shovel' | 'sword';
export type ItemKind = 'block' | 'tool' | 'food' | 'material';

export interface ItemDef {
  id: string;
  name: string;
  kind: ItemKind;
  /** for placeable block items */
  block?: Block;
  /** tool class — determines mining speed bonus + sword damage */
  tool?: ToolType;
  /** 1 wood, 2 stone, 3 iron */
  tier?: number;
  /** attack damage (fist = 1) */
  damage?: number;
  /** hearts restored on eat (half-hearts: hp units, 20 = 10 hearts) */
  heal?: number;
  maxStack: number;
}

const B = (block: Block, name: string): ItemDef => ({
  id: 'block:' + block,
  name,
  kind: 'block',
  block,
  maxStack: 64,
});

export const ITEMS: Record<string, ItemDef> = {
  /* blocks (placeable) */
  [ 'block:' + Block.Grass ]: B(Block.Grass, 'Grass Block'),
  [ 'block:' + Block.Dirt ]: B(Block.Dirt, 'Dirt'),
  [ 'block:' + Block.Stone ]: B(Block.Stone, 'Stone'),
  [ 'block:' + Block.Sand ]: B(Block.Sand, 'Sand'),
  [ 'block:' + Block.Log ]: B(Block.Log, 'Oak Log'),
  [ 'block:' + Block.Leaves ]: B(Block.Leaves, 'Oak Leaves'),
  [ 'block:' + Block.Planks ]: B(Block.Planks, 'Oak Planks'),
  [ 'block:' + Block.Cobblestone ]: B(Block.Cobblestone, 'Cobblestone'),
  [ 'block:' + Block.Brick ]: B(Block.Brick, 'Bricks'),
  [ 'block:' + Block.Snow ]: B(Block.Snow, 'Snow Block'),
  [ 'block:' + Block.CoalOre ]: B(Block.CoalOre, 'Coal Ore'),
  [ 'block:' + Block.IronOre ]: B(Block.IronOre, 'Iron Ore'),
  [ 'block:' + Block.Glass ]: B(Block.Glass, 'Glass'),
  [ 'block:' + Block.Glowstone ]: B(Block.Glowstone, 'Glowstone'),
  [ 'block:' + Block.Sandstone ]: B(Block.Sandstone, 'Sandstone'),
  [ 'block:' + Block.Gravel ]: B(Block.Gravel, 'Gravel'),
  [ 'block:' + Block.SpruceLog ]: B(Block.SpruceLog, 'Spruce Log'),
  [ 'block:' + Block.BirchLog ]: B(Block.BirchLog, 'Birch Log'),
  [ 'block:' + Block.SpruceLeaves ]: B(Block.SpruceLeaves, 'Spruce Leaves'),
  [ 'block:' + Block.Wool ]: B(Block.Wool, 'Wool'),
  [ 'block:' + Block.CraftingTable ]: B(Block.CraftingTable, 'Crafting Table'),
  [ 'block:' + Block.FlowerRed ]: B(Block.FlowerRed, 'Poppy'),
  [ 'block:' + Block.FlowerYellow ]: B(Block.FlowerYellow, 'Dandelion'),

  /* materials */
  stick: { id: 'stick', name: 'Stick', kind: 'material', maxStack: 64 },
  coal: { id: 'coal', name: 'Coal', kind: 'material', maxStack: 64 },
  iron_ingot: { id: 'iron_ingot', name: 'Iron Ingot', kind: 'material', maxStack: 64 },

  /* food */
  porkchop: { id: 'porkchop', name: 'Porkchop', kind: 'food', heal: 6, maxStack: 64 },
  rotten_flesh: { id: 'rotten_flesh', name: 'Rotten Flesh', kind: 'food', heal: 2, maxStack: 64 },

  /* tools & weapons */
  wood_pickaxe: { id: 'wood_pickaxe', name: 'Wooden Pickaxe', kind: 'tool', tool: 'pickaxe', tier: 1, damage: 2, maxStack: 1 },
  stone_pickaxe: { id: 'stone_pickaxe', name: 'Stone Pickaxe', kind: 'tool', tool: 'pickaxe', tier: 2, damage: 3, maxStack: 1 },
  iron_pickaxe: { id: 'iron_pickaxe', name: 'Iron Pickaxe', kind: 'tool', tool: 'pickaxe', tier: 3, damage: 4, maxStack: 1 },
  wood_axe: { id: 'wood_axe', name: 'Wooden Axe', kind: 'tool', tool: 'axe', tier: 1, damage: 3, maxStack: 1 },
  stone_axe: { id: 'stone_axe', name: 'Stone Axe', kind: 'tool', tool: 'axe', tier: 2, damage: 4, maxStack: 1 },
  iron_axe: { id: 'iron_axe', name: 'Iron Axe', kind: 'tool', tool: 'axe', tier: 3, damage: 5, maxStack: 1 },
  wood_shovel: { id: 'wood_shovel', name: 'Wooden Shovel', kind: 'tool', tool: 'shovel', tier: 1, damage: 2, maxStack: 1 },
  stone_shovel: { id: 'stone_shovel', name: 'Stone Shovel', kind: 'tool', tool: 'shovel', tier: 2, damage: 2, maxStack: 1 },
  iron_shovel: { id: 'iron_shovel', name: 'Iron Shovel', kind: 'tool', tool: 'shovel', tier: 3, damage: 3, maxStack: 1 },
  wood_sword: { id: 'wood_sword', name: 'Wooden Sword', kind: 'tool', tool: 'sword', tier: 1, damage: 4, maxStack: 1 },
  stone_sword: { id: 'stone_sword', name: 'Stone Sword', kind: 'tool', tool: 'sword', tier: 2, damage: 5, maxStack: 1 },
  iron_sword: { id: 'iron_sword', name: 'Iron Sword', kind: 'tool', tool: 'sword', tier: 3, damage: 6, maxStack: 1 },
};

export const itemDef = (id: string): ItemDef | undefined => ITEMS[id];

export const stack = (id: string, n = 1): Stack => ({ id, n });

/** mining speed multiplier of a tool tier on its matching material class */
export const toolSpeed = (def: ItemDef | undefined): number => {
  if (!def || def.kind !== 'tool' || !def.tier) return 1;
  return [1, 2, 4, 6][def.tier];
};

export const attackDamage = (def: ItemDef | undefined): number =>
  def?.damage ?? 1;

/* ------------------------------------------------------------------ */
/* pixel-art item icons (tools / materials / food)                     */
/* ------------------------------------------------------------------ */

const TIER_COLORS: [string, string, string][] = [
  ['#6b5232', '#8a6b3e', '#a3824f'], // wood
  ['#6e6e6e', '#8a8a8a', '#a5a5a5'], // stone
  ['#c8a684', '#d8b092', '#e8c8a8'], // iron
];

type IconPainter = (p: IconPen) => void;

class IconPen {
  data: Uint8ClampedArray;
  private rng: () => number;
  constructor(seed: number, private size = 16) {
    this.data = new Uint8ClampedArray(size * size * 4);
    this.rng = mulberry32(seed);
  }
  set(x: number, y: number, hex: string, alpha = 255): void {
    const S = this.size;
    if (x < 0 || y < 0 || x >= S || y >= S) return;
    const i = (y * S + x) * 4;
    this.data[i] = parseInt(hex.slice(1, 3), 16);
    this.data[i + 1] = parseInt(hex.slice(3, 5), 16);
    this.data[i + 2] = parseInt(hex.slice(5, 7), 16);
    this.data[i + 3] = alpha;
  }
  rect(x0: number, y0: number, w: number, h: number, hex: string, alpha = 255): void {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) this.set(x, y, hex, alpha);
  }
  /** diagonal stick from bottom-left to top-right */
  stickSeg(x0: number, y0: number, x1: number, y1: number, hex: string): void {
    const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
    for (let i = 0; i <= n; i++) {
      const x = Math.round(x0 + (x1 - x0) * (n === 0 ? 0 : i / n));
      const y = Math.round(y0 + (y1 - y0) * (n === 0 ? 0 : i / n));
      this.set(x, y, hex); this.set(x + 1, y, hex);
    }
  }
  rand(): number { return this.rng(); }
}

const HANDLE = '#8a6b3e';
const HANDLE_D = '#6b5232';

function paintSword(p: IconPen, tier: number): void {
  const [c1, c2, c3] = TIER_COLORS[tier - 1];
  // blade: diagonal from (12,3) to (5,10) — 2px wide with highlight
  for (let i = 0; i < 8; i++) {
    const x = 12 - i, y = 3 + i;
    p.set(x, y, c2); p.set(x + 1, y, c1); p.set(x, y + 1, c3);
  }
  p.set(12, 3, '#ffffff'); p.set(13, 3, c2); p.set(12, 4, c3);
  // guard
  p.set(4, 9, HANDLE_D); p.set(6, 11, HANDLE_D); p.set(5, 10, HANDLE_D); p.set(3, 10, HANDLE); p.set(7, 12, HANDLE);
  // handle
  p.stickSeg(3, 12, 2, 13, HANDLE);
  p.set(2, 14, HANDLE_D);
}

function paintPick(p: IconPen, tier: number): void {
  const [c1, c2, c3] = TIER_COLORS[tier - 1];
  // head arc: two prongs
  p.rect(3, 2, 10, 2, c2);
  p.set(2, 3, c2); p.set(2, 4, c1); p.set(3, 4, c1);
  p.set(13, 3, c2); p.set(13, 4, c1); p.set(12, 4, c1);
  p.set(4, 4, c3); p.set(11, 4, c3);
  // handle diagonal
  p.stickSeg(7, 4, 3, 13, HANDLE);
  p.set(4, 13, HANDLE_D); p.set(3, 14, HANDLE_D);
}

function paintAxe(p: IconPen, tier: number): void {
  const [c1, c2, c3] = TIER_COLORS[tier - 1];
  p.rect(8, 1, 5, 3, c2);
  p.rect(6, 3, 6, 4, c1);
  p.set(6, 7, c3); p.set(7, 7, c3);
  p.set(11, 2, c3); p.set(10, 1, c3);
  p.set(5, 4, c1); p.set(5, 5, c3);
  p.stickSeg(7, 6, 4, 14, HANDLE);
  p.set(4, 14, HANDLE_D);
}

function paintShovel(p: IconPen, tier: number): void {
  const [c1, c2] = TIER_COLORS[tier - 1];
  p.rect(9, 1, 5, 5, c2);
  p.rect(10, 2, 3, 3, c1);
  p.set(9, 5, c1); p.set(13, 5, c1);
  p.stickSeg(9, 6, 4, 14, HANDLE);
  p.set(4, 14, HANDLE_D);
}

function paintStick(p: IconPen): void {
  p.stickSeg(10, 2, 4, 13, HANDLE);
  p.set(4, 14, HANDLE_D); p.set(11, 2, HANDLE_D);
}

function paintCoal(p: IconPen): void {
  for (let y = 3; y < 13; y++) {
    for (let x = 3; x < 13; x++) {
      if (Math.hypot(x - 8, y - 8) < 4.6 + p.rand() * 0.8) {
        p.set(x, y, p.rand() < 0.2 ? '#1a1a1a' : p.rand() < 0.5 ? '#2c2c2c' : '#3a3a3a');
      }
    }
  }
  p.set(6, 6, '#4c4c4c'); p.set(9, 7, '#4c4c4c');
}

function paintIngot(p: IconPen): void {
  // isometric-ish ingot bar
  p.rect(3, 8, 10, 5, '#c8a684');
  p.rect(4, 5, 8, 3, '#e0c0a0');
  p.rect(5, 6, 6, 1, '#f0d8bc');
  p.rect(3, 12, 10, 1, '#a08060');
}

function paintPorkchop(p: IconPen): void {
  p.rect(4, 4, 9, 8, '#e8a090');
  p.rect(5, 5, 7, 5, '#f4b8a8');
  p.rect(6, 6, 2, 2, '#ffd0c0');
  p.rect(4, 11, 3, 2, '#f8e8d8');
  p.set(3, 13, '#f8e8d8'); p.set(4, 13, '#f8e8d8');
}

function paintFlesh(p: IconPen): void {
  for (let y = 4; y < 13; y++) {
    for (let x = 4; x < 13; x++) {
      if (p.rand() < 0.85) p.set(x, y, p.rand() < 0.25 ? '#8a4030' : '#a85848');
    }
  }
  p.rect(6, 6, 4, 3, '#c87868');
  p.set(5, 9, '#603020'); p.set(10, 5, '#603020');
}

const ICON_PAINTERS: Record<string, IconPainter> = {
  wood_sword: (p) => paintSword(p, 1),
  stone_sword: (p) => paintSword(p, 2),
  iron_sword: (p) => paintSword(p, 3),
  wood_pickaxe: (p) => paintPick(p, 1),
  stone_pickaxe: (p) => paintPick(p, 2),
  iron_pickaxe: (p) => paintPick(p, 3),
  wood_axe: (p) => paintAxe(p, 1),
  stone_axe: (p) => paintAxe(p, 2),
  iron_axe: (p) => paintAxe(p, 3),
  wood_shovel: (p) => paintShovel(p, 1),
  stone_shovel: (p) => paintShovel(p, 2),
  iron_shovel: (p) => paintShovel(p, 3),
  stick: paintStick,
  coal: paintCoal,
  iron_ingot: paintIngot,
  porkchop: paintPorkchop,
  rotten_flesh: paintFlesh,
};

const iconCache = new Map<string, HTMLCanvasElement>();

/** headless-safe: does this item have a pixel-art painter? */
export function hasIconPainter(id: string): boolean {
  return !!ICON_PAINTERS[id];
}

/** 16x16 pixel-art icon canvas for an item id (blocks are handled by the HUD isometric renderer). */
export function itemIcon(id: string): HTMLCanvasElement {
  const cached = iconCache.get(id);
  if (cached) return cached;
  const c = document.createElement('canvas');
  c.width = 16; c.height = 16;
  const ctx = c.getContext('2d')!;
  const fn = ICON_PAINTERS[id];
  if (fn) {
    const pen = new IconPen((id.split('').reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) | 0, 7)) ^ 0x5bd1);
    fn(pen);
    const img = ctx.createImageData(16, 16);
    img.data.set(pen.data);
    ctx.putImageData(img, 0, 0);
  }
  iconCache.set(id, c);
  return c;
}

/** block → the item id it drops when mined */
export function blockDropItem(b: Block): string | null {
  switch (b) {
    case Block.Stone: return 'block:' + Block.Cobblestone;
    case Block.Grass:
    case Block.SnowGrass: return 'block:' + Block.Dirt;
    case Block.Leaves:
    case Block.SpruceLeaves:
    case Block.TallGrass: return null;
    case Block.Water:
    case Block.Bedrock: return null;
    default: {
      const def = BLOCKS[b];
      if (!def || def.cross && def.id !== Block.FlowerRed && def.id !== Block.FlowerYellow) return null;
      return ITEMS['block:' + b] ? 'block:' + b : null;
    }
  }
}
