/* Gamepad support: polls the Gamepad API each frame, normalizes the sticks
 * through a radial deadzone + response curve, and exposes hold booleans plus
 * edge-detected presses so one physical tap becomes exactly one game action.
 *
 * Standard mapping (Xbox / PlayStation / most controllers):
 *   A (0) jump          B (1) sneak (hold)   X (2) toggle fly    Y (3) inventory
 *   LB (4) drop item    RB (5) pick block    LT (6) place/use    RT (7) mine/attack
 *   L3 (10) sprint      Start (9) pause      D-pad (14/15) hotbar select
 *
 * The gamepad source is injectable so the mapping math can be unit-tested
 * without a real controller. */

export interface GamepadSnapshot {
  connected: boolean;
  /** human-readable controller id (trimmed) */
  name: string;
  /* left stick — deadzone-normalized [-1, 1] */
  moveX: number;
  moveY: number;
  /* right stick — deadzone-normalized + response curve [-1, 1] */
  lookX: number;
  lookY: number;
  /* holds */
  jump: boolean;   // A / Cross
  sneak: boolean;  // B / Circle or D-pad down
  sprint: boolean; // L3 / L stick click
  mine: boolean;   // RT / R2
  place: boolean;  // LT / L2
  /* edge-detected: true only on the poll where the button first goes down */
  toggleFly: boolean;    // X / Square
  inventory: boolean;    // Y / Triangle
  pause: boolean;        // Start / Options
  dropItem: boolean;     // LB / L1
  pickBlock: boolean;    // RB / R1
  hotbarLeft: boolean;   // D-pad left
  hotbarRight: boolean;  // D-pad right
  respawn: boolean;      // A while dead (engine decides context)
  /** any stick/button activity this poll — used for input-scheme switching */
  active: boolean;
}

const DEADZONE = 0.18;
const TRIGGER_THRESHOLD = 0.3;
const BUTTON_THRESHOLD = 0.5;

const NO_PAD: GamepadSnapshot = {
  connected: false, name: '',
  moveX: 0, moveY: 0, lookX: 0, lookY: 0,
  jump: false, sneak: false, sprint: false, mine: false, place: false,
  toggleFly: false, inventory: false, pause: false, dropItem: false,
  pickBlock: false, hotbarLeft: false, hotbarRight: false, respawn: false,
  active: false,
};

/** radial deadzone with rescaling so the stick is linear from dz→1 */
export function applyDeadzone(x: number, y: number, dz = DEADZONE): [number, number] {
  const len = Math.hypot(x, y);
  if (len <= dz) return [0, 0];
  const clamped = Math.min(1, len);
  const scaled = (clamped - dz) / (1 - dz);
  return [(x / len) * scaled, (y / len) * scaled];
}

/** response curve for the look stick: gentle near center, fast at the edges */
export function lookCurve(v: number): number {
  return v * Math.abs(v) ** 1.5;
}

export class GamepadManager {
  private getGamepads: () => (Gamepad | null)[];
  private prevButtons: boolean[] = [];
  private prevConnected = false;

  constructor(getGamepads?: () => (Gamepad | null)[]) {
    this.getGamepads =
      getGamepads ??
      (() => {
        try {
          return Array.from(navigator.getGamepads?.() ?? []);
        } catch {
          return [];
        }
      });
  }

  /** poll once per frame; returns a fresh snapshot with edges resolved */
  poll(): GamepadSnapshot {
    const pad = this.getGamepads().find((p) => p && p.connected) ?? null;
    if (!pad) {
      this.prevButtons = [];
      this.prevConnected = false;
      return NO_PAD;
    }

    const down = (i: number): boolean => {
      const b = pad.buttons[i];
      return !!b && (b.pressed || b.value > BUTTON_THRESHOLD);
    };
    const trig = (i: number): boolean => {
      const b = pad.buttons[i];
      return !!b && b.value > TRIGGER_THRESHOLD;
    };
    const axis = (i: number): number => {
      const v = pad.axes[i];
      return typeof v === 'number' && isFinite(v) ? v : 0;
    };

    const [mvx, mvy] = applyDeadzone(axis(0), axis(1));
    const [lkx, lky] = applyDeadzone(axis(2), axis(3));

    const buttons: boolean[] = [];
    for (let i = 0; i < pad.buttons.length; i++) buttons.push(down(i));
    // treat the analog triggers as buttons for edge detection too
    buttons[6] = trig(6);
    buttons[7] = trig(7);
    const edge = (i: number): boolean => !!(buttons[i] && !this.prevButtons[i]);
    const anyEdge = buttons.some((b, i) => b && !this.prevButtons[i]);

    const active =
      anyEdge ||
      Math.abs(mvx) > 0.01 || Math.abs(mvy) > 0.01 ||
      Math.abs(lkx) > 0.01 || Math.abs(lky) > 0.01 ||
      buttons.some((b) => b);

    const snap: GamepadSnapshot = {
      connected: true,
      name: (pad.id || 'Controller').replace(/\(.*?\)/g, '').trim().slice(0, 28) || 'Controller',
      moveX: mvx, moveY: -mvy, // screen convention: stick up = forward (+Y)
      lookX: lookCurve(lkx), lookY: lookCurve(lky),
      jump: down(0),
      sneak: down(1) || down(13),
      sprint: down(10),
      mine: trig(7) || down(7),
      place: trig(6) || down(6),
      toggleFly: edge(2),
      inventory: edge(3),
      pause: edge(9),
      dropItem: edge(4),
      pickBlock: edge(5),
      hotbarLeft: edge(14),
      hotbarRight: edge(15),
      respawn: edge(0),
      active,
    };
    this.prevButtons = buttons;
    this.prevConnected = true;
    return snap;
  }

  /** fire-and-forget rumble (no-op on controllers without the actuator) */
  rumble(durationMs = 60, strong = 0.6, weak = 0.4): void {
    try {
      const pad = this.getGamepads().find((p) => p && p.connected) as
        | (Gamepad & { vibrationActuator?: { playEffect: (t: string, o: Record<string, number>) => Promise<string> } })
        | null;
      pad?.vibrationActuator?.playEffect?.('dual-rumble', {
        startDelay: 0,
        duration: durationMs,
        strongMagnitude: strong,
        weakMagnitude: weak,
      })?.catch(() => { /* unsupported */ });
    } catch { /* unsupported */ }
  }
}
