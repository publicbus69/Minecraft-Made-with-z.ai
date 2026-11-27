/* Block registry: ids, texture tiles, physical properties. */

export const enum Block {
  Air = 0,
  Grass = 1,
  Dirt = 2,
  Stone = 3,
  Sand = 4,
  Log = 5,
  Leaves = 6,
  Planks = 7,
  Cobblestone = 8,
  Brick = 9,
  SnowGrass = 10,
  Snow = 11,
  Bedrock = 12,
  CoalOre = 13,
  IronOre = 14,
  Glass = 15,
  Glowstone = 16,
  Water = 17,
  FlowerRed = 18,
  FlowerYellow = 19,
  TallGrass = 20,
  Cactus = 21,
  Gravel = 22,
  Sandstone = 23,
  SpruceLog = 24,
  SpruceLeaves = 25,
  BirchLog = 26,
  Wool = 27,
  CraftingTable = 28,
}

export interface BlockDef {
  id: Block;
  name: string;
  /** texture tiles: [top, side, bottom] (names resolved by the atlas) */
  tiles: [string, string, string];
  /** blocks movement */
  solid: boolean;
  /** rendered in the alpha-tested foliage pass (leaves, glass) or cross pass */
  foliage?: boolean;
  /** two crossed quads instead of a cube (flowers, grass tufts) */
  cross?: boolean;
  /** liquid: swim-through, special mesh rules */
  liquid?: boolean;
  /** seconds to mine by hand */
  hardness: number;
  /** preferred tool class for mining speed (sword/pickaxe/axe/shovel) */
  tool?: 'pickaxe' | 'axe' | 'shovel';
  /** particle / icon tint fallback */
  color: string;
  /** sound material category */
  sound: 'stone' | 'dirt' | 'sand' | 'wood' | 'leaf' | 'glass' | 'none';
}

const B = (d: Partial<BlockDef> & { id: Block; name: string; tiles: [string, string, string] }): BlockDef => ({
  solid: true,
  hardness: 0.75,
  color: '#888',
  sound: 'stone',
  ...d,
});

export const BLOCKS: Record<number, BlockDef> = {
  [Block.Air]: B({ id: Block.Air, name: 'Air', tiles: ['', '', ''], solid: false, hardness: 0, color: '#000', sound: 'none' }),
  [Block.Grass]: B({ id: Block.Grass, name: 'Grass Block', tiles: ['grass_top', 'grass_side', 'dirt'], hardness: 0.9, color: '#7cbd56', sound: 'dirt', tool: 'shovel' }),
  [Block.Dirt]: B({ id: Block.Dirt, name: 'Dirt', tiles: ['dirt', 'dirt', 'dirt'], hardness: 0.75, color: '#8a5f3c', sound: 'dirt', tool: 'shovel' }),
  [Block.Stone]: B({ id: Block.Stone, name: 'Stone', tiles: ['stone', 'stone', 'stone'], hardness: 2.2, color: '#8f8f8f', tool: 'pickaxe' }),
  [Block.Sand]: B({ id: Block.Sand, name: 'Sand', tiles: ['sand', 'sand', 'sand'], hardness: 0.7, color: '#dbcf9c', sound: 'sand', tool: 'shovel' }),
  [Block.Log]: B({ id: Block.Log, name: 'Oak Log', tiles: ['log_top', 'log_side', 'log_top'], hardness: 1.6, color: '#6b5232', sound: 'wood', tool: 'axe' }),
  [Block.Leaves]: B({ id: Block.Leaves, name: 'Oak Leaves', tiles: ['leaves', 'leaves', 'leaves'], foliage: true, hardness: 0.3, color: '#4a7a28', sound: 'leaf' }),
  [Block.Planks]: B({ id: Block.Planks, name: 'Oak Planks', tiles: ['planks', 'planks', 'planks'], hardness: 1.6, color: '#a3824f', sound: 'wood', tool: 'axe' }),
  [Block.Cobblestone]: B({ id: Block.Cobblestone, name: 'Cobblestone', tiles: ['cobble', 'cobble', 'cobble'], hardness: 2.4, color: '#7a7a7a', tool: 'pickaxe' }),
  [Block.Brick]: B({ id: Block.Brick, name: 'Bricks', tiles: ['brick', 'brick', 'brick'], hardness: 2.4, color: '#9c5545', tool: 'pickaxe' }),
  [Block.SnowGrass]: B({ id: Block.SnowGrass, name: 'Snowy Grass', tiles: ['snow', 'snow_side', 'dirt'], hardness: 0.9, color: '#e8f0f0', sound: 'sand', tool: 'shovel' }),
  [Block.Snow]: B({ id: Block.Snow, name: 'Snow Block', tiles: ['snow', 'snow', 'snow'], hardness: 0.5, color: '#f2f8f8', sound: 'sand', tool: 'shovel' }),
  [Block.Bedrock]: B({ id: Block.Bedrock, name: 'Bedrock', tiles: ['bedrock', 'bedrock', 'bedrock'], hardness: Infinity, color: '#333' }),
  [Block.CoalOre]: B({ id: Block.CoalOre, name: 'Coal Ore', tiles: ['coal_ore', 'coal_ore', 'coal_ore'], hardness: 2.8, color: '#4a4a4a', tool: 'pickaxe' }),
  [Block.IronOre]: B({ id: Block.IronOre, name: 'Iron Ore', tiles: ['iron_ore', 'iron_ore', 'iron_ore'], hardness: 3.2, color: '#c8a684', tool: 'pickaxe' }),
  [Block.Glass]: B({ id: Block.Glass, name: 'Glass', tiles: ['glass', 'glass', 'glass'], foliage: true, hardness: 0.4, color: '#c0e8f8', sound: 'glass' }),
  [Block.Glowstone]: B({ id: Block.Glowstone, name: 'Glowstone', tiles: ['glowstone', 'glowstone', 'glowstone'], hardness: 0.5, color: '#f8d888', sound: 'glass', tool: 'pickaxe' }),
  [Block.Water]: B({ id: Block.Water, name: 'Water', tiles: ['water', 'water', 'water'], solid: false, liquid: true, hardness: Infinity, color: '#3a66c8', sound: 'none' }),
  [Block.FlowerRed]: B({ id: Block.FlowerRed, name: 'Poppy', tiles: ['flower_red', 'flower_red', 'flower_red'], solid: false, cross: true, foliage: true, hardness: 0.05, color: '#d03838', sound: 'leaf' }),
  [Block.FlowerYellow]: B({ id: Block.FlowerYellow, name: 'Dandelion', tiles: ['flower_yellow', 'flower_yellow', 'flower_yellow'], solid: false, cross: true, foliage: true, hardness: 0.05, color: '#e8c832', sound: 'leaf' }),
  [Block.TallGrass]: B({ id: Block.TallGrass, name: 'Tall Grass', tiles: ['tallgrass', 'tallgrass', 'tallgrass'], solid: false, cross: true, foliage: true, hardness: 0.05, color: '#6ea83e', sound: 'leaf' }),
  [Block.Cactus]: B({ id: Block.Cactus, name: 'Cactus', tiles: ['cactus_top', 'cactus_side', 'cactus_top'], hardness: 0.6, color: '#5c8a3c', sound: 'leaf' }),
  [Block.Gravel]: B({ id: Block.Gravel, name: 'Gravel', tiles: ['gravel', 'gravel', 'gravel'], hardness: 0.8, color: '#8a8078', sound: 'dirt', tool: 'shovel' }),
  [Block.Sandstone]: B({ id: Block.Sandstone, name: 'Sandstone', tiles: ['sandstone_top', 'sandstone', 'sandstone_top'], hardness: 1.8, color: '#d6c78f', tool: 'pickaxe' }),
  [Block.SpruceLog]: B({ id: Block.SpruceLog, name: 'Spruce Log', tiles: ['spruce_log_top', 'spruce_log', 'spruce_log_top'], hardness: 1.6, color: '#4a3826', sound: 'wood', tool: 'axe' }),
  [Block.SpruceLeaves]: B({ id: Block.SpruceLeaves, name: 'Spruce Leaves', tiles: ['spruce_leaves', 'spruce_leaves', 'spruce_leaves'], foliage: true, hardness: 0.3, color: '#2e5232', sound: 'leaf' }),
  [Block.BirchLog]: B({ id: Block.BirchLog, name: 'Birch Log', tiles: ['birch_log_top', 'birch_log', 'birch_log_top'], hardness: 1.6, color: '#d8d0be', sound: 'wood', tool: 'axe' }),
  [Block.Wool]: B({ id: Block.Wool, name: 'Wool', tiles: ['wool', 'wool', 'wool'], hardness: 0.7, color: '#e8e8e8', sound: 'sand' }),
  [Block.CraftingTable]: B({ id: Block.CraftingTable, name: 'Crafting Table', tiles: ['crafting_top', 'crafting_side', 'planks'], hardness: 1.8, color: '#a3824f', sound: 'wood', tool: 'axe' }),
};

export const isSolid = (id: number): boolean => BLOCKS[id]?.solid ?? false;
export const isOpaque = (id: number): boolean => {
  const d = BLOCKS[id];
  return d !== undefined && d.solid && !d.foliage;
};
export const isCross = (id: number): boolean => BLOCKS[id]?.cross ?? false;
export const isLiquid = (id: number): boolean => BLOCKS[id]?.liquid ?? false;

/** Blocks the player can select by default / pick in the world. */
export const DEFAULT_HOTBAR: Block[] = [
  Block.Grass, Block.Stone, Block.Dirt, Block.Cobblestone,
  Block.Planks, Block.Log, Block.Leaves, Block.Glass, Block.Glowstone,
];
