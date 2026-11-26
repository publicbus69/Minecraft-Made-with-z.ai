/* Headless tests: item registry, inventory stack ops, crafting matcher. */
import { Inventory } from '../src/game/inventory';
import { matchRecipe, consumeCraft, recipeList } from '../src/game/crafting';
import { ITEMS, hasIconPainter, blockDropItem } from '../src/game/items';

let failures = 0;
function check(name: string, cond: boolean, detail = '') {
  if (cond) console.log(`  PASS  ${name}${detail ? '  (' + detail + ')' : ''}`);
  else { console.error(`  FAIL  ${name}${detail ? '  (' + detail + ')' : ''}`); failures++; }
}

/* ---------------- item registry ---------------- */
{
  const defs = Object.values(ITEMS);
  check('item registry: all defs valid', defs.every((d) => d.id && d.name && d.maxStack >= 1));
  check('item registry: tools have damage+tier', defs.filter((d) => d.kind === 'tool').every((d) => (d.damage ?? 0) >= 1 && (d.tier ?? 0) >= 1));
  check('item registry: foods heal', defs.filter((d) => d.kind === 'food').every((d) => (d.heal ?? 0) > 0));
  check('drops: stone -> cobble', blockDropItem(3) === 'block:8');
  check('drops: grass -> dirt', blockDropItem(1) === 'block:2');
  check('drops: leaves -> none', blockDropItem(6) === null);
  // icon painters exist for every non-block item (headless-safe canvas check)
  const missing = defs.filter((d) => d.kind !== 'block' && !hasIconPainter(d.id));
  check('icons: every item has a painter', missing.length === 0, missing.map((m) => m.id).join(','));
}

/* ---------------- inventory ---------------- */
{
  const inv = new Inventory();
  const left0 = inv.add('stick', 264); // 4 full stacks + 8
  check('add: fills hotbar first', inv.slots[0]?.id === 'stick' && inv.slots[0]?.n === 64, JSON.stringify(inv.slots[0]));
  check('add: overflow across slots', left0 === 0 && inv.count('stick') === 264, 'n=' + inv.count('stick'));
  check('add: respects max stack 64', inv.slots.filter((s) => s?.id === 'stick').every((s) => s!.n <= 64));
  check('remove: consumes stacks', inv.remove('stick', 70) && inv.count('stick') === 194);
  check('remove: fails when insufficient', !inv.remove('stick', 1000) && inv.count('stick') === 194);
}
{
  const inv = new Inventory();
  inv.slots[0] = { id: 'block:7', n: 10 }; // planks
  inv.slots[1] = { id: 'block:7', n: 60 };
  inv.add('block:7', 8); // tops up the FIRST partial stack
  check('add: merges partial stacks', inv.slots[0]?.n === 18 && inv.slots[1]?.n === 60, JSON.stringify([inv.slots[0], inv.slots[1]]));
}
{
  const inv = new Inventory();
  inv.slots[0] = { id: 'iron_sword', n: 1 };
  inv.cursor = { id: 'block:3', n: 5 };
  inv.click(inv.slots, 0); // swap
  check('click: swaps different items', inv.slots[0]?.id === 'block:3' && inv.cursor?.id === 'iron_sword');
  inv.rclick(inv.slots, 1); // place one FROM the cursor
  check('rclick: places one item', inv.slots[1]?.id === 'iron_sword' && inv.slots[1]?.n === 1 && inv.cursor === null,
    JSON.stringify([inv.slots[1], inv.cursor]));
  inv.shiftClick(inv.slots, 1); // hotbar -> storage
  check('shift: hotbar to storage', inv.slots[1] === null && inv.slots[9]?.id === 'iron_sword' && inv.slots[9]?.n === 1);
}

/* ---------------- crafting ---------------- */
{
  const inv = new Inventory();
  inv.craft[0] = { id: 'block:5', n: 1 }; // one oak log
  const r = matchRecipe(inv, 2);
  check('craft: log -> 4 planks (2x2)', r?.result.id === 'block:7' && r?.result.n === 4, r?.result.id);
  consumeCraft(inv, 2);
  check('craft: log consumed', inv.craft[0] === null);
  // spruce log also works
  inv.craft[0] = { id: 'block:24', n: 2 };
  const r2 = matchRecipe(inv, 2);
  check('craft: spruce log works too', r2?.result.id === 'block:7');
}
{
  const inv = new Inventory();
  inv.craft[0] = { id: 'block:7', n: 1 }; // full 2x2 of planks
  inv.craft[1] = { id: 'block:7', n: 1 };
  inv.craft[3] = { id: 'block:7', n: 1 };
  inv.craft[4] = { id: 'block:7', n: 1 };
  const r = matchRecipe(inv, 2);
  check('craft: 2x2 planks -> crafting table', r?.result.id === 'block:28', r?.result.id);
}
{
  const inv = new Inventory();
  // sticks: 2 planks vertical (rows: P / P)
  inv.craft[0] = { id: 'block:7', n: 1 };
  inv.craft[3] = { id: 'block:7', n: 1 };
  const r = matchRecipe(inv, 2);
  check('craft: sticks from vertical planks', r?.result.id === 'stick' && r?.result.n === 4, r?.result.id);
}
{
  const inv = new Inventory();
  // wooden pickaxe: PPP / _S_ / _S_ (3x3, cells 0,1,2,4,7)
  const put = (i: number, id: string) => { inv.craft[i] = { id, n: 1 }; };
  put(0, 'block:7'); put(1, 'block:7'); put(2, 'block:7');
  put(4, 'stick'); put(7, 'stick');
  const r = matchRecipe(inv, 3);
  check('craft: wooden pickaxe (3x3)', r?.result.id === 'wood_pickaxe', r?.result.id);
  check('craft: pickaxe needs table', matchRecipe(inv, 2) === null);
}
{
  const inv = new Inventory();
  // stone axe mirrored: CC/CS/_S vs CS/CC... pattern CC/CS/_S and mirror SC/CC/_S
  inv.craft[0] = { id: 'block:8', n: 1 }; inv.craft[1] = { id: 'block:8', n: 1 };
  inv.craft[3] = { id: 'block:8', n: 1 }; inv.craft[4] = { id: 'stick', n: 1 };
  inv.craft[7] = { id: 'stick', n: 1 };
  const r = matchRecipe(inv, 3);
  check('craft: stone axe (mirrored ok)', r?.result.id === 'stone_axe', r?.result.id);
}
{
  const inv = new Inventory();
  inv.craft[0] = { id: 'block:14', n: 1 }; // iron ore
  inv.craft[3] = { id: 'coal', n: 1 };
  const r = matchRecipe(inv, 2);
  check('craft: iron ingot from ore+coal', r?.result.id === 'iron_ingot', r?.result.id);
}
{
  check('recipes: list expanded (logs)', recipeList().length > 16);
}

console.log(failures === 0 ? '\nALL TESTS PASSED' : `\n${failures} TEST(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
