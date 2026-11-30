/* Inventory: 9 hotbar + 27 storage slots, stack ops, craft-grid handling. */
import { itemDef, type Stack } from './items';

export const HOTBAR_SLOTS = 9;
export const MAIN_SLOTS = 27;
export const CRAFT3_SLOTS = 9;

export class Inventory {
  /** 0..8 = hotbar, 9..35 = main storage */
  slots: (Stack | null)[] = new Array(HOTBAR_SLOTS + MAIN_SLOTS).fill(null);
  /** 3x3 crafting grid (inventory screen uses the top-left 2x2 of cells [0,1,3,4]) */
  craft: (Stack | null)[] = new Array(CRAFT3_SLOTS).fill(null);
  selected = 0;
  /** stack held on the mouse cursor inside inventory screens */
  cursor: Stack | null = null;

  get held(): Stack | null {
    return this.slots[this.selected];
  }

  maxStack(id: string): number {
    return itemDef(id)?.maxStack ?? 64;
  }

  /** add items; returns the count that did NOT fit */
  add(id: string, n = 1): number {
    const max = this.maxStack(id);
    // 1) top up existing stacks (hotbar first)
    for (let i = 0; i < this.slots.length && n > 0; i++) {
      const s = this.slots[i];
      if (s && s.id === id && s.n < max) {
        const take = Math.min(max - s.n, n);
        s.n += take;
        n -= take;
      }
    }
    // 2) empty slots (hotbar first)
    for (let i = 0; i < this.slots.length && n > 0; i++) {
      if (!this.slots[i]) {
        const take = Math.min(max, n);
        this.slots[i] = { id, n: take };
        n -= take;
      }
    }
    return n;
  }

  /** how many of an item the inventory holds */
  count(id: string): number {
    let n = 0;
    for (const s of this.slots) if (s?.id === id) n += s.n;
    return n;
  }

  /** remove n of an item; returns true if fully removed */
  remove(id: string, n = 1): boolean {
    if (this.count(id) < n) return false;
    for (let i = 0; i < this.slots.length && n > 0; i++) {
      const s = this.slots[i];
      if (s?.id === id) {
        const take = Math.min(s.n, n);
        s.n -= take;
        n -= take;
        if (s.n <= 0) this.slots[i] = null;
      }
    }
    return true;
  }

  /** consume one of whatever is held; returns the item id (or null) */
  consumeHeld(): string | null {
    const s = this.held;
    if (!s) return null;
    const id = s.id;
    s.n -= 1;
    if (s.n <= 0) this.slots[this.selected] = null;
    return id;
  }

  /** clear craft grid back into main inventory; returns leftover count */
  unloadCraft(): number {
    let left = 0;
    for (let i = 0; i < this.craft.length; i++) {
      const s = this.craft[i];
      if (s) left += this.add(s.id, s.n);
      this.craft[i] = null;
    }
    if (this.cursor) left += this.add(this.cursor.id, this.cursor.n);
    this.cursor = null;
    return left;
  }

  /* ------------- slot interaction (click / right-click / shift-click) ------------- */

  /** left-click: pick up, place, merge or swap the cursor stack */
  click(list: (Stack | null)[], i: number): void {
    const s = list[i];
    const c = this.cursor;
    if (!c && s) { this.cursor = s; list[i] = null; return; }
    if (c && !s) { list[i] = c; this.cursor = null; return; }
    if (c && s) {
      if (s.id === c.id) {
        const max = this.maxStack(s.id);
        const take = Math.min(max - s.n, c.n);
        s.n += take; c.n -= take;
        if (c.n <= 0) this.cursor = null;
      } else {
        list[i] = c; this.cursor = s;
      }
    }
  }

  /** right-click: pick up half / place one */
  rclick(list: (Stack | null)[], i: number): void {
    const s = list[i];
    const c = this.cursor;
    if (!c && s) {
      const half = Math.ceil(s.n / 2);
      this.cursor = { id: s.id, n: half };
      s.n -= half;
      if (s.n <= 0) list[i] = null;
      return;
    }
    if (c) {
      if (!s) { list[i] = { id: c.id, n: 1 }; c.n -= 1; if (c.n <= 0) this.cursor = null; }
      else if (s.id === c.id && s.n < this.maxStack(s.id)) { s.n += 1; c.n -= 1; if (c.n <= 0) this.cursor = null; }
    }
  }

  /** shift-click: quick-move between hotbar and main storage (or craft → inventory) */
  shiftClick(list: (Stack | null)[], i: number, fromCraft = false): void {
    const s = list[i];
    if (!s) return;
    if (fromCraft || list === this.craft) {
      list[i] = null;
      const left = this.add(s.id, s.n);
      if (left > 0) list[i] = { id: s.id, n: left };
      return;
    }
    const inHotbar = i < HOTBAR_SLOTS;
    const [from, to] = inHotbar ? [HOTBAR_SLOTS, this.slots.length] : [0, HOTBAR_SLOTS];
    let n = s.n;
    const max = this.maxStack(s.id);
    for (let j = from; j < to && n > 0; j++) {
      const t = this.slots[j];
      if (t && t.id === s.id && t.n < max) {
        const take = Math.min(max - t.n, n);
        t.n += take; n -= take;
      }
    }
    for (let j = from; j < to && n > 0; j++) {
      if (!this.slots[j]) { this.slots[j] = { id: s.id, n }; n = 0; }
    }
    list[i] = n > 0 ? { id: s.id, n } : null;
  }

  serialize(): (Stack | null)[] {
    return this.slots.map((s) => (s ? { id: s.id, n: s.n } : null));
  }

  load(data: (Stack | null)[] | null | undefined): void {
    if (!Array.isArray(data)) return;
    for (let i = 0; i < this.slots.length; i++) {
      const s = data[i];
      this.slots[i] = s && itemDef(s.id) ? { id: s.id, n: Math.max(1, Math.min(this.maxStack(s.id), s.n | 0)) } : null;
    }
  }
}
