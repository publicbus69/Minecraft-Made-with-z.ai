/* Game engine: rendering, input, interaction, main loop. */
import * as THREE from 'three';
import { BLOCKS, Block, isSolid } from './blocks';
import { TextureAtlas } from './atlas';
import { World } from './world';
import { Player, createInputState } from './player';
import { raycastVoxel, type RayHit } from './raycast';
import { Sky } from './sky';
import { Sfx, type SoundMat } from './sfx';
import { Hud } from './hud';
import { hashString } from './noise';
import { Inventory } from './inventory';
import { ITEMS, itemDef, itemIcon, stack, attackDamage, toolSpeed, blockDropItem, type Stack } from './items';
import { matchRecipe, consumeCraft } from './crafting';
import { MobManager, type MobHostContext } from './mobs';
import { DropManager } from './drops';
import { MpClient, type MpEdits } from './mp';

const PHYSICS_STEP = 1 / 120;
const REACH = 5.5;
const MOUSE_SENS = 0.0022;

/* ------------------------------------------------------------------ */
/* particles                                                           */
/* ------------------------------------------------------------------ */

class Particles {
  readonly points: THREE.Points;
  private readonly MAX = 240;
  private pos: Float32Array;
  private vel: Float32Array;
  private life: Float32Array;
  private cursor = 0;
  private geo: THREE.BufferGeometry;

  constructor(scene: THREE.Scene) {
    this.pos = new Float32Array(this.MAX * 3).fill(-9999);
    this.vel = new Float32Array(this.MAX * 3);
    this.life = new Float32Array(this.MAX);
    const colors = new Float32Array(this.MAX * 3);
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const mat = new THREE.PointsMaterial({ size: 0.13, vertexColors: true, sizeAttenuation: true });
    this.points = new THREE.Points(this.geo, mat);
    this.points.frustumCulled = false;
    scene.add(this.points);
  }

  burst(x: number, y: number, z: number, hex: string, n = 22): void {
    const c = new THREE.Color(hex);
    const colAttr = this.geo.getAttribute('color') as THREE.BufferAttribute;
    for (let i = 0; i < n; i++) {
      const j = this.cursor = (this.cursor + 1) % this.MAX;
      this.pos[j * 3] = x + 0.15 + Math.random() * 0.7;
      this.pos[j * 3 + 1] = y + 0.15 + Math.random() * 0.7;
      this.pos[j * 3 + 2] = z + 0.15 + Math.random() * 0.7;
      this.vel[j * 3] = (Math.random() - 0.5) * 3.4;
      this.vel[j * 3 + 1] = 1.5 + Math.random() * 3.2;
      this.vel[j * 3 + 2] = (Math.random() - 0.5) * 3.4;
      this.life[j] = 0.5 + Math.random() * 0.45;
      colAttr.setXYZ(j, c.r, c.g, c.b);
    }
    colAttr.needsUpdate = true;
  }

  update(dt: number): void {
    let any = false;
    for (let i = 0; i < this.MAX; i++) {
      if (this.life[i] <= 0) continue;
      any = true;
      this.life[i] -= dt;
      this.vel[i * 3 + 1] -= 19 * dt;
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      if (this.life[i] <= 0) this.pos[i * 3 + 1] = -9999;
    }
    if (any) (this.geo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
  }
}

/* ------------------------------------------------------------------ */
/* game                                                                */
/* ------------------------------------------------------------------ */

type GameState = 'start' | 'playing' | 'paused';

export class Game {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private heldScene = new THREE.Scene();
  private heldCam: THREE.PerspectiveCamera;
  private heldGroup = new THREE.Group();
  private heldMat: THREE.MeshBasicMaterial;

  private atlas = new TextureAtlas();
  private sfx = new Sfx();
  private hud: Hud;
  private world: World | null = null;
  private player: Player | null = null;
  private sky: Sky;
  private particles: Particles;

  private input = createInputState();
  private keys = new Set<string>();
  private state: GameState = 'start';
  private mouseLeft = false;
  private mouseRight = false;
  private placeCooldown = 0;
  private mineTarget: string | null = null;
  private mineProgress = 0;
  private digSoundTimer = 0;
  private swingT = 1; // 1 = idle
  private bobPhase = 0;
  private bobAmt = 0;
  private stepDist = 0;
  private lastW = 0;
  private lastSpace = 0;
  private sprintLatch = false;
  private touchFlySeen = 0;
  private touchLookId = -1;
  private touchLookX = 0;
  private touchLookY = 0;
  private touchStartX = 0;
  private touchStartY = 0;
  private touchStartTime = 0;
  private touchMoving = false;
  private touchHoldMining = false;

  private inv = new Inventory();
  private mobs: MobManager | null = null;
  private drops: DropManager | null = null;
  private mp: MpClient;
  private playerName = 'Steve';
  private attackCd = 0;
  private eatCd = 0;
  private hpShown = -1;
  private hurtFlash = 0;
  private deathHandled = false;
  private mobSyncTimer = 0;
  private timeSyncTimer = 0;
  private nextDropId = 1;

  private outline: THREE.LineSegments;
  private crackMesh: THREE.Mesh;
  private crackMats: THREE.MeshBasicMaterial[] = [];

  private raf = 0;
  private lastT = 0;
  private acc = 0;
  private fps = 60;
  private saveTimer = 0;
  private debugOn = false;
  private seed = 0;
  private seedText = '';
  private disposed = false;
  private tmpV = new THREE.Vector3();
  private tmpV2 = new THREE.Vector3();
  private boundListeners: (() => void)[] = [];

  constructor(container: HTMLElement) {
    this.container = container;

    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);
    this.renderer.autoClear = false;
    this.renderer.domElement.style.cssText += 'display:block;width:100%;height:100%;touch-action:none;outline:none';
    container.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(75, 1, 0.08, 1200);
    this.camera.rotation.order = 'YXZ';
    this.heldCam = new THREE.PerspectiveCamera(55, 1, 0.05, 10);
    this.heldScene.add(this.heldGroup);
    this.heldMat = new THREE.MeshBasicMaterial({ map: this.atlas.texture, alphaTest: 0.5, fog: false });

    this.sky = new Sky(this.scene, 12345, 6 * 16);
    this.particles = new Particles(this.scene);

    // block outline
    const og = new THREE.EdgesGeometry(new THREE.BoxGeometry(1.002, 1.002, 1.002));
    this.outline = new THREE.LineSegments(og, new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.6 }));
    this.outline.visible = false;
    this.scene.add(this.outline);

    // crack overlay
    for (const t of this.atlas.crackTextures) {
      this.crackMats.push(new THREE.MeshBasicMaterial({
        map: t, transparent: true, depthWrite: false,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      }));
    }
    this.crackMesh = new THREE.Mesh(new THREE.BoxGeometry(1.004, 1.004, 1.004), this.crackMats[0]);
    this.crackMesh.visible = false;
    this.scene.add(this.crackMesh);

    this.hud = new Hud(container, {
      onPlay: (seed, fresh, name) => this.startWorld(seed, fresh, name),
      onResume: () => this.resume(),
      onSetRenderDist: (d) => this.changeRenderDist(d),
      onToggleMute: () => this.toggleMute(),
      onToggleInventory: () => this.toggleInventory(),
      onCraftTake: (all) => this.craftTake(all),
      onChatSend: (text) => this.sendChat(text),
      onRespawn: () => this.onRespawnClicked(),
      onSlotClick: (list, i) => this.slotClick(list, i),
      onSlotRClick: (list, i) => this.slotClick(list, i, true),
      onSlotShift: (list, i) => this.slotShift(list, i),
    });
    this.hud.onSlotClick = (i) => { this.inv.selected = i; this.hud.renderHotbar(this.inv, this.atlas); this.updateHeldMesh(); };
    this.hud.showStart(Math.floor(Math.random() * 99999999));

    // multiplayer client
    this.mp = new MpClient({
      onJoined: (info) => this.onMpJoined(info),
      onPlayerJoin: (id, name) => {
        this.hud.addChat('', `${name} joined the game`, true);
        this.hud.setStatus(`Online ${this.mp.remotePlayers.size + 1}`, true);
      },
      onPlayerLeave: (id) => {
        const rp = this.mp.remotePlayers.get(id);
        if (rp) this.hud.addChat('', `${rp.name} left the game`, true);
        this.hud.setStatus(`Online ${this.mp.remotePlayers.size + 1}`, this.mp.connected);
      },
      onBlock: (x, y, z, id) => {
        this.world?.setBlock(x, y, z, id);
      },
      onChat: (name, text) => this.hud.addChat(name, text),
      onMobs: (states) => { if (!this.isMobHost()) this.mobs?.applySnapshot(states); },
      onDrop: (d) => {
        if (!this.drops) return;
        const drop = this.drops.spawn(stack(d.item, d.n), d.x, d.y, d.z, d.id);
        drop.netX = d.x; drop.netY = d.y; drop.netZ = d.z;
      },
      onPickup: (id) => {
        const d = this.drops?.byId(id);
        if (d) this.drops!.remove(d);
      },
      onDamage: (dmg, kx, kz) => this.damageLocalPlayer(dmg, kx, kz),
      onHostChange: () => {
        this.hud.addChat('', this.mp.isHost() ? 'You are now the host' : 'Host changed', true);
      },
      onTime: (t) => { if (this.sky) this.sky.timeOfDay = t; },
      onStatus: (connected) => {
        this.hud.setStatus(connected ? `Online ${this.mp.remotePlayers.size + 1}` : 'Offline', connected);
      },
    });
    this.mp.setScene(this.scene);

    // dev/testing handle
    (window as unknown as { __game?: Game }).__game = this;

    this.bindEvents();
    this.resize();
    this.lastT = performance.now();
    const loop = (t: number) => {
      if (this.disposed) return;
      this.raf = requestAnimationFrame(loop);
      this.frame(t);
    };
    this.raf = requestAnimationFrame(loop);
  }

  /* ------------------------- world lifecycle ------------------------- */

  private worldStarting = false;

  private startWorld(seedText: string, fresh: boolean, name: string): void {
    if (this.worldStarting) return;
    this.worldStarting = true;
    this.playerName = (name || 'Steve').slice(0, 16);
    const s = seedText || String(Math.floor(Math.random() * 99999999));
    this.sfx.init();
    this.sfx.click();
    this.hud.toast('Joining world…');
    // try multiplayer join with a short timeout; fall back to offline play
    const edits = !fresh && this.world ? this.editsToMp() : {};
    this.pendingSeed = s;
    this.pendingFresh = fresh;
    let settled = false;
    this.mpJoinTimer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      this.mp.disconnect();
      this.beginWorld(s, fresh, null);
    }, 2000);
    this.mp.setJoinHandler(() => {
      if (settled) return;
      settled = true;
      window.clearTimeout(this.mpJoinTimer);
      this.beginWorld(this.mp.pendingSeed ?? s, fresh, this.mp.joinInfo);
    });
    this.mp.connect(this.playerName, s, edits);
  }

  private mpJoinTimer = 0;
  private pendingSeed = '';
  private pendingFresh = false;

  private editsToMp(): MpEdits {
    const out: MpEdits = {};
    if (!this.world) return out;
    for (const [k, m] of this.world.edits) {
      out[k] = Array.from(m);
    }
    return out;
  }

  private onMpJoined(info: {
    id: string; seed: string | null; edits: MpEdits; time: number | null;
    players: { id: string; name: string }[]; hostId: string;
    mobs: import('./mobs').MobState[];
    drops: { id: number; item: string; n: number; x: number; y: number; z: number }[];
  }): void {
    this.mp.joinInfo = info;
    this.mp.pendingSeed = info.seed ?? this.pendingSeed;
    this.mp.fireJoin();
  }

  private beginWorld(seedText: string, fresh: boolean, mpInfo: typeof this.mp.joinInfo): void {
    const s = seedText || String(Math.floor(Math.random() * 99999999));
    this.seed = hashString(s);
    this.seedText = s;
    const online = !!mpInfo;

    // tear down previous world
    if (this.world) {
      this.world.dispose();
      this.scene.remove(this.world.group);
      this.world = null;
    }
    this.mobs?.reset();
    this.drops?.reset();

    const world = new World(this.scene, this.atlas, this.seed);
    this.world = world;
    this.player = new Player(world);
    this.mobs = new MobManager(this.scene, world);
    this.drops = new DropManager(this.scene, this.atlas);
    this.nextDropId = 1;
    this.deathHandled = false;
    this.hpShown = -1;

    // multiplayer: apply the authoritative edits before any chunk generates
    if (mpInfo && mpInfo.edits) {
      for (const [k, arr] of Object.entries(mpInfo.edits)) {
        world.edits.set(k, new Map(arr));
      }
    }

    let restored = false;
    if (!fresh && !mpInfo) {
      const save = world.load();
      if (save) {
        const p = this.player;
        p.pos.set(save.player.x, save.player.y, save.player.z);
        p.yaw = save.player.yaw;
        p.pitch = save.player.pitch;
        p.flying = save.player.flying;
        p.health = Math.max(1, Math.min(20, save.hp));
        this.sky.timeOfDay = save.time ?? 0.08;
        this.inv.slots.fill(null);
        for (let i = 0; i < 9; i++) this.inv.slots[i] = save.hotbar[i] ?? null;
        for (let i = 0; i < 27; i++) this.inv.slots[9 + i] = save.main[i] ?? null;
        this.inv.selected = save.selected;
        restored = true;
      }
    }
    if (!restored) {
      this.inv.slots.fill(null);
      // starter kit
      this.inv.add('block:' + Block.Grass, 64);
      this.inv.add('block:' + Block.Stone, 64);
      this.inv.add('block:' + Block.Dirt, 64);
      this.inv.add('block:' + Block.Cobblestone, 64);
      this.inv.add('block:' + Block.Planks, 64);
      this.inv.add('block:' + Block.Log, 64);
      this.inv.add('block:' + Block.Glass, 64);
      this.inv.add('block:' + Block.Glowstone, 64);
      this.inv.add('block:' + Block.CraftingTable, 1);
      if (mpInfo && mpInfo.time != null) this.sky.timeOfDay = mpInfo.time;
      else this.sky.timeOfDay = 0.08;
      this.placeAtSpawn(world.gen.findSpawn());
    } else {
      // restored save: synchronously generate the area around the saved
      // position so there is collision-ready ground on the very first frame
      const p = this.player;
      const pcx = Math.floor(p.pos.x) >> 4, pcz = Math.floor(p.pos.z) >> 4;
      for (let dz = -2; dz <= 2; dz++) {
        for (let dx = -2; dx <= 2; dx++) world.ensureData(pcx + dx, pcz + dz);
      }
      p.vel.set(0, 0, 0);
      p.depenetrate();
    }

    // remote players' drops (joined mid-session)
    if (mpInfo) {
      for (const d of mpInfo.drops) {
        const drop = this.drops!.spawn(stack(d.item, d.n), d.x, d.y, d.z, d.id);
        drop.netX = d.x; drop.netY = d.y; drop.netZ = d.z;
      }
    }

    // mesh the immediate area synchronously so the world is visible immediately
    const pcx0 = Math.floor(this.player.pos.x) >> 4, pcz0 = Math.floor(this.player.pos.z) >> 4;
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const c = world.getChunk(pcx0 + dx, pcz0 + dz);
        if (c) world.meshChunk(c);
      }
    }

    this.state = 'playing';
    this.acc = 0;
    this.worldStarting = false;
    this.hud.hideOverlays();
    this.hud.setPlayingUI(true);
    this.hud.renderHotbar(this.inv, this.atlas);
    this.hud.renderHearts(this.player.health, this.player.maxHealth);
    this.hud.setStatus(online ? `Online ${this.mp.remotePlayers.size + 1}` : 'Offline', online);
    this.updateHeldMesh();
    this.hud.showTouch(this.isTouch());
    this.hud.toast(online ? `Joined multiplayer world — seed ${s}` : restored ? `World restored (seed ${s})` : `New world — seed ${s}`);
    if (online) this.hud.addChat('', 'Multiplayer connected — say hi with T', true);
    this.requestLock();
  }

  /**
   * Teleport the player to a spawn point safely: synchronously generate the
   * 3x3 chunks around it (so collision data exists on the same frame), place
   * the player, nudge up out of any tree/wall column, then depenetrate.
   */
  private placeAtSpawn(sp: { x: number; y: number; z: number }): void {
    const world = this.world;
    const p = this.player;
    if (!world || !p) return;
    const pcx = Math.floor(sp.x) >> 4, pcz = Math.floor(sp.z) >> 4;
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) world.ensureData(pcx + dx, pcz + dz);
    }
    p.pos.set(sp.x, sp.y, sp.z);
    p.vel.set(0, 0, 0);
    // nudge upward out of any solid column (e.g. a tree at the spawn point)
    let guard = 0;
    while (
      guard++ < 48 &&
      (world.solidAt(Math.floor(p.pos.x), Math.floor(p.pos.y), Math.floor(p.pos.z)) ||
        world.solidAt(Math.floor(p.pos.x), Math.floor(p.pos.y + 1), Math.floor(p.pos.z)))
    ) {
      p.pos.y += 1;
    }
    p.depenetrate();
  }

  /* ------------------------- survival systems ------------------------- */

  private isMobHost(): boolean {
    return !this.mp.connected || this.mp.isHost();
  }

  private buildMobContext(): MobHostContext {
    const p = this.player!;
    const players: { id: string; x: number; y: number; z: number }[] = [
      { id: 'local', x: p.pos.x, y: p.pos.y, z: p.pos.z },
    ];
    for (const rp of this.mp.remotePlayers.values()) {
      players.push({ id: rp.id, x: rp.x, y: rp.y, z: rp.z });
    }
    return {
      isHost: this.isMobHost(),
      players,
      daylight: this.sky.daylight,
      damageLocal: (dmg, kx, kz): boolean => this.damageLocalPlayer(dmg, kx, kz),
      damageRemote: (clientId, dmg, kx, kz) => this.mp.sendDamage(clientId, dmg, kx, kz),
      blocksChanged: (list) => {
        for (const b of list) this.mp.sendBlock(b.x, b.y, b.z, b.id);
      },
      dropLoot: (items, x, y, z) => {
        for (const it of items) {
          const d = this.drops!.spawn(stack(it.item, it.n), x, y, z);
          this.mp.sendDrop({ id: this.nextDropId++, item: d.stack.id, n: d.stack.n, x: +d.body.x.toFixed(2), y: +d.body.y.toFixed(2), z: +d.body.z.toFixed(2) });
        }
      },
      burst: (x, y, z, hex, n) => this.particles.burst(x, y, z, hex, n),
      sendMobHit: (id, dmg, kx, kz) => this.mp.sendHit(id, dmg, kx, kz),
      onMobsChanged: () => { /* snapshot tick covers it */ },
      sfxZombie: () => this.sfx.zombie(),
      sfxAnimal: (t) => { if (t === 'sheep') this.sfx.sheep(); else this.sfx.pig(); },
      sfxHit: () => this.sfx.hitFlesh(),
      sfxBoom: () => this.sfx.boom(),
    };
  }

  private damageLocalPlayer(dmg: number, kx: number, kz: number): boolean {
    const p = this.player;
    if (!p || p.dead) return false;
    if (p.hurt(dmg, kx, kz)) {
      this.sfx.hurtOuch();
      this.hurtFlash = 0.5;
      return true;
    }
    return false;
  }

  private handleDeath(): void {
    const p = this.player!;
    this.deathHandled = true;
    // scatter the whole inventory where the player died
    for (let i = 0; i < this.inv.slots.length; i++) {
      const s = this.inv.slots[i];
      if (!s) continue;
      const d = this.drops!.spawn({ ...s }, p.pos.x + (Math.random() - 0.5), p.pos.y + 0.6, p.pos.z + (Math.random() - 0.5));
      this.mp.sendDrop({ id: this.nextDropId++, item: d.stack.id, n: d.stack.n, x: +d.body.x.toFixed(2), y: +d.body.y.toFixed(2), z: +d.body.z.toFixed(2) });
      this.inv.slots[i] = null;
    }
    this.inv.unloadCraft();
    this.hud.renderHotbar(this.inv, this.atlas);
    this.updateHeldMesh();
    this.hud.closeInventory();
    this.hud.showDeath(true);
    document.exitPointerLock?.();
    this.hud.addChat('', `${this.playerName} died`, true);
  }

  private onRespawnClicked(): void {
    const p = this.player;
    const w = this.world;
    if (!p || !w) return;
    this.hud.showDeath(false);
    this.deathHandled = false;
    p.respawnAt(p.pos.x, p.pos.y, p.pos.z);
    this.placeAtSpawn(w.gen.findSpawn());
    this.hud.renderHearts(p.health, p.maxHealth);
    this.requestLock();
  }

  /* ------------------------- inventory UI ------------------------- */

  private toggleInventory(): void {
    if (this.state !== 'playing' || !this.player || this.player.dead) return;
    if (this.hud.uiOpen) {
      this.closeInventory();
    } else {
      this.keys.clear();
      this.mouseLeft = this.mouseRight = false;
      this.hud.openInventory(2);
      document.exitPointerLock?.();
    }
  }

  private openTable(): void {
    if (this.state !== 'playing' || !this.player || this.player.dead) return;
    this.keys.clear();
    this.mouseLeft = this.mouseRight = false;
    this.hud.openInventory(3);
    document.exitPointerLock?.();
  }

  private closeInventory(): void {
    if (!this.hud.uiOpen) return;
    const left = this.inv.unloadCraft();
    if (left > 0) this.dropStackAtPlayer(stack('stick', left));
    this.hud.closeInventory();
    this.hud.renderHotbar(this.inv, this.atlas);
    this.updateHeldMesh();
    this.requestLock();
  }

  private dropStackAtPlayer(s: Stack): void {
    const p = this.player!;
    const d = this.drops!.spawn(s, p.pos.x, p.pos.y + 1.2, p.pos.z);
    d.pickupDelay = 1.2;
    const sin = Math.sin(p.yaw), cos = Math.cos(p.yaw);
    d.body.vx = -sin * 4; d.body.vz = -cos * 4; d.body.vy = 3;
    this.mp.sendDrop({ id: this.nextDropId++, item: d.stack.id, n: d.stack.n, x: +d.body.x.toFixed(2), y: +d.body.y.toFixed(2), z: +d.body.z.toFixed(2) });
  }

  private dropOneHeld(): void {
    const s = this.inv.held;
    if (!s) return;
    this.dropStackAtPlayer(stack(s.id, 1));
    s.n -= 1;
    if (s.n <= 0) this.inv.slots[this.inv.selected] = null;
    this.hud.renderHotbar(this.inv, this.atlas);
    this.hud.markInventoryDirty();
    this.updateHeldMesh();
  }

  private slotClick(list: 'slots' | 'craft', i: number, right = false): void {
    const target = list === 'craft' ? this.inv.craft : this.inv.slots;
    if (right) this.inv.rclick(target, i);
    else this.inv.click(target, i);
    this.sfx.click();
    this.hud.markInventoryDirty();
    this.hud.renderHotbar(this.inv, this.atlas);
    this.updateHeldMesh();
  }

  private slotShift(list: 'slots' | 'craft', i: number): void {
    if (list === 'craft') {
      this.inv.shiftClick(this.inv.craft, i, true);
    } else {
      this.inv.shiftClick(this.inv.slots, i);
    }
    this.hud.markInventoryDirty();
    this.hud.renderHotbar(this.inv, this.atlas);
    this.updateHeldMesh();
  }

  private craftTake(all: boolean): void {
    const size = this.hud.invMode;
    let guard = 0;
    do {
      const recipe = matchRecipe(this.inv, size);
      if (!recipe) break;
      if (this.inv.add(recipe.result.id, recipe.result.n) > 0) break; // inventory full
      consumeCraft(this.inv, size);
      if (!all) break;
      guard++;
    } while (guard < 64);
    this.sfx.pop();
    this.hud.markInventoryDirty();
    this.hud.renderHotbar(this.inv, this.atlas);
    this.updateHeldMesh();
  }

  private sendChat(text: string): void {
    if (this.mp.connected) this.mp.sendChat(text);
    else this.hud.addChat(this.playerName, text);
  }

  private isTouch(): boolean {
    return (
      'ontouchstart' in window ||
      navigator.maxTouchPoints > 0 ||
      (window.matchMedia && window.matchMedia('(pointer: coarse)').matches)
    );
  }

  private requestLock(): void {
    if (this.isTouch()) return;
    try {
      const p = this.renderer.domElement.requestPointerLock() as unknown as Promise<void> | undefined;
      if (p && typeof p.catch === 'function') p.catch(() => { /* cooldown — user can click again */ });
    } catch { /* unsupported */ }
  }

  private pause(): void {
    if (this.state !== 'playing') return;
    // death screen owns the UI — don't stack the pause overlay on top of it
    if (this.player && this.player.health <= 0) return;
    this.state = 'paused';
    this.mouseLeft = this.mouseRight = false;
    this.touchHoldMining = false;
    this.save();
    this.hud.showPause(this.sfx.muted);
  }

  private resume(): void {
    if (this.state !== 'paused') return;
    this.state = 'playing';
    this.hud.hidePause();
    this.requestLock();
  }

  private save(): void {
    if (!this.world || !this.player) return;
    const p = this.player;
    this.world.save(
      { x: p.pos.x, y: p.pos.y, z: p.pos.z, yaw: p.yaw, pitch: p.pitch, flying: p.flying },
      this.sky.timeOfDay,
      { hotbar: this.inv.slots.slice(0, 9), main: this.inv.slots.slice(9), hp: p.health, selected: this.inv.selected },
    );
  }

  private toggleMute(): void {
    this.sfx.setMuted(!this.sfx.muted);
    this.hud.setMuteLabel(this.sfx.muted);
    this.hud.toast(this.sfx.muted ? 'Sound off' : 'Sound on');
  }

  private changeRenderDist(delta: number): void {
    if (!this.world) return;
    const d = Math.min(10, Math.max(3, this.world.renderRadius + delta));
    if (d === this.world.renderRadius) return;
    this.world.renderRadius = d;
    this.world.forceQueueRebuild();
    this.sky.setViewDist(d * 16);
    this.hud.toast(`Render distance: ${d} chunks`);
  }

  /* ------------------------- events ------------------------- */

  private on<E extends Event>(target: EventTarget, type: string, fn: (e: E) => void, opts?: AddEventListenerOptions): void {
    const l = fn as EventListener;
    target.addEventListener(type, l, opts);
    this.boundListeners.push(() => target.removeEventListener(type, l, opts));
  }

  private bindEvents(): void {
    this.on(window, 'keydown', (e: KeyboardEvent) => {
      if (this.state === 'start') return;
      if (e.code === 'F3') { e.preventDefault(); this.debugOn = !this.debugOn; this.hud.setDebug(this.debugOn ? [] : null); return; }
      if (e.repeat) return;
      if (e.code === 'KeyE') { e.preventDefault(); this.toggleInventory(); return; }
      if (e.code === 'KeyT' && this.state === 'playing' && !this.hud.uiOpen) {
        e.preventDefault();
        this.hud.openChat();
        return;
      }
      if (e.code === 'KeyQ' && this.state === 'playing' && !this.hud.uiOpen && !this.hud.chatOpen) {
        this.dropOneHeld();
        return;
      }
      if (e.code === 'Escape' && this.hud.uiOpen) {
        this.closeInventory();
        return;
      }
      if (this.hud.uiOpen || this.hud.chatOpen) return; // no game input behind UI
      this.keys.add(e.code);
      const now = performance.now();
      switch (e.code) {
        case 'Space':
          e.preventDefault();
          if (now - this.lastSpace < 300) { this.toggleFly(); this.lastSpace = 0; }
          else this.lastSpace = now;
          break;
        case 'KeyF': this.toggleFly(); break;
        case 'KeyW':
          if (now - this.lastW < 280) this.sprintLatch = true;
          this.lastW = now;
          break;
        case 'KeyM': this.toggleMute(); break;
        case 'KeyR':
          if (this.world && this.player && !this.player.dead) {
            this.placeAtSpawn(this.world.gen.findSpawn());
            this.hud.toast('Teleported to spawn');
          }
          break;
        case 'BracketLeft': this.changeRenderDist(-1); break;
        case 'BracketRight': this.changeRenderDist(1); break;
        default:
          if (/^Digit[1-9]$/.test(e.code)) {
            this.inv.selected = parseInt(e.code.slice(5), 10) - 1;
            this.hud.renderHotbar(this.inv, this.atlas);
            this.updateHeldMesh();
          }
      }
    });
    this.on(window, 'keyup', (e: KeyboardEvent) => {
      this.keys.delete(e.code);
      if (e.code === 'KeyW') this.sprintLatch = false;
    });
    this.on(window, 'blur', () => { this.keys.clear(); this.mouseLeft = false; this.mouseRight = false; });

    this.on(window, 'resize', () => this.resize());

    const canvas = this.renderer.domElement;
    this.on(canvas, 'contextmenu', (e: MouseEvent) => e.preventDefault());
    this.on(canvas, 'mousedown', (e: MouseEvent) => {
      if (this.state !== 'playing') return;
      this.sfx.init();
      if (!document.pointerLockElement && !this.isTouch()) { this.requestLock(); return; }
      if (this.hud.uiOpen || this.hud.chatOpen) return;
      if (e.button === 0) { this.mouseLeft = true; if (!this.tryAttack()) this.swing(); }
      else if (e.button === 2) { this.mouseRight = true; this.placeCooldown = 0; }
      else if (e.button === 1) { e.preventDefault(); this.pickBlock(); }
    });
    this.on(window, 'mouseup', (e: MouseEvent) => {
      if (e.button === 0) { this.mouseLeft = false; this.mineTarget = null; this.mineProgress = 0; }
      if (e.button === 2) this.mouseRight = false;
    });
    this.on(window, 'mousemove', (e: MouseEvent) => {
      if (this.state !== 'playing' || !document.pointerLockElement || !this.player) return;
      if (this.hud.uiOpen) return;
      this.player.yaw -= e.movementX * MOUSE_SENS;
      this.player.pitch -= e.movementY * MOUSE_SENS;
      const lim = Math.PI / 2 - 0.01;
      this.player.pitch = Math.max(-lim, Math.min(lim, this.player.pitch));
    });
    this.on(canvas, 'wheel', (e: WheelEvent) => {
      if (this.state !== 'playing' || this.hud.uiOpen) return;
      e.preventDefault();
      this.inv.selected = (this.inv.selected + (e.deltaY > 0 ? 1 : -1) + 9) % 9;
      this.hud.renderHotbar(this.inv, this.atlas);
      this.updateHeldMesh();
    }, { passive: false });

    this.on(document, 'pointerlockchange', () => {
      if (!document.pointerLockElement && this.state === 'playing' && !this.isTouch() && !this.hud.uiOpen) this.pause();
    });

    /* touch look + tap/hold */
    this.on(canvas, 'touchstart', (e: TouchEvent) => {
      if (this.state !== 'playing') return;
      this.sfx.init();
      const t = e.changedTouches[0];
      if (!t) return;
      const rect = canvas.getBoundingClientRect();
      const fx = t.clientX - rect.left;
      if (fx < rect.width * 0.42 && t.clientY - rect.top > rect.height * 0.4) return; // joystick zone
      this.touchLookId = t.identifier;
      this.touchLookX = t.clientX; this.touchLookY = t.clientY;
      this.touchStartX = t.clientX; this.touchStartY = t.clientY;
      this.touchStartTime = performance.now();
      this.touchMoving = false;
      this.touchHoldMining = false;
    }, { passive: true });
    this.on(canvas, 'touchmove', (e: TouchEvent) => {
      if (this.state !== 'playing' || !this.player) return;
      for (const t of Array.from(e.changedTouches)) {
        if (t.identifier !== this.touchLookId) continue;
        const dx = t.clientX - this.touchLookX;
        const dy = t.clientY - this.touchLookY;
        this.touchLookX = t.clientX; this.touchLookY = t.clientY;
        if (Math.hypot(t.clientX - this.touchStartX, t.clientY - this.touchStartY) > 14) this.touchMoving = true;
        this.player.yaw -= dx * 0.0052;
        this.player.pitch -= dy * 0.0052;
        const lim = Math.PI / 2 - 0.01;
        this.player.pitch = Math.max(-lim, Math.min(lim, this.player.pitch));
      }
      e.preventDefault();
    }, { passive: false });
    const touchEnd = (e: TouchEvent) => {
      for (const t of Array.from(e.changedTouches)) {
        if (t.identifier !== this.touchLookId) continue;
        const dur = performance.now() - this.touchStartTime;
        if (!this.touchMoving && dur < 250 && this.player && this.world) {
          // tap: instant action
          const hit = this.castRay();
          if (hit) {
            if (this.hud.touch.mode === 'mine') this.breakBlockInstant(hit);
            else this.placeAt(hit);
          }
        }
        this.touchHoldMining = false;
        this.touchLookId = -1;
      }
    };
    this.on(canvas, 'touchend', touchEnd);
    this.on(canvas, 'touchcancel', touchEnd);

    this.on(window, 'pagehide', () => this.save());
    this.on(document, 'visibilitychange', () => {
      if (document.hidden) { this.save(); if (this.state === 'playing' && !this.isTouch()) this.pause(); }
    });
  }

  private toggleFly(): void {
    if (!this.player) return;
    this.player.flying = !this.player.flying;
    this.player.vel.y = 0;
    this.hud.toast(this.player.flying ? 'Flying — Space up · Shift down' : 'Flying off');
  }

  private resize(): void {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.heldCam.aspect = w / h;
    this.heldCam.updateProjectionMatrix();
  }

  /* ------------------------- interaction ------------------------- */

  private castRay(): RayHit | null {
    if (!this.player) return null;
    const eye = this.player.eyePosition(this.tmpV);
    const dir = this.camera.getWorldDirection(this.tmpV2);
    return raycastVoxel(this.world!, eye.x, eye.y, eye.z, dir.x, dir.y, dir.z, REACH);
  }

  private swing(): void {
    this.swingT = 0;
  }

  private breakBlockInstant(hit: RayHit): void {
    const def = BLOCKS[hit.block];
    if (!def || !isFinite(def.hardness)) return;
    this.world!.setBlock(hit.x, hit.y, hit.z, Block.Air);
    this.mp.sendBlock(hit.x, hit.y, hit.z, Block.Air);
    this.particles.burst(hit.x, hit.y, hit.z, def.color);
    this.sfx.breakBlock(def.sound as SoundMat);
    this.swing();
    // drop the mined item as a pickup entity
    const dropId = blockDropItem(hit.block);
    if (dropId) {
      const d = this.drops!.spawn(stack(dropId, 1), hit.x + 0.5, hit.y + 0.35, hit.z + 0.5);
      d.pickupDelay = 0.35;
      this.mp.sendDrop({ id: this.nextDropId++, item: dropId, n: 1, x: +(hit.x + 0.5).toFixed(2), y: +(hit.y + 0.35).toFixed(2), z: +(hit.z + 0.5).toFixed(2) });
    }
  }

  private placeAt(hit: RayHit): void {
    // interactables first
    if (hit.block === Block.CraftingTable) { this.openTable(); return; }
    const heldStack = this.inv.held;
    if (!heldStack) return;
    const item = itemDef(heldStack.id);
    if (!item) return;
    // food: eating needs no target
    if (item.kind === 'food') { this.tryEat(); return; }
    if (item.block === undefined) return;
    const def = BLOCKS[item.block];
    const tx = hit.x + hit.nx, ty = hit.y + hit.ny, tz = hit.z + hit.nz;
    const cur = this.world!.getBlock(tx, ty, tz);
    const replaceable = cur === Block.Air || cur === Block.Water || cur === Block.TallGrass ||
      cur === Block.FlowerRed || cur === Block.FlowerYellow;
    if (!replaceable) return;
    if (def.solid && this.player!.intersectsBlock(tx, ty, tz)) return;
    if (def.cross && !isSolid(this.world!.getBlock(tx, ty - 1, tz))) return;
    this.world!.setBlock(tx, ty, tz, item.block);
    this.mp.sendBlock(tx, ty, tz, item.block);
    this.inv.consumeHeld();
    this.hud.renderHotbar(this.inv, this.atlas);
    this.hud.markInventoryDirty();
    this.sfx.place(def.sound as SoundMat);
    this.swing();
  }

  private tryEat(): void {
    if (this.eatCd > 0) return;
    const s = this.inv.held;
    const item = s ? itemDef(s.id) : undefined;
    if (!item || item.kind !== 'food' || !item.heal) return;
    if (!this.player!.heal(item.heal)) return;
    this.inv.consumeHeld();
    this.eatCd = 1.4;
    this.sfx.eat();
    this.swing();
    this.hud.renderHotbar(this.inv, this.atlas);
    this.hud.markInventoryDirty();
    this.hud.renderHearts(this.player!.health, this.player!.maxHealth);
  }

  /** left-click attack: mobs first, mining otherwise */
  private tryAttack(): boolean {
    if (!this.player || !this.mobs || this.player.dead || this.attackCd > 0) return false;
    const eye = this.player.eyePosition(this.tmpV);
    const dir = this.camera.getWorldDirection(this.tmpV2);
    const mob = this.mobs.raycast(eye.x, eye.y, eye.z, dir.x, dir.y, dir.z, 3.4);
    if (!mob) return false;
    this.attackCd = itemDef(this.inv.held?.id ?? '')?.tool === 'sword' ? 0.5 : 0.42;
    const dmg = attackDamage(itemDef(this.inv.held?.id ?? ''));
    const kl = Math.hypot(dir.x, dir.z) || 1;
    const kx = dir.x / kl, kz = dir.z / kl;
    this.sfx.hitFlesh();
    this.particles.burst(mob.body.x, mob.body.y + mob.body.h * 0.6, mob.body.z, '#c03030', 10);
    if (this.isMobHost()) {
      this.mobs.applyHit(mob.id, dmg, kx, kz, this.buildMobContext());
    } else {
      this.mp.sendHit(mob.id, dmg, kx, kz);
    }
    return true;
  }

  private pickBlock(): void {
    const hit = this.castRay();
    if (!hit) return;
    const dropId = blockDropItem(hit.block) ?? 'block:' + hit.block;
    if (!ITEMS[dropId]) return;
    const idx = this.inv.slots.findIndex((s) => s?.id === dropId);
    if (idx >= 0) this.inv.selected = idx;
    else {
      this.inv.slots[this.inv.selected] = stack(dropId, 64);
      this.updateHeldMesh();
    }
    this.hud.renderHotbar(this.inv, this.atlas);
    this.hud.markInventoryDirty();
    this.sfx.pop();
    this.hud.toast(ITEMS[dropId].name);
  }

  private updateMining(dt: number): void {
    if (!this.world) return;
    const hit = this.castRay();

    if (hit) {
      this.outline.position.set(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5);
      this.outline.visible = true;
    } else {
      this.outline.visible = false;
    }

    const wantMine = (this.mouseLeft || this.touchHoldMining) && hit && !this.player!.dead;
    if (wantMine && hit) {
      const def = BLOCKS[hit.block];
      const key = `${hit.x},${hit.y},${hit.z}`;
      if (!isFinite(def.hardness)) {
        this.mineTarget = null; this.mineProgress = 0;
      } else {
        if (this.mineTarget !== key) { this.mineTarget = key; this.mineProgress = 0; }
        const tool = itemDef(this.inv.held?.id ?? '');
        const mult = tool?.tool && tool.tool === def.tool ? toolSpeed(tool) : 1;
        this.mineProgress += (dt * mult) / def.hardness;
        this.digSoundTimer -= dt;
        if (this.digSoundTimer <= 0) {
          this.sfx.dig(def.sound as SoundMat);
          this.digSoundTimer = 0.22;
          this.swing();
        }
        if (this.mineProgress >= 1) {
          this.breakBlockInstant(hit);
          this.mineTarget = null;
          this.mineProgress = 0;
        }
      }
    } else {
      this.mineTarget = null;
      this.mineProgress = 0;
    }

    // crack overlay
    if (this.mineTarget && this.mineProgress > 0.03) {
      const [x, y, z] = this.mineTarget.split(',').map(Number);
      this.crackMesh.position.set(x + 0.5, y + 0.5, z + 0.5);
      this.crackMesh.material = this.crackMats[Math.min(4, Math.floor(this.mineProgress * 5))];
      this.crackMesh.visible = true;
    } else {
      this.crackMesh.visible = false;
    }

    // placing / eating / interacting
    this.placeCooldown -= dt;
    this.eatCd -= dt;
    if (this.mouseRight && this.placeCooldown <= 0 && hit) {
      this.placeAt(hit);
      this.placeCooldown = 0.24;
    } else if (this.mouseRight && this.placeCooldown <= 0 && !hit) {
      // eating works without a target
      const item = this.inv.held ? itemDef(this.inv.held.id) : undefined;
      if (item?.kind === 'food') { this.tryEat(); this.placeCooldown = 0.3; }
    }
  }

  /* ------------------------- held block ------------------------- */

  private updateHeldMesh(): void {
    this.heldGroup.clear();
    const held = this.inv.held;
    if (!held) return;
    const item = itemDef(held.id);
    if (!item) return;
    const mat = this.heldMat;
    if (item.block === undefined) {
      // tool / material / food: flat pixel-art sprite
      const c = document.createElement('canvas');
      c.width = 16; c.height = 16;
      const cctx = c.getContext('2d')!;
      cctx.imageSmoothingEnabled = false;
      cctx.drawImage(itemIcon(held.id), 0, 0);
      const tex = new THREE.CanvasTexture(c);
      tex.magFilter = THREE.NearestFilter;
      tex.colorSpace = THREE.SRGBColorSpace;
      const g = new THREE.PlaneGeometry(1, 1);
      const m1 = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: tex, transparent: true, alphaTest: 0.4, side: THREE.DoubleSide, fog: false }));
      m1.rotation.z = -0.6;
      m1.rotation.y = 0.5;
      m1.scale.setScalar(0.85);
      this.heldGroup.add(m1);
      return;
    }
    const def = BLOCKS[item.block];
    if (def.cross) {
      const g = new THREE.PlaneGeometry(1, 1);
      const rect = this.atlas.uv(def.tiles[0]);
      const uv = g.getAttribute('uv') as THREE.BufferAttribute;
      uv.setXY(0, rect.u0, rect.v1); uv.setXY(1, rect.u1, rect.v1);
      uv.setXY(2, rect.u0, rect.v0); uv.setXY(3, rect.u1, rect.v0);
      const m1 = new THREE.Mesh(g, mat);
      const m2 = new THREE.Mesh(g, mat);
      m2.rotation.y = Math.PI / 2;
      const grp = new THREE.Group();
      grp.add(m1, m2);
      grp.rotation.y = Math.PI / 4;
      grp.scale.setScalar(0.62);
      this.heldGroup.add(grp);
    } else {
      const g = new THREE.BoxGeometry(1, 1, 1);
      const uv = g.getAttribute('uv') as THREE.BufferAttribute;
      const faceTile = [def.tiles[1], def.tiles[1], def.tiles[0], def.tiles[2], def.tiles[1], def.tiles[1]];
      for (let f = 0; f < 6; f++) {
        const r = this.atlas.uv(faceTile[f]);
        const o = f * 4;
        uv.setXY(o, r.u0, r.v1); uv.setXY(o + 1, r.u1, r.v1);
        uv.setXY(o + 2, r.u0, r.v0); uv.setXY(o + 3, r.u1, r.v0);
      }
      const m = new THREE.Mesh(g, mat);
      m.scale.setScalar(0.58);
      m.rotation.y = Math.PI / 5;
      this.heldGroup.add(m);
    }
    this.heldGroup.position.set(0.88, -0.58, -1.5);
    this.heldGroup.rotation.set(0.12, -0.35, 0);
  }

  /* ------------------------- main loop ------------------------- */

  private frame(t: number): void {
    const dt = Math.min(0.1, (t - this.lastT) / 1000);
    this.lastT = t;
    this.fps = this.fps * 0.95 + (1 / Math.max(dt, 1e-4)) * 0.05;

    const playing = this.state === 'playing';
    const simRunning = playing || this.mp.connected; // MP: world keeps simulating when the pause menu shows
    const player = this.player;
    const world = this.world;

    if (simRunning && player && world) {
      // gather input
      const k = this.keys;
      this.input.forward = k.has('KeyW') || k.has('ArrowUp');
      this.input.back = k.has('KeyS') || k.has('ArrowDown');
      this.input.left = k.has('KeyA') || k.has('ArrowLeft');
      this.input.right = k.has('KeyD') || k.has('ArrowRight');
      this.input.jump = k.has('Space') || this.hud.touch.jump;
      this.input.sneak = k.has('ShiftLeft') || k.has('ShiftRight');
      this.input.sprint = this.sprintLatch;
      this.input.analogX = this.hud.touch.moveX;
      this.input.analogY = this.hud.touch.moveY;
      if (this.hud.touch.flyReq !== this.touchFlySeen) {
        this.touchFlySeen = this.hud.touch.flyReq;
        this.toggleFly();
      }
      if (playing) {
        // touch hold-to-mine
        if (this.touchLookId !== -1 && !this.touchMoving && performance.now() - this.touchStartTime > 320) {
          if (this.hud.touch.mode === 'mine') { this.touchHoldMining = true; this.mouseRight = false; }
        }
      }

      // physics (fixed step). Always runs: unloaded chunks are solid to the
      // player (World.solidAt), so there is no void to noclip into even when
      // outrunning the chunk streaming frontier.
      if (playing && !player.dead) {
        this.acc = Math.min(this.acc + dt, 0.1);
        let steps = 0;
        while (this.acc >= PHYSICS_STEP && steps < 10) {
          player.update(PHYSICS_STEP, this.input);
          this.acc -= PHYSICS_STEP;
          steps++;
        }
        if (steps >= 10) this.acc = 0; // drop backlog instead of bursting catch-up steps
      }

      if (player.pos.y < -24) {
        this.placeAtSpawn(world.gen.findSpawn());
        this.hud.toast('Whoops — fell out of the world');
      }

      // death
      if (player.dead && !this.deathHandled) this.handleDeath();

      // mobs (host simulates, clients render snapshots)
      if (this.mobs) {
        try {
          const host = this.isMobHost();
          if (host) {
            const ctx = this.buildMobContext();
            const snapshot = this.mobs.updateHost(dt, ctx);
            this.mobSyncTimer -= dt;
            if (this.mp.connected && this.mobSyncTimer <= 0) {
              this.mobSyncTimer = 0.1;
              this.mp.sendMobs(snapshot);
            }
          }
          this.mobs.render(dt, this.camera.position, host);
        } catch (e) {
          console.warn('mob update error:', e);
        }
      }

      // item drops + pickup
      if (this.drops && !player.dead) {
        try {
          const collected = this.drops.update(
            dt, world, player.pos.x, player.pos.y, player.pos.z,
            (s) => this.inv.add(s.id, s.n) === 0,
            (id) => this.mp.sendPickup(id),
          );
          if (collected.length > 0) {
            this.sfx.pop();
            this.hud.renderHotbar(this.inv, this.atlas);
            this.hud.markInventoryDirty();
            this.updateHeldMesh();
          }
        } catch (e) {
          console.warn('drop update error:', e);
        }
      }

      // multiplayer: local state out, remote players in
      this.mp.sendPos(player.pos.x, player.pos.y, player.pos.z, player.yaw, player.pitch, player.flying, player.horizSpeed > 0.6);
      this.mp.flush(t);
      this.mp.render(dt, this.camera.position);
      this.timeSyncTimer -= dt;
      if (this.mp.connected && this.mp.isHost() && this.timeSyncTimer <= 0) {
        this.timeSyncTimer = 3;
        this.mp.sendTime(this.sky.timeOfDay);
      }

      // hearts + hurt flash
      if (player.health !== this.hpShown) {
        this.hpShown = player.health;
        this.hud.renderHearts(player.health, player.maxHealth);
      }
      if (this.hurtFlash > 0) this.hurtFlash = Math.max(0, this.hurtFlash - dt);
      this.attackCd = Math.max(0, this.attackCd - dt);

      if (playing) {
        // footsteps
        if (player.onGround && player.horizSpeed > 1.2) {
          this.stepDist += player.horizSpeed * dt;
          if (this.stepDist > 2.1) {
            this.stepDist = 0;
            const under = world.getBlock(Math.floor(player.pos.x), Math.floor(player.pos.y - 0.4), Math.floor(player.pos.z));
            if (under) this.sfx.step(BLOCKS[under].sound as SoundMat);
          }
        }
      }

      // camera
      const eye = player.eyePosition(this.tmpV);
      this.camera.position.copy(eye);
      this.bobAmt += ((player.onGround && player.horizSpeed > 0.8 ? 1 : 0) - this.bobAmt) * Math.min(1, dt * 8);
      this.bobPhase += player.horizSpeed * dt * 1.85;
      if (this.bobAmt > 0.01) {
        this.camera.position.y -= Math.abs(Math.sin(this.bobPhase)) * 0.055 * this.bobAmt;
        this.camera.rotation.set(
          player.pitch, player.yaw,
          Math.sin(this.bobPhase) * 0.012 * this.bobAmt,
        );
      } else {
        this.camera.rotation.set(player.pitch, player.yaw, 0);
      }
      const targetFov = 75 + (player.sprinting ? 8 : 0) + (player.flying && player.sprinting ? 5 : 0) - (player.headInWater ? 4 : 0);
      if (Math.abs(this.camera.fov - targetFov) > 0.05) {
        this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 9);
        this.camera.updateProjectionMatrix();
      }

      if (playing) {
        // interaction
        this.updateMining(dt);
        this.hud.renderInventory(this.inv, this.atlas);
      }

      // streaming + sky
      world.update(player.pos.x, player.pos.z);
      world.animateWater(this.sky.elapsed);

      const underwater = player.headInWater;
      this.sky.update(dt, this.camera.position, underwater);
      world.setDaylight(this.sky.daylight);
      this.heldMat.color.setScalar(Math.min(1, this.sky.daylight + 0.12));
      this.hud.setUnderwater(underwater);

      // swing + held bob
      if (this.swingT < 1) this.swingT = Math.min(1, this.swingT + dt / 0.24);
      const sw = Math.sin(this.swingT * Math.PI);
      this.heldGroup.position.y = -0.58 + Math.sin(this.bobPhase * 2) * 0.02 * this.bobAmt - sw * 0.18;
      this.heldGroup.position.x = 0.88 + Math.cos(this.bobPhase) * 0.015 * this.bobAmt;
      this.heldGroup.rotation.x = 0.12 - sw * 1.0;
      this.heldGroup.rotation.z = -sw * 0.35;

      this.particles.update(dt);

      // autosave
      this.saveTimer += dt;
      if (this.saveTimer > 12) {
        this.saveTimer = 0;
        if (world.editsDirty) this.save();
      }

      // debug
      if (this.debugOn) {
        const p = player.pos;
        const biome = world.gen.biomeAt(Math.floor(p.x), Math.floor(p.z), world.gen.heightAt(Math.floor(p.x), Math.floor(p.z)));
        const info = this.renderer.info.render;
        this.hud.setDebug([
          `Voxelcraft — seed ${this.seedText} (id ${this.seed})`,
          `FPS ${this.fps.toFixed(0)} | tris ${(info.triangles / 1000).toFixed(0)}k | calls ${info.calls}`,
          `XYZ ${p.x.toFixed(1)} / ${p.y.toFixed(1)} / ${p.z.toFixed(1)}`,
          `Chunk ${Math.floor(p.x) >> 4}, ${Math.floor(p.z) >> 4} | loaded ${world.loadedCount()} | pending mesh ${world.pendingMeshCount()}`,
          `Biome ${biome} | ${this.sky.clockString()} | ${player.flying ? 'flying' : player.inWater ? 'swimming' : player.onGround ? 'on ground' : 'airborne'}`,
          `Mobs ${this.mobs?.mobs.length ?? 0} | drops ${this.drops?.drops.length ?? 0} | ${this.mp.connected ? `online (${this.mp.remotePlayers.size + 1})` : 'offline'} | HP ${player.health}/20`,
        ]);
      }
    }

    // render (world always visible behind menus)
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    if (playing && this.player) {
      this.renderer.clearDepth();
      this.renderer.render(this.heldScene, this.heldCam);
    }
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.save();
    for (const off of this.boundListeners) off();
    this.boundListeners.length = 0;
    this.world?.dispose();
    this.particles.points.geometry.dispose();
    (this.particles.points.material as THREE.Material).dispose();
    this.outline.geometry.dispose();
    this.crackMesh.geometry.dispose();
    for (const m of this.crackMats) m.dispose();
    this.atlas.texture.dispose();
    this.atlas.waterTexture.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.hud.root.remove();
    this.mp.disconnect();
  }
}
