/* Multiplayer protocol test: two socket.io clients exercise the mp-service. */
import { io, type Socket } from 'socket.io-client';

const URL = 'http://localhost:3003/?XTransformPort=3003';
let pass = 0;
let fail = 0;

function check(name: string, ok: boolean, extra = ''): void {
  if (ok) { pass++; console.log(`  PASS ${name} ${extra}`); }
  else { fail++; console.log(`  FAIL ${name} ${extra}`); }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main(): Promise<void> {
  const cA: Socket = io(URL, { transports: ['websocket', 'polling'], timeout: 5000 });
  const cB: Socket = io(URL, { transports: ['websocket', 'polling'], timeout: 5000 });

  const events: Record<string, unknown[]> = { A: [], B: [] };
  const on = (c: Socket, tag: 'A' | 'B', ev: string) => c.on(ev, (d: unknown) => events[tag].push({ ev, d }));

  const joinedA = new Promise<any>((res) => cA.on('joined', res));
  on(cA, 'A', 'pjoin'); on(cA, 'A', 'block'); on(cA, 'A', 'chat'); on(cA, 'A', 'mobs'); on(cA, 'A', 'pleave'); on(cA, 'A', 'pstates');
  on(cB, 'B', 'joined'); on(cB, 'B', 'pstates'); on(cB, 'B', 'mobs'); on(cB, 'B', 'chat');
  cA.emit('join', { name: 'Alice', seed: '777', edits: { '0,0': [[5, 3]] } });
  const ja = await Promise.race([joinedA, wait(4000).then(() => null)]);
  check('A joined', !!ja, ja ? `seed=${ja.seed} host=${ja.hostId === ja.id}` : '');

  await wait(300);
  const joinedB = new Promise<any>((res) => cB.on('joined', res));
  cB.emit('join', { name: 'Bob' });
  const jb = await Promise.race([joinedB, wait(4000).then(() => null)]);
  check('B joined', !!jb, jb ? `seed=${jb.seed} players=${jb.players.length}` : '');
  check('B got A seed (777)', jb?.seed === '777');
  check('B sees 2 players', jb?.players?.length === 2);

  await wait(300);
  const aGotPjoin = (events.A as { ev: string }[]).some((e) => e.ev === 'pjoin');
  check('A notified of B join', aGotPjoin);

  // positions relayed at 10Hz
  cA.emit('pos', { x: 10.5, y: 65, z: 20.5, yaw: 1, pitch: 0, flying: false, moving: true });
  await wait(400);
  const states = (events.B as { ev: string; d: any }[]).filter((e) => e.ev === 'pstates');
  const hasAlice = states.some((e) => (e.d as { id: string; x: number }[]).some((p) => p.x === 10.5));
  check('pos relayed to B (pstates)', hasAlice);

  // block edits relayed
  cB.emit('block', { x: 3, y: 64, z: 4, id: 7 });
  await wait(300);
  const gotBlock = (events.A as { ev: string; d: any }[]).some((e) => e.ev === 'block' && e.d.id === 7);
  check('block relayed to A', gotBlock);

  // host-authoritative mobs relay
  cA.emit('mobs', { states: [{ id: 1, t: 'zombie', x: 5, y: 64, z: 5, yaw: 0, hp: 20, anim: 1 }] });
  await wait(300);
  const gotMobs = (events.B as { ev: string; d: any }[]).some((e) => e.ev === 'mobs' && e.d?.[0]?.t === 'zombie');
  check('mob snapshot relayed to B', gotMobs);

  // chat
  cA.emit('chat', { text: 'hello world' });
  await wait(300);
  const gotChat = (events.B as { ev: string; d: any }[]).some((e) => e.ev === 'chat' && e.d?.text === 'hello world');
  check('chat relayed', gotChat);

  // join payload is not leaked to non-hosts as mobs; host relay ignores non-host
  cB.emit('mobs', { states: [{ id: 99, t: 'pig', x: 0, y: 0, z: 0 }] });
  await wait(300);
  const aMobs = (events.A as { ev: string; d: any }[]).filter((e) => e.ev === 'mobs');
  check('non-host mob snapshot ignored', !aMobs.some((e) => (e.d as any[])?.some?.((m) => m.id === 99)));

  // disconnect propagates
  cB.disconnect();
  await wait(400);
  const gotLeave = (events.A as { ev: string }[]).some((e) => e.ev === 'pleave');
  check('leave broadcast', gotLeave);

  cA.disconnect();
  console.log(`\n${fail === 0 ? 'ALL TESTS PASSED' : 'FAILURES: ' + fail}  (${pass} pass, ${fail} fail)`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => { console.error('fatal:', e.message); process.exit(1); });
