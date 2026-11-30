/* HUD: crosshair, hotbar (isometric icons), hearts, inventory/crafting screens,
 * chat, death screen, debug overlay, menus, touch controls. */
import { BLOCKS, Block } from './blocks';
import type { TextureAtlas } from './atlas';
import { itemDef, itemIcon, type Stack } from './items';
import { Inventory } from './inventory';
import { matchRecipe, consumeCraft, type Recipe } from './crafting';

export interface HudCallbacks {
  onPlay: (seed: string, fresh: boolean, name: string) => void;
  onResume: () => void;
  onSetRenderDist: (delta: number) => void;
  onToggleMute: () => void;
  onToggleInventory: () => void;
  onCraftTake: (all: boolean) => void;
  onChatSend: (text: string) => void;
  onRespawn: () => void;
  onSlotShift: (list: 'slots' | 'craft', i: number) => void;
  onSlotRClick: (list: 'slots' | 'craft', i: number) => void;
  onSlotClick: (list: 'slots' | 'craft', i: number) => void;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K, cls: string, parent?: HTMLElement, text?: string
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  if (parent) parent.appendChild(e);
  return e;
}

const CONTROLS: [string, string][] = [
  ['W A S D', 'Move'], ['Space', 'Jump / swim'], ['Double Space', 'Toggle fly'],
  ['Shift', 'Sneak / fly down'], ['Double-tap W', 'Sprint'], ['Left Click', 'Mine / attack'],
  ['Right Click', 'Place / eat / use table'], ['Middle Click', 'Pick block'], ['1–9 / Wheel', 'Select slot'],
  ['E', 'Inventory & 2x2 craft'], ['Q', 'Drop one item'], ['T', 'Chat'],
  ['F', 'Toggle fly'], ['F3', 'Debug info'], ['M', 'Mute'], ['[ ]', 'Render distance'], ['Esc', 'Pause'],
];

const GAMEPAD_CONTROLS: [string, string][] = [
  ['Left stick', 'Move'], ['Right stick', 'Look'], ['RT', 'Mine / attack (hold)'],
  ['LT', 'Place / eat / use'], ['A', 'Jump'], ['B / D-pad ↓', 'Sneak (hold)'],
  ['L3', 'Sprint (hold)'], ['X', 'Toggle fly'], ['Y', 'Inventory'],
  ['LB', 'Drop one item'], ['RB', 'Pick block'], ['D-pad ← →', 'Select slot'],
  ['Start', 'Pause / resume'],
];

const TOUCH_CONTROLS: [string, string][] = [
  ['Left stick', 'Move · edge = sprint'], ['Drag', 'Look around'], ['Tap', 'Mine or build'],
  ['Hold still', 'Mine continuously'], ['JUMP / FLY / SNEAK', 'Action buttons'], ['⛏ MINE / 🧱 BUILD', 'Tap action mode'],
  ['MENU · INV · CHAT · DROP', 'Top-right buttons'], ['Hotbar', 'Tap to select'],
];

export class Hud {
  readonly root: HTMLDivElement;
  private crosshair: HTMLDivElement;
  private hotbarEl: HTMLDivElement;
  private slots: HTMLDivElement[] = [];
  private slotCanvases: HTMLCanvasElement[] = [];
  private debugEl: HTMLPreElement;
  private toastEl: HTMLDivElement;
  private underwaterEl: HTMLDivElement;
  private startOverlay: HTMLDivElement;
  private pauseOverlay: HTMLDivElement;
  private seedInput: HTMLInputElement;
  private muteBtn: HTMLButtonElement;
  private touchRoot: HTMLDivElement;
  private joyThumb: HTMLDivElement;

  /* extended HUD */
  private heartsCanvas: HTMLCanvasElement;
  private invOverlay: HTMLDivElement;
  private invGridEl: HTMLDivElement;
  private craftGridEl: HTMLDivElement;
  private craftResultCanvas: HTMLCanvasElement;
  private craftResultStack: Stack | null = null;
  private invTitleEl: HTMLDivElement;
  private cursorEl: HTMLDivElement;
  private cursorCanvas: HTMLCanvasElement;
  private chatRoot: HTMLDivElement;
  private chatLog: HTMLDivElement;
  private chatInputWrap: HTMLDivElement;
  private chatInput: HTMLInputElement;
  private deathOverlay: HTMLDivElement;
  private statusChip: HTMLDivElement;
  private itemNameEl: HTMLDivElement;
  private nameInput: HTMLInputElement;
  /** slot registry: {list, index} for inventory interactions */
  private slotMap: { el: HTMLElement; list: 'slots' | 'craft'; index: number; canvas: HTMLCanvasElement; count: HTMLSpanElement }[] = [];
  private invDirty = true;
  private craftMode: 2 | 3 = 2;
  private itemNameTimer = 0;
  private lastHeldId: string | null | undefined = undefined;

  /** polled by the engine for touch input */
  touch = {
    moveX: 0, moveY: 0, jump: false, flyReq: 0, mode: 'mine' as 'mine' | 'build',
    invReq: 0, chatReq: 0, pauseReq: 0, dropReq: 0,
    sprint: false, sneak: false,
  };

  private toastTimer = 0;
  private cb: HudCallbacks;

  constructor(container: HTMLElement, cb: HudCallbacks) {
    this.cb = cb;
    this.root = el('div', 'absolute inset-0 pointer-events-none font-sans', container);

    // underwater tint
    this.underwaterEl = el(
      'div', 'absolute inset-0 hidden',
      this.root,
    );
    this.underwaterEl.style.background = 'rgba(24, 68, 150, 0.30)';

    // crosshair (blend-difference so it reads on any background)
    this.crosshair = el('div', 'absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 hidden', this.root);
    this.crosshair.style.mixBlendMode = 'difference';
    const chV = el('div', 'absolute bg-white', this.crosshair);
    chV.style.cssText = 'left:50%;top:-9px;width:2px;height:18px;transform:translateX(-50%)';
    const chH = el('div', 'absolute bg-white', this.crosshair);
    chH.style.cssText = 'top:50%;left:-9px;height:2px;width:18px;transform:translateY(-50%)';

    // hotbar
    this.hotbarEl = el('div', 'absolute bottom-4 left-1/2 -translate-x-1/2 hidden', this.root);
    const hbInner = el('div', 'flex gap-1 p-1.5 rounded-md pointer-events-auto', this.hotbarEl);
    hbInner.style.background = 'rgba(8,8,12,0.55)';
    hbInner.style.outline = '2px solid rgba(0,0,0,0.55)';
    for (let i = 0; i < 9; i++) {
      const slot = el('div', 'relative w-11 h-11 rounded-sm cursor-pointer', hbInner);
      slot.style.cssText += 'background:rgba(255,255,255,0.06);border:2px solid rgba(120,120,130,0.55)';
      const c = el('canvas', 'absolute inset-0 m-auto pixelated', slot);
      c.width = 40; c.height = 40;
      c.style.width = '40px'; c.style.height = '40px';
      const n = el('span', 'absolute -top-1 left-0.5 text-[9px] text-white/70 font-bold', slot, String(i + 1));
      n.style.textShadow = '1px 1px 0 #000';
      this.slots.push(slot);
      this.slotCanvases.push(c);
      slot.addEventListener('click', () => this.onSlotClick?.(i));
    }

    // hearts row (above hotbar, left-aligned with it)
    const heartsWrap = el('div', 'absolute bottom-[4.4rem] left-1/2 -translate-x-1/2 hidden', this.root);
    heartsWrap.style.cssText += 'margin-left:-105px;';
    this.heartsCanvas = el('canvas', 'pixelated', heartsWrap);
    this.heartsCanvas.width = 200;
    this.heartsCanvas.height = 20;
    this.heartsCanvas.style.width = '200px';
    this.heartsCanvas.style.height = '20px';

    // selected item name (fades above hotbar)
    this.itemNameEl = el(
      'div',
      'absolute bottom-[6.6rem] left-1/2 -translate-x-1/2 text-white text-sm font-semibold opacity-0 transition-opacity duration-300',
      this.root,
    );
    this.itemNameEl.style.textShadow = '1px 1px 0 rgba(0,0,0,0.8)';

    // debug overlay
    this.debugEl = el('pre', 'absolute top-2 left-2 hidden text-white font-mono text-[11px] leading-4 whitespace-pre', this.root);
    this.debugEl.style.textShadow = '1px 1px 0 rgba(0,0,0,0.9)';

    // toast
    this.toastEl = el(
      'div',
      'absolute top-14 left-1/2 -translate-x-1/2 px-4 py-1.5 rounded bg-black/60 text-white text-sm font-semibold opacity-0 transition-opacity duration-300',
      this.root,
    );

    /* ---------------- start overlay ---------------- */
    this.startOverlay = el(
      'div',
      'absolute inset-0 pointer-events-auto flex flex-col items-center justify-center gap-5 bg-gradient-to-b from-[#1b2436ee] via-[#101827ee] to-[#0a0f1aee] text-white',
      this.root,
    );

    const title = el(
      'h1',
      'text-4xl sm:text-6xl font-black tracking-[0.1em] sm:tracking-[0.18em] text-center px-4',
      this.startOverlay, 'VOXELCRAFT',
    );
    title.style.textShadow = '0 4px 0 #2a5c18, 0 8px 24px rgba(0,0,0,0.7)';
    el(
      'p', 'text-sm sm:text-base text-white/70 text-center max-w-md',
      this.startOverlay,
      'An infinite voxel world in your browser — mine, build, swim and fly. Seed decides the terrain; every change auto-saves.',
    );

    const nameRow = el('div', 'flex items-center gap-2', this.startOverlay);
    el('span', 'text-xs uppercase tracking-widest text-white/50', nameRow, 'Name');
    this.nameInput = el(
      'input', 'px-3 py-2 w-44 rounded bg-white/10 border border-white/20 text-center font-mono text-sm outline-none focus:border-white/50',
      nameRow,
    );
    this.nameInput.value = 'Steve' + Math.floor(Math.random() * 900 + 100);
    this.nameInput.maxLength = 16;
    this.nameInput.addEventListener('keydown', (e) => e.stopPropagation());

    const seedRow = el('div', 'flex items-center gap-2', this.startOverlay);
    el('span', 'text-xs uppercase tracking-widest text-white/50', seedRow, 'Seed');
    this.seedInput = el(
      'input', 'px-3 py-2 w-44 rounded bg-white/10 border border-white/20 text-center font-mono text-sm outline-none focus:border-white/50',
      seedRow,
    );
    this.seedInput.addEventListener('keydown', (e) => e.stopPropagation());
    const randBtn = el(
      'button', 'px-3 py-2 rounded bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-semibold transition-colors',
      seedRow, '🎲 Random',
    );
    randBtn.addEventListener('click', () => { this.seedInput.value = String(Math.floor(Math.random() * 99999999)); });

    const btnRow = el('div', 'flex gap-3', this.startOverlay);
    const play = el(
      'button', 'px-8 py-3 rounded font-bold text-base tracking-wide transition-transform hover:scale-105 active:scale-95',
      btnRow, '▶  Play',
    );
    play.style.cssText += 'background:linear-gradient(#6fbf44,#4e9630);box-shadow:0 4px 0 #2f6420, 0 8px 20px rgba(0,0,0,.5)';
    play.addEventListener('click', () => this.cb.onPlay(this.seedInput.value.trim(), false, this.nameInput.value.trim() || 'Steve'));
    const fresh = el(
      'button', 'px-6 py-3 rounded font-bold text-base transition-transform hover:scale-105 active:scale-95 bg-white/10 border border-white/15',
      btnRow, 'New World',
    );
    fresh.addEventListener('click', () => {
      const s = String(Math.floor(Math.random() * 99999999));
      this.seedInput.value = s;
      this.cb.onPlay(s, true, this.nameInput.value.trim() || 'Steve');
    });

    // controls: keyboard/mouse + gamepad + touch, in a scrollable block
    this.deviceHintEl = el(
      'div', 'text-[11px] text-white/45 mt-2 px-6 font-semibold tracking-wide',
      this.startOverlay,
    );
    const controlsWrap = el(
      'div', 'grid grid-cols-1 sm:grid-cols-3 gap-x-6 gap-y-2 max-w-3xl mt-3 px-6 text-xs max-h-[38vh] overflow-y-auto pointer-events-auto',
      this.startOverlay,
    );
    this.controlsColumn(controlsWrap, 'Keyboard & Mouse', CONTROLS);
    this.controlsColumn(controlsWrap, 'Gamepad', GAMEPAD_CONTROLS);
    this.controlsColumn(controlsWrap, 'Touch', TOUCH_CONTROLS);
    el(
      'div', 'text-[11px] text-white/35 mt-2 px-6 text-center',
      this.startOverlay, 'Progress auto-saves per seed · controls switch automatically between mouse, touch and controller',
    );

    /* ---------------- pause overlay ---------------- */
    this.pauseOverlay = el(
      'div',
      'absolute inset-0 pointer-events-auto hidden flex-col items-center justify-center gap-4 bg-black/55 backdrop-blur-[2px] text-white',
      this.root,
    );
    el('h2', 'text-3xl font-black tracking-widest', this.pauseOverlay, 'PAUSED');
    const pbtns = el('div', 'flex flex-col gap-2 w-64', this.pauseOverlay);
    const resume = el(
      'button', 'px-6 py-3 rounded font-bold tracking-wide transition-transform hover:scale-[1.03] active:scale-95',
      pbtns, 'Resume',
    );
    resume.style.cssText += 'background:linear-gradient(#6fbf44,#4e9630);box-shadow:0 3px 0 #2f6420';
    resume.addEventListener('click', () => this.cb.onResume());
    this.muteBtn = el(
      'button', 'px-6 py-2.5 rounded font-semibold bg-white/10 border border-white/15 hover:bg-white/20 transition-colors',
      pbtns, 'Sound: On',
    );
    this.muteBtn.addEventListener('click', () => this.cb.onToggleMute());
    const rdRow = el('div', 'flex items-center justify-between gap-3 px-2', pbtns);
    el('span', 'text-sm text-white/70', rdRow, 'Render distance');
    const rdCtl = el('div', 'flex items-center gap-2', rdRow);
    const rdMinus = el('button', 'w-8 h-8 rounded bg-white/10 hover:bg-white/20 font-bold', rdCtl, '−');
    const rdPlus = el('button', 'w-8 h-8 rounded bg-white/10 hover:bg-white/20 font-bold', rdCtl, '+');
    rdMinus.addEventListener('click', () => this.cb.onSetRenderDist(-1));
    rdPlus.addEventListener('click', () => this.cb.onSetRenderDist(1));
    const pcontrols = el(
      'div', 'grid grid-cols-1 sm:grid-cols-3 gap-x-6 gap-y-2 max-w-3xl mt-3 px-6 text-[11px] max-h-[34vh] overflow-y-auto pointer-events-auto',
      this.pauseOverlay,
    );
    this.controlsColumn(pcontrols, 'Keyboard & Mouse', CONTROLS);
    this.controlsColumn(pcontrols, 'Gamepad', GAMEPAD_CONTROLS);
    this.controlsColumn(pcontrols, 'Touch', TOUCH_CONTROLS);

    /* ---------------- inventory / crafting screen ---------------- */
    this.invOverlay = el(
      'div',
      'absolute inset-0 pointer-events-auto hidden items-center justify-center bg-black/45 text-white',
      this.root,
    );
    const invPanel = el('div', 'relative flex flex-col gap-3 p-4 rounded-lg', this.invOverlay);
    invPanel.style.cssText += 'background:rgba(18,16,14,0.92);border:2px solid rgba(120,110,100,0.7);box-shadow:0 12px 48px rgba(0,0,0,0.6)';
    this.invTitleEl = el('div', 'text-xs uppercase tracking-widest text-white/60', invPanel, 'Inventory');
    const craftRow = el('div', 'flex items-center gap-3', invPanel);
    this.craftGridEl = el('div', 'grid gap-1', craftRow);
    const arrow = el('div', 'text-2xl text-white/50 px-1', craftRow, '→');
    arrow.style.cssText += '';
    const resultWrap = el('div', 'relative w-12 h-12 rounded-sm cursor-pointer', craftRow);
    resultWrap.style.cssText += 'background:rgba(255,255,255,0.08);border:2px solid rgba(160,150,120,0.8)';
    this.craftResultCanvas = el('canvas', 'absolute inset-0 m-auto pixelated', resultWrap);
    this.craftResultCanvas.width = 40; this.craftResultCanvas.height = 40;
    this.craftResultCanvas.style.width = '40px'; this.craftResultCanvas.style.height = '40px';
    const resultCount = el('span', 'absolute bottom-0 right-0.5 text-xs font-bold', resultWrap);
    resultCount.style.textShadow = '1px 1px 0 #000';
    resultWrap.addEventListener('mousedown', (e) => {
      e.preventDefault();
      this.cb.onCraftTake(e.shiftKey);
      this.invDirty = true;
    });
    this.invGridEl = el('div', 'flex flex-col gap-1 mt-1', invPanel);
    // hotbar mirror row (part of invGridEl, appended in renderInventory)

    // cursor stack ghost
    this.cursorEl = el('div', 'absolute pointer-events-none hidden', invPanel);
    this.cursorCanvas = el('canvas', 'pixelated', this.cursorEl);
    this.cursorCanvas.width = 40; this.cursorCanvas.height = 40;
    this.cursorCanvas.style.width = '40px'; this.cursorCanvas.style.height = '40px';
    this.cursorEl.style.zIndex = '10';

    /* ---------------- chat ---------------- */
    this.chatRoot = el('div', 'absolute bottom-24 left-4 w-[26rem] max-w-[70vw] hidden flex-col gap-1', this.root);
    this.chatLog = el('div', 'flex flex-col gap-0.5 text-[13px]', this.chatRoot);
    this.chatInputWrap = el('div', 'hidden mt-1 pointer-events-auto', this.chatRoot);
    this.chatInput = el(
      'input',
      'w-full px-3 py-2 rounded bg-black/70 border border-white/25 text-white text-sm outline-none focus:border-white/60',
      this.chatInputWrap,
    );
    this.chatInput.maxLength = 120;
    this.chatInput.placeholder = 'Message… (Enter to send, Esc to cancel)';
    this.chatInput.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        const t = this.chatInput.value.trim();
        this.chatInput.value = '';
        this.closeChat();
        if (t) this.cb.onChatSend(t);
      } else if (e.key === 'Escape') {
        this.chatInput.value = '';
        this.closeChat();
      }
    });

    /* ---------------- death screen ---------------- */
    this.deathOverlay = el(
      'div',
      'absolute inset-0 pointer-events-auto hidden flex-col items-center justify-center gap-6 text-white',
      this.root,
    );
    this.deathOverlay.style.cssText += 'background:rgba(120,10,10,0.55);backdrop-filter:blur(2px)';
    el('h2', 'text-5xl font-black tracking-widest', this.deathOverlay, 'YOU DIED!');
    const resp = el(
      'button',
      'px-8 py-3 rounded font-bold text-base transition-transform hover:scale-105 active:scale-95',
      this.deathOverlay, 'Respawn',
    );
    resp.style.cssText += 'background:linear-gradient(#6fbf44,#4e9630);box-shadow:0 4px 0 #2f6420';
    resp.addEventListener('click', () => this.cb.onRespawn());

    /* ---------------- status chip ---------------- */
    this.statusChip = el(
      'div',
      'absolute top-2 right-2 px-2.5 py-1 rounded text-[11px] font-semibold text-white hidden',
      this.root,
    );
    this.statusChip.style.cssText += 'background:rgba(0,0,0,0.5);border:1px solid rgba(255,255,255,0.2)';

    /* ---------------- touch controls ---------------- */
    this.touchRoot = el('div', 'absolute inset-0 hidden', this.root);
    // joystick
    const joyBase = el('div', 'absolute bottom-24 left-6 w-32 h-32 rounded-full pointer-events-auto', this.touchRoot);
    joyBase.style.cssText += 'background:rgba(255,255,255,0.08);border:2px solid rgba(255,255,255,0.25)';
    this.joyThumb = el('div', 'absolute w-14 h-14 rounded-full bg-white/30 border border-white/40', joyBase);
    this.joyThumb.style.cssText += 'left:36px;top:36px';
    const joyHandler = (e: TouchEvent) => {
      e.preventDefault();
      const t = e.touches[0];
      const r = joyBase.getBoundingClientRect();
      if (!t) return;
      let dx = t.clientX - (r.left + r.width / 2);
      let dy = t.clientY - (r.top + r.height / 2);
      const max = r.width / 2;
      const len = Math.hypot(dx, dy);
      this.touch.sprint = len >= max * 0.97; // stick pinned to the edge = sprint
      if (len > max) { dx = (dx / len) * max; dy = (dy / len) * max; }
      this.joyThumb.style.transform = `translate(${dx}px,${dy}px)`;
      this.touch.moveX = dx / max;
      this.touch.moveY = -dy / max;
    };
    joyBase.addEventListener('touchstart', joyHandler, { passive: false });
    joyBase.addEventListener('touchmove', joyHandler, { passive: false });
    const joyReset = () => {
      this.joyThumb.style.transform = 'translate(0,0)';
      this.touch.moveX = 0; this.touch.moveY = 0;
      this.touch.sprint = false;
    };
    joyBase.addEventListener('touchend', joyReset);
    joyBase.addEventListener('touchcancel', joyReset);

    // buttons
    const mkBtn = (label: string, bottom: string, right: string, size = 'w-16 h-16'): HTMLButtonElement => {
      const b = el('button', `absolute ${bottom} ${right} ${size} rounded-full pointer-events-auto text-white text-[11px] font-bold`, this.touchRoot, label);
      b.style.cssText += 'background:rgba(255,255,255,0.14);border:2px solid rgba(255,255,255,0.3)';
      return b;
    };
    const jumpBtn = mkBtn('JUMP', 'bottom-40', 'right-6', 'w-20 h-20');
    jumpBtn.addEventListener('touchstart', (e) => { e.preventDefault(); this.touch.jump = true; }, { passive: false });
    jumpBtn.addEventListener('touchend', () => { this.touch.jump = false; });
    const flyBtn = mkBtn('FLY', 'bottom-28', 'right-28');
    flyBtn.addEventListener('touchstart', (e) => { e.preventDefault(); this.touch.flyReq++; }, { passive: false });
    this.modeBtn = mkBtn('⛏ MINE', 'bottom-24', 'right-[13rem]');
    this.modeBtn.addEventListener('touchstart', (e) => {
      e.preventDefault();
      this.touch.mode = this.touch.mode === 'mine' ? 'build' : 'mine';
      this.modeBtn.textContent = this.touch.mode === 'mine' ? '⛏ MINE' : '🧱 BUILD';
    }, { passive: false });
    // sneak: toggle (also descends while flying)
    this.sneakBtn = mkBtn('SNEAK', 'bottom-24', 'right-6', 'w-16 h-16');
    this.sneakBtn.addEventListener('touchstart', (e) => {
      e.preventDefault();
      this.touch.sneak = !this.touch.sneak;
      this.sneakBtn.style.background = this.touch.sneak ? 'rgba(140,180,255,0.45)' : 'rgba(255,255,255,0.14)';
      this.sneakBtn.style.borderColor = this.touch.sneak ? 'rgba(180,210,255,0.8)' : 'rgba(255,255,255,0.3)';
    }, { passive: false });

    // small top-right buttons: menu / inventory / chat / drop
    const topRow = el('div', 'absolute top-12 right-2 flex gap-1.5 pointer-events-auto', this.touchRoot);
    const mkTopBtn = (label: string, onClick: () => void): HTMLButtonElement => {
      const b = el('button', 'px-2.5 h-9 rounded-lg text-white text-[11px] font-bold', topRow, label);
      b.style.cssText += 'background:rgba(10,10,14,0.55);border:2px solid rgba(255,255,255,0.3)';
      b.addEventListener('touchstart', (e) => { e.preventDefault(); onClick(); }, { passive: false });
      return b;
    };
    mkTopBtn('MENU', () => { this.touch.pauseReq++; });
    mkTopBtn('INV', () => { this.touch.invReq++; });
    mkTopBtn('CHAT', () => { this.touch.chatReq++; });
    mkTopBtn('DROP', () => { this.touch.dropReq++; });

    /* controller-connected chip (under the status chip) */
    this.gpChip = el(
      'div',
      'absolute top-11 right-2 px-2.5 py-1 rounded text-[11px] font-semibold text-white hidden',
      this.root,
    );
    this.gpChip.style.cssText += 'background:rgba(0,0,0,0.5);border:1px solid rgba(255,255,255,0.2)';
  }

  private modeBtn: HTMLButtonElement;
  private sneakBtn: HTMLButtonElement;
  private gpChip: HTMLDivElement;

  private keySpan(k: string, parent?: HTMLElement): HTMLSpanElement {
    const s = el('span', 'font-mono font-semibold text-white/80', parent, k);
    return s;
  }

  /** one titled column of control hints */
  private controlsColumn(parent: HTMLElement, title: string, rows: [string, string][]): void {
    const col = el('div', 'flex flex-col gap-0.5 min-w-0', parent);
    el('div', 'text-[10px] uppercase tracking-widest text-white/40 mb-1', col, title);
    for (const [k, v] of rows) {
      const row = el('div', 'flex justify-between gap-4 border-b border-white/5 py-0.5', col);
      this.keySpan(k, row);
      el('span', 'text-white/50 text-right', row, v);
    }
  }

  /** set when the user clicks a hotbar slot */
  onSlotClick: ((i: number) => void) | null = null;
  /** inventory-screen slot interactions (wired by the engine) */
  onSlotShift: ((list: 'slots' | 'craft', i: number) => void) | null = null;
  onSlotRClick: ((list: 'slots' | 'craft', i: number) => void) | null = null;

  toast(msg: string): void {
    this.toastEl.textContent = msg;
    this.toastEl.style.opacity = '1';
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => { this.toastEl.style.opacity = '0'; }, 1600);
  }

  setDebug(lines: string[] | null): void {
    if (lines === null) {
      this.debugEl.classList.add('hidden');
    } else {
      this.debugEl.classList.remove('hidden');
      this.debugEl.textContent = lines.join('\n');
    }
  }

  setUnderwater(u: boolean): void {
    this.underwaterEl.classList.toggle('hidden', !u);
  }

  showStart(seed: number): void {
    this.seedInput.value = String(seed);
    this.startOverlay.style.display = 'flex';
    this.pauseOverlay.classList.add('hidden');
    this.pauseOverlay.classList.remove('flex');
    this.setPlayingUI(false);
    this.touchRoot.classList.add('hidden');
  }

  hideOverlays(): void {
    this.startOverlay.style.display = 'none';
    this.pauseOverlay.classList.add('hidden');
    this.pauseOverlay.classList.remove('flex');
  }

  showPause(muted: boolean): void {
    this.pauseOverlay.classList.remove('hidden');
    this.pauseOverlay.classList.add('flex');
    this.setMuteLabel(muted);
  }

  hidePause(): void {
    this.pauseOverlay.classList.add('hidden');
    this.pauseOverlay.classList.remove('flex');
  }

  setMuteLabel(muted: boolean): void {
    this.muteBtn.textContent = muted ? 'Sound: Off' : 'Sound: On';
  }

  showTouch(v: boolean): void {
    this.touchRoot.classList.toggle('hidden', !v);
  }

  /** persistent controller indicator under the online/offline chip */
  setGamepad(name: string | null): void {
    this.gpChip.textContent = name ? `🎮 ${name}` : '';
    this.gpChip.classList.toggle('hidden', !name);
  }

  /** footer hint on the start screen describing the detected input scheme */
  setDeviceHint(text: string): void {
    if (this.deviceHintEl) this.deviceHintEl.textContent = text;
  }

  private deviceHintEl: HTMLDivElement | null = null;

  get isTouchVisible(): boolean {
    return !this.touchRoot.classList.contains('hidden');
  }

  renderHotbar(inv: Inventory, atlas: TextureAtlas): void {
    for (let i = 0; i < this.slots.length; i++) {
      const sel = i === inv.selected;
      this.slots[i].style.borderColor = sel ? '#ffffff' : 'rgba(120,120,130,0.55)';
      this.slots[i].style.transform = sel ? 'scale(1.12)' : 'scale(1)';
      this.slots[i].style.zIndex = sel ? '1' : '0';
      this.drawStack(this.slotCanvases[i], inv.slots[i], atlas);
    }
    // selected-item name toast
    const held = inv.held;
    const id = held?.id ?? null;
    if (id !== this.lastHeldId) {
      this.lastHeldId = id;
      if (id) {
        this.itemNameEl.textContent = itemDef(id)?.name ?? id;
        this.itemNameEl.style.opacity = '1';
        window.clearTimeout(this.itemNameTimer);
        this.itemNameTimer = window.setTimeout(() => { this.itemNameEl.style.opacity = '0'; }, 1400);
      }
    }
  }

  private drawStack(canvas: HTMLCanvasElement, s: Stack | null, atlas: TextureAtlas): void {
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!s) return;
    const def = itemDef(s.id);
    const S = canvas.width;
    if (def?.block !== undefined) {
      const b = BLOCKS[def.block];
      if (b.cross) {
        ctx.drawImage(atlas.shadedTile(b.tiles[0], 1), S * 0.12, S * 0.12, S * 0.76, S * 0.76);
      } else {
        const top = atlas.shadedTile(b.tiles[0], 1);
        const left = atlas.shadedTile(b.tiles[1], 0.78);
        const right = atlas.shadedTile(b.tiles[1], 0.58);
        ctx.setTransform(S / 32, S / 64, -S / 32, S / 64, S / 2, 0);
        ctx.drawImage(top, 0, 0);
        ctx.setTransform(S / 32, S / 64, 0, S / 32, 0, S / 4);
        ctx.drawImage(left, 0, 0);
        ctx.setTransform(S / 32, -S / 64, 0, S / 32, S / 2, S / 2);
        ctx.drawImage(right, 0, 0);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
      }
    } else {
      ctx.drawImage(itemIcon(s.id), S * 0.12, S * 0.12, S * 0.76, S * 0.76);
    }
  }

  /* ---------------- hearts ---------------- */

  renderHearts(hp: number, max: number): void {
    const ctx = this.heartsCanvas.getContext('2d')!;
    ctx.clearRect(0, 0, this.heartsCanvas.width, this.heartsCanvas.height);
    const hearts = max / 2;
    const heartW = 14;
    for (let i = 0; i < hearts; i++) {
      const x0 = i * (heartW + 6);
      const full = hp >= (i + 1) * 2;
      const half = !full && hp === i * 2 + 1;
      this.drawHeart(ctx, x0, full ? 1 : half ? 0.5 : 0);
    }
  }

  private drawHeart(ctx: CanvasRenderingContext2D, x0: number, fill: number): void {
    // 11x10 pixel heart outline
    const O = '#2a0a0a', R = '#e03434', D = '#a01818', W = '#ffffff';
    const shape: [number, number, number, number][] = [
      [1, 0, 3, 1], [6, 0, 3, 1],
      [0, 1, 10, 3],
      [0, 3, 10, 4],
      [1, 6, 8, 2],
      [2, 8, 6, 1],
      [4, 9, 2, 1],
    ];
    ctx.fillStyle = O;
    for (const [x, y, w, h] of shape) ctx.fillRect(x0 + x, y + 2, w, h);
    if (fill > 0) {
      ctx.fillStyle = R;
      for (const [x, y, w, h] of shape.slice(1)) {
        const cols = fill === 0.5 ? Math.ceil(w / 2) : w;
        ctx.fillRect(x0 + x, y + 2, cols, h);
      }
      if (fill === 1) {
        ctx.fillStyle = W;
        ctx.fillRect(x0 + 2, 3, 2, 2);
        ctx.fillStyle = D;
        ctx.fillRect(x0 + 7, 6, 2, 2);
      }
    }
  }

  /* ---------------- inventory / crafting screens ---------------- */

  get uiOpen(): boolean {
    return !this.invOverlay.classList.contains('hidden');
  }

  get invMode(): 2 | 3 {
    return this.craftMode;
  }

  get chatOpen(): boolean {
    return !this.chatInputWrap.classList.contains('hidden');
  }

  openInventory(mode: 2 | 3): void {
    this.craftMode = mode;
    this.invTitleEl.textContent = mode === 3 ? 'Crafting Table' : 'Inventory';
    this.invOverlay.classList.remove('hidden');
    this.invOverlay.classList.add('flex');
    this.invDirty = true;
  }

  closeInventory(): void {
    this.invOverlay.classList.add('hidden');
    this.invOverlay.classList.remove('flex');
    this.cursorEl.classList.add('hidden');
  }

  markInventoryDirty(): void {
    this.invDirty = true;
  }

  /** rebuild slot DOM when the mode changes; redraw canvases when dirty */
  renderInventory(inv: Inventory, atlas: TextureAtlas): void {
    if (!this.uiOpen) return;
    if (this.slotMap.length === 0 || this.renderedMode !== this.craftMode) {
      this.buildInventoryDom(inv, atlas);
      this.renderedMode = this.craftMode;
    }
    if (!this.invDirty) return;
    this.invDirty = false;
    // redraw all registered slot canvases + counts
    for (const slot of this.slotMap) {
      const list = slot.list === 'craft' ? inv.craft : inv.slots;
      this.drawStack(slot.canvas, list[slot.index], atlas);
      const s = list[slot.index];
      slot.count.textContent = s && s.n > 1 ? String(s.n) : '';
    }
    // craft result
    const recipe = matchRecipe(inv, this.craftMode);
    this.craftResultStack = recipe ? recipe.result : null;
    const rctx = this.craftResultCanvas.getContext('2d')!;
    rctx.clearRect(0, 0, 40, 40);
    if (recipe) this.drawStack(this.craftResultCanvas, recipe.result, atlas);
    // cursor ghost
    if (inv.cursor) {
      this.cursorEl.classList.remove('hidden');
      this.drawStack(this.cursorCanvas, inv.cursor, atlas);
    } else {
      this.cursorEl.classList.add('hidden');
    }
  }

  private renderedMode: 2 | 3 = 2;

  private buildInventoryDom(inv: Inventory, atlas: TextureAtlas): void {
    this.slotMap = [];
    this.invGridEl.innerHTML = '';
    this.craftGridEl.innerHTML = '';
    const mkSlot = (
      parent: HTMLElement, list: 'slots' | 'craft', index: number,
    ): void => {
      const slot = el('div', 'relative w-11 h-11 rounded-sm cursor-pointer', parent);
      slot.style.cssText += 'background:rgba(255,255,255,0.07);border:2px solid rgba(110,100,90,0.6)';
      const c = el('canvas', 'absolute inset-0 m-auto pixelated', slot);
      c.width = 40; c.height = 40;
      c.style.width = '40px'; c.style.height = '40px';
      const count = el('span', 'absolute bottom-0 right-0.5 text-xs font-bold', slot);
      count.style.textShadow = '1px 1px 0 #000';
      slot.addEventListener('mousedown', (e) => {
        e.preventDefault();
        if (e.shiftKey) this.cb.onSlotShift?.(list, index);
        else if (e.button === 2) this.cb.onSlotRClick?.(list, index);
        else this.cb.onSlotClick?.(list, index);
        this.invDirty = true;
      });
      slot.addEventListener('contextmenu', (e) => e.preventDefault());
      slot.addEventListener('mousemove', (e) => {
        const list2 = list === 'craft' ? inv.craft : inv.slots;
        const s = list2[index];
        slot.title = s ? (itemDef(s.id)?.name ?? s.id) : '';
      });
      this.slotMap.push({ el: slot, list, index, canvas: c, count });
    };

    // craft grid: 2x2 (cells 0,1,3,4) or 3x3 (cells 0..8)
    const n = this.craftMode;
    this.craftGridEl.style.gridTemplateColumns = `repeat(${n}, minmax(0, 1fr))`;
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        mkSlot(this.craftGridEl, 'craft', y * 3 + x);
      }
    }

    // main storage 27 (3 rows of 9) — indices 9..35
    for (let row = 0; row < 3; row++) {
      const rowEl = el('div', 'grid grid-cols-9 gap-1', this.invGridEl);
      for (let col = 0; col < 9; col++) mkSlot(rowEl, 'slots', 9 + row * 9 + col);
    }
    // separator
    el('div', 'h-2', this.invGridEl);
    // hotbar row — indices 0..8
    const hb = el('div', 'grid grid-cols-9 gap-1', this.invGridEl);
    for (let i = 0; i < 9; i++) mkSlot(hb, 'slots', i);

    // cursor follows mouse inside the panel
    const panel = this.invOverlay.firstElementChild as HTMLElement;
    panel.onmousemove = (e) => {
      const r = panel.getBoundingClientRect();
      this.cursorEl.style.left = `${e.clientX - r.left - 20}px`;
      this.cursorEl.style.top = `${e.clientY - r.top - 20}px`;
    };
  }

  /* ---------------- chat ---------------- */

  openChat(): void {
    this.chatRoot.classList.remove('hidden');
    this.chatRoot.classList.add('flex');
    this.chatInputWrap.classList.remove('hidden');
    this.chatInput.focus();
  }

  closeChat(): void {
    this.chatInputWrap.classList.add('hidden');
    this.chatInput.blur();
  }

  hideChat(): void {
    this.closeChat();
    this.chatRoot.classList.add('hidden');
    this.chatRoot.classList.remove('flex');
  }

  addChat(name: string, text: string, system = false): void {
    const row = el('div', 'px-2 py-0.5 rounded bg-black/45 text-white w-fit max-w-full break-words', this.chatLog);
    if (system) {
      row.style.color = '#f8d878';
      row.textContent = text;
    } else {
      const n = el('span', 'font-bold', row, name);
      n.style.color = `hsl(${(name.length * 47) % 360} 60% 65%)`;
      el('span', '', row, ': ' + text);
    }
    row.style.textShadow = '1px 1px 0 rgba(0,0,0,0.8)';
    while (this.chatLog.children.length > 8) this.chatLog.removeChild(this.chatLog.firstChild!);
    row.style.opacity = '1';
    window.setTimeout(() => {
      row.style.transition = 'opacity 1s';
      row.style.opacity = '0';
      window.setTimeout(() => row.remove(), 1100);
    }, 9000);
  }

  /* ---------------- death screen ---------------- */

  showDeath(v: boolean): void {
    this.deathOverlay.classList.toggle('hidden', !v);
    this.deathOverlay.classList.toggle('flex', v);
  }

  /* ---------------- status ---------------- */

  setStatus(text: string, online: boolean): void {
    this.statusChip.textContent = text;
    this.statusChip.classList.remove('hidden');
    this.statusChip.style.borderColor = online ? 'rgba(120,220,120,0.6)' : 'rgba(255,150,120,0.5)';
    this.statusChip.style.color = online ? '#a8e8a0' : '#f0c0a0';
  }

  setPlayingUI(playing: boolean): void {
    this.crosshair.classList.toggle('hidden', !playing);
    this.hotbarEl.classList.toggle('hidden', !playing);
    const hw = this.heartsCanvas.parentElement!;
    hw.classList.toggle('hidden', !playing);
    if (!playing) {
      this.closeInventory();
      this.hideChat();
      this.showDeath(false);
    }
  }
}
