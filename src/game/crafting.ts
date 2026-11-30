/* Crafting: shaped recipes matched against the 2x2 inventory grid or 3x3 table. */
import { Block } from './blocks';
import { itemDef, stack, type Stack } from './items';
import type { Inventory } from './inventory';

export interface Recipe {
  /** rows of single-char cell keys, '' = empty row allowed for padding */
  pattern: string[];
  key: Record<string, string>;
  result: Stack;
  /** requires a 3x3 crafting table */
  table: boolean;
}

const LOGS = ['block:' + Block.Log, 'block:' + Block.SpruceLog, 'block:' + Block.BirchLog];

export const RECIPES: Recipe[] = [
  // basics
  { pattern: ['L'], key: { L: 'LOG' }, result: stack('block:' + Block.Planks, 4), table: false },
  { pattern: ['P', 'P'], key: { P: 'block:' + Block.Planks }, result: stack('stick', 4), table: false },
  { pattern: ['PP', 'PP'], key: { P: 'block:' + Block.Planks }, result: stack('block:' + Block.CraftingTable, 1), table: false },
  // "smelting" compromise: ore over fuel
  { pattern: ['O', 'C'], key: { O: 'block:' + Block.IronOre, C: 'coal' }, result: stack('iron_ingot', 1), table: false },
  { pattern: ['W'], key: { W: 'block:' + Block.Wool }, result: stack('stick', 2), table: false },
  // wooden tools (3x3 table)
  {
    pattern: ['PPP', ' S ', ' S '], key: { P: 'block:' + Block.Planks, S: 'stick' },
    result: stack('wood_pickaxe', 1), table: true,
  },
  {
    pattern: ['PP', 'PS', ' S'], key: { P: 'block:' + Block.Planks, S: 'stick' },
    result: stack('wood_axe', 1), table: true,
  },
  {
    pattern: ['P', 'S', 'S'], key: { P: 'block:' + Block.Planks, S: 'stick' },
    result: stack('wood_shovel', 1), table: false,
  },
  {
    pattern: ['P', 'P', 'S'], key: { P: 'block:' + Block.Planks, S: 'stick' },
    result: stack('wood_sword', 1), table: false,
  },
  // stone tools
  {
    pattern: ['CCC', ' S ', ' S '], key: { C: 'block:' + Block.Cobblestone, S: 'stick' },
    result: stack('stone_pickaxe', 1), table: true,
  },
  {
    pattern: ['CC', 'CS', ' S'], key: { C: 'block:' + Block.Cobblestone, S: 'stick' },
    result: stack('stone_axe', 1), table: true,
  },
  {
    pattern: ['C', 'S', 'S'], key: { C: 'block:' + Block.Cobblestone, S: 'stick' },
    result: stack('stone_shovel', 1), table: false,
  },
  {
    pattern: ['C', 'C', 'S'], key: { C: 'block:' + Block.Cobblestone, S: 'stick' },
    result: stack('stone_sword', 1), table: false,
  },
  // iron tools
  {
    pattern: ['III', ' S ', ' S '], key: { I: 'iron_ingot', S: 'stick' },
    result: stack('iron_pickaxe', 1), table: true,
  },
  {
    pattern: ['II', 'IS', ' S'], key: { I: 'iron_ingot', S: 'stick' },
    result: stack('iron_axe', 1), table: true,
  },
  {
    pattern: ['I', 'S', 'S'], key: { I: 'iron_ingot', S: 'stick' },
    result: stack('iron_shovel', 1), table: false,
  },
  {
    pattern: ['I', 'I', 'S'], key: { I: 'iron_ingot', S: 'stick' },
    result: stack('iron_sword', 1), table: false,
  },
];

/** expand LOG placeholder into concrete recipes */
const EXPANDED: Recipe[] = RECIPES.flatMap((r) => {
  if (r.pattern[0] === 'L' && r.key.L === 'LOG') {
    return LOGS.map((log) => ({ ...r, key: { L: log } }));
  }
  return [r];
});

/** resolve a key entry to concrete item ids (LOG → any log) */
const keyItems = (raw: string): string[] => (raw === 'LOG' ? LOGS : [raw]);
function trimGrid(cells: (Stack | null)[], size: number): { rows: (string | null)[][]; w: number; h: number } | null {
  const grid: (string | null)[][] = [];
  for (let y = 0; y < size; y++) {
    const row: (string | null)[] = [];
    for (let x = 0; x < size; x++) {
      const s = cells[y * size + x];
      row.push(s ? s.id : null);
    }
    grid.push(row);
  }
  // bounding box of non-empty
  let x0 = size, x1 = -1, y0 = size, y1 = -1;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (grid[y][x]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    }
  }
  if (x1 < 0) return null;
  const rows: (string | null)[][] = [];
  for (let y = y0; y <= y1; y++) rows.push(grid[y].slice(x0, x1 + 1));
  return { rows, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

function patternMatrix(r: Recipe): (string | null)[][] {
  return r.pattern.map((row) => {
    const out: (string | null)[] = [];
    for (const ch of row) out.push(ch === ' ' ? null : ch);
    return out;
  });
}

function matches(grid: (string | null)[][], pat: (string | null)[][], key: Record<string, string>): boolean {
  if (grid.length !== pat.length || grid[0].length !== pat[0].length) return false;
  for (let y = 0; y < grid.length; y++) {
    for (let x = 0; x < grid[0].length; x++) {
      const g = grid[y][x], p = pat[y][x];
      if (p === null) { if (g !== null) return false; continue; }
      if (g === null) return false;
      const raw = key[p];
      if (!raw) return false;
      if (!keyItems(raw).includes(g)) return false;
    }
  }
  return true;
}

function mirror(pat: (string | null)[][]): (string | null)[][] {
  return pat.map((row) => [...row].reverse());
}

/** find the recipe currently matched by the craft grid (size = 2 or 3) */
export function matchRecipe(inv: Inventory, size: 2 | 3): Recipe | null {
  const cells: (Stack | null)[] = size === 2
    ? [inv.craft[0], inv.craft[1], inv.craft[3], inv.craft[4]]
    : inv.craft;
  const t = trimGrid(cells, size);
  if (!t) return null;
  for (const r of EXPANDED) {
    if (r.table && size !== 3) continue;
    const pat = patternMatrix(r);
    if (pat.length !== t.h || pat[0].length !== t.w) continue;
    if (matches(t.rows, pat, r.key) || matches(t.rows, mirror(pat), r.key)) return r;
  }
  return null;
}

/** consume one set of ingredients from the craft grid (call after taking the result) */
export function consumeCraft(inv: Inventory, size: 2 | 3): void {
  const idxs = size === 2 ? [0, 1, 3, 4] : [0, 1, 2, 3, 4, 5, 6, 7, 8];
  for (const i of idxs) {
    const s = inv.craft[i];
    if (s) {
      s.n -= 1;
      if (s.n <= 0) inv.craft[i] = null;
    }
  }
}

export const recipeList = (): Recipe[] => EXPANDED;

/** recipe book entry text for tooltips/help */
export const recipeLabel = (r: Recipe): string => itemDef(r.result.id)?.name ?? r.result.id;
