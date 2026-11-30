/* Multiplayer client: socket.io connection to the mp mini-service.
 * Players, block edits, chat, mob snapshots (host authority), drops, time. */
import * as THREE from 'three';
import { io, type Socket } from 'socket.io-client';
import { hueFor, type MobState } from './mobs';
import { itemDef } from './items';

export interface MpEdits {
  [chunkKey: string]: [number, number][];
}

export interface RemotePlayer {
  id: string;
  name: string;
  x: number; y: number; z: number;
  yaw: number; pitch: number;
  flying: boolean;
  tx: number; ty: number; tz: number; // network targets
  tyaw: number;
  moving: boolean;
  group: THREE.Group;
  parts: { legs: THREE.Group[]; arms: THREE.Group[]; head: THREE.Object3D };
  walkPhase: number;
}

export interface MpCallbacks {
  onJoined: (info: { id: string; seed: string | null; edits: MpEdits; time: number | null; players: { id: string; name: string }[]; hostId: string; mobs: MobState[]; drops: { id: number; item: string; n: number; x: number; y: number; z: number }[] }) => void;
  onPlayerJoin: (id: string, name: string) => void;
  onPlayerLeave: (id: string) => void;
  onBlock: (x: number, y: number, z: number, id: number) => void;
  onChat: (name: string, text: string) => void;
  onMobs: (states: MobState[]) => void;
  onDrop: (d: { id: number; item: string; n: number; x: number; y: number; z: number }) => void;
  onPickup: (id: number) => void;
  onDamage: (dmg: number, kx: number, kz: number) => void;
  onHostChange: (hostId: string) => void;
  onTime: (t: number) => void;
  onStatus: (connected: boolean) => void;
}

interface NetPlayerState {
  id: string; name: string;
  x: number; y: number; z: number;
  yaw: number; pitch: number; flying: boolean; moving: boolean;
}

function buildAvatar(name: string): { group: THREE.Group; parts: RemotePlayer['parts'] } {
  const group = new THREE.Group();
  const hue = hueFor(name);
  const shirt = new THREE.Color().setHSL(hue / 360, 0.55, 0.42).getHex();
  const pants = new THREE.Color().setHSL(((hue + 180) % 360) / 360, 0.3, 0.28).getHex();
  const skin = 0xe0b090;
  const mkMat = (c: number) => new THREE.MeshBasicMaterial({ color: c });
  const parts: RemotePlayer['parts'] = { legs: [], arms: [], head: new THREE.Object3D() };

  const headM = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), mkMat(skin));
  headM.position.y = 1.65;
  group.add(headM);
  parts.head = headM;
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.7, 0.3), mkMat(shirt));
  body.position.y = 1.05;
  group.add(body);
  for (const side of [-1, 1]) {
    const arm = new THREE.Group();
    const am = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.7, 0.22), mkMat(shirt));
    am.position.y = -0.3;
    arm.add(am);
    arm.position.set(side * 0.385, 1.36, 0);
    group.add(arm);
    parts.arms.push(arm);
  }
  for (const side of [-1, 1]) {
    const leg = new THREE.Group();
    const lm = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.7, 0.24), mkMat(pants));
    lm.position.y = -0.35;
    leg.add(lm);
    leg.position.set(side * 0.15, 0.7, 0);
    group.add(leg);
    parts.legs.push(leg);
  }
  // name tag
  const c = document.createElement('canvas');
  c.width = 256; c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.font = 'bold 34px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  const w = Math.min(240, ctx.measureText(name).width + 24);
  ctx.fillRect(128 - w / 2, 8, w, 44);
  ctx.fillStyle = '#fff';
  ctx.fillText(name, 128, 41);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  tag.scale.set(1.6, 0.4, 1);
  tag.position.y = 2.25;
  tag.renderOrder = 20;
  group.add(tag);
  return { group, parts };
}

export class MpClient {
  socket: Socket | null = null;
  connected = false;
  offline = true;
  myId = '';
  hostId = '';
  name = '';
  isHost(): boolean { return this.connected && this.myId === this.hostId; }
  /** authoritative tick clock shared from the host */
  remoteTime: number | null = null;
  /** join handshake bookkeeping (used by the engine's start flow) */
  joinInfo: {
    id: string; seed: string | null; edits: MpEdits; time: number | null;
    players: { id: string; name: string }[]; hostId: string;
    mobs: import('./mobs').MobState[];
    drops: { id: number; item: string; n: number; x: number; y: number; z: number }[];
  } | null = null;
  pendingSeed: string | null = null;
  private joinHandler: (() => void) | null = null;
  setJoinHandler(fn: () => void): void { this.joinHandler = fn; }
  fireJoin(): void { this.joinHandler?.(); }

  remotePlayers = new Map<string, RemotePlayer>();
  private scene: THREE.Scene | null = null;
  private cb: MpCallbacks;
  private lastPosSend = 0;
  private pendingPos: { x: number; y: number; z: number; yaw: number; pitch: number; flying: boolean; moving: boolean } | null = null;

  constructor(cb: MpCallbacks) {
    this.cb = cb;
  }

  setScene(scene: THREE.Scene): void { this.scene = scene; }

  connect(name: string, seed: string, edits: MpEdits): void {
    this.disconnect();
    this.name = name;
    try {
      this.socket = io('/?XTransformPort=3003', {
        transports: ['websocket', 'polling'],
        reconnectionAttempts: 4,
        reconnectionDelay: 1200,
        timeout: 6000,
      });
    } catch {
      this.offline = true;
      return;
    }
    const s = this.socket;
    s.on('connect', () => {
      this.connected = true;
      this.offline = false;
      this.cb.onStatus(true);
      s.emit('join', { name, seed, edits });
    });
    s.on('connect_error', () => {
      if (!this.connected) { this.offline = true; this.cb.onStatus(false); }
    });
    s.on('disconnect', () => {
      this.connected = false;
      this.cb.onStatus(false);
      this.clearRemotePlayers();
    });

    s.on('joined', (d: { id: string; seed: string | null; edits: MpEdits; time: number | null; players: { id: string; name: string; x: number; y: number; z: number; yaw: number; pitch: number; flying: boolean; moving: boolean }[]; hostId: string; mobs: MobState[]; drops: { id: number; item: string; n: number; x: number; y: number; z: number }[] }) => {
      this.myId = d.id;
      this.hostId = d.hostId;
      for (const p of d.players) {
        if (p.id === this.myId) continue; // don't render an avatar of ourselves
        this.addRemote(p);
      }
      this.cb.onJoined(d);
    });
    s.on('pjoin', (p: NetPlayerState) => {
      this.addRemote(p);
      this.cb.onPlayerJoin(p.id, p.name);
    });
    s.on('pleave', (d: { id: string }) => {
      this.removeRemote(d.id);
      this.cb.onPlayerLeave(d.id);
    });
    s.on('pstates', (states: NetPlayerState[]) => {
      for (const p of states) {
        if (p.id === this.myId) continue;
        let rp = this.remotePlayers.get(p.id);
        if (!rp) { rp = this.addRemote(p); }
        rp.tx = p.x; rp.ty = p.y; rp.tz = p.z;
        rp.tyaw = p.yaw;
        rp.moving = p.moving;
      }
    });
    s.on('block', (d: { x: number; y: number; z: number; id: number }) => this.cb.onBlock(d.x, d.y, d.z, d.id));
    s.on('chat', (d: { name: string; text: string }) => this.cb.onChat(d.name, d.text));
    s.on('mobs', (states: MobState[]) => this.cb.onMobs(states));
    s.on('drop', (d: { id: number; item: string; n: number; x: number; y: number; z: number }) => this.cb.onDrop(d));
    s.on('pickup', (d: { id: number }) => this.cb.onPickup(d.id));
    s.on('pdamage', (d: { dmg: number; kx: number; kz: number }) => this.cb.onDamage(d.dmg, d.kx, d.kz));
    s.on('host', (d: { hostId: string }) => {
      this.hostId = d.hostId;
      this.cb.onHostChange(d.hostId);
    });
    s.on('time', (d: { t: number }) => {
      this.remoteTime = d.t;
    });
  }

  disconnect(): void {
    this.socket?.disconnect();
    this.socket = null;
    this.connected = false;
    this.offline = true;
    this.clearRemotePlayers();
  }

  private addRemote(p: NetPlayerState): RemotePlayer {
    const existing = this.remotePlayers.get(p.id);
    if (existing) return existing;
    const { group, parts } = buildAvatar(p.name);
    group.position.set(p.x, p.y, p.z);
    this.scene?.add(group);
    const rp: RemotePlayer = {
      id: p.id, name: p.name,
      x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: p.pitch, flying: p.flying,
      tx: p.x, ty: p.y, tz: p.z, tyaw: p.yaw, moving: p.moving,
      group, parts, walkPhase: 0,
    };
    this.remotePlayers.set(p.id, rp);
    return rp;
  }

  private removeRemote(id: string): void {
    const rp = this.remotePlayers.get(id);
    if (!rp) return;
    this.scene?.remove(rp.group);
    rp.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
    });
    this.remotePlayers.delete(id);
  }

  private clearRemotePlayers(): void {
    for (const id of [...this.remotePlayers.keys()]) this.removeRemote(id);
  }

  /** queue the local player state (throttled to 20Hz on send) */
  sendPos(x: number, y: number, z: number, yaw: number, pitch: number, flying: boolean, moving: boolean): void {
    if (!this.connected || !this.socket) return;
    this.pendingPos = { x, y, z, yaw, pitch, flying, moving };
  }

  flush(now: number): void {
    if (this.pendingPos && now - this.lastPosSend > 50) {
      this.lastPosSend = now;
      this.socket?.emit('pos', this.pendingPos);
      this.pendingPos = null;
    }
  }

  sendBlock(x: number, y: number, z: number, id: number): void {
    this.socket?.emit('block', { x, y, z, id });
  }

  sendChat(text: string): void {
    this.socket?.emit('chat', { text });
  }

  sendHit(mobId: number, dmg: number, kx: number, kz: number): void {
    this.socket?.emit('hit', { id: mobId, dmg, kx, kz });
  }

  sendMobs(states: MobState[]): void {
    this.socket?.emit('mobs', { states });
  }

  sendDrop(d: { id: number; item: string; n: number; x: number; y: number; z: number }): void {
    this.socket?.emit('drop', d);
  }

  sendPickup(id: number): void {
    this.socket?.emit('pickup', { id });
  }

  sendDamage(target: string, dmg: number, kx: number, kz: number): void {
    this.socket?.emit('pdamage', { target, dmg, kx, kz });
  }

  sendTime(t: number): void {
    this.socket?.emit('time', { t });
  }

  /** update remote player visuals (call every frame) */
  render(dt: number, camPos: THREE.Vector3): void {
    for (const rp of this.remotePlayers.values()) {
      const k = Math.min(1, dt * 12);
      rp.x += (rp.tx - rp.x) * k;
      rp.y += (rp.ty - rp.y) * k;
      rp.z += (rp.tz - rp.z) * k;
      let dy = rp.tyaw - rp.yaw;
      while (dy > Math.PI) dy -= Math.PI * 2;
      while (dy < -Math.PI) dy += Math.PI * 2;
      rp.yaw += dy * k;
      rp.group.position.set(rp.x, rp.y, rp.z);
      rp.group.rotation.y = rp.yaw;
      rp.parts.head.rotation.x = -rp.pitch;
      if (rp.moving) rp.walkPhase += dt * 9;
      const swing = rp.moving ? Math.sin(rp.walkPhase) * 0.55 : 0;
      rp.parts.legs.forEach((l, i) => { l.rotation.x = swing * (i % 2 === 0 ? 1 : -1); });
      rp.parts.arms.forEach((a, i) => { a.rotation.x = swing * (i % 2 === 0 ? -1 : 1); });
      const d = rp.group.position.distanceTo(camPos);
      rp.group.visible = d < 96;
    }
  }
}

/** item defs used for the network join payload validation */
export const validItem = (id: string): boolean => !!itemDef(id);
