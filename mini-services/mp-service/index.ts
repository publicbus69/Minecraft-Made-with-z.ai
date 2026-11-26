import { createServer } from 'http'
import { Server, type Socket } from 'socket.io'

/* Voxelcraft multiplayer room: shared seed/edits, player states, chat,
 * host-authority mob simulation relay, item drops, day/night sync. */

const httpServer = createServer()
const io = new Server(httpServer, {
  // DO NOT change the path, it is used by Caddy to forward the request to the correct port
  path: '/',
  cors: { origin: '*', methods: ['GET', 'POST'] },
  pingTimeout: 60000,
  pingInterval: 25000,
})

interface PlayerState {
  id: string
  name: string
  x: number; y: number; z: number
  yaw: number; pitch: number
  flying: boolean
  moving: boolean
  lastSeen: number
}

interface DropState { id: number; item: string; n: number; x: number; y: number; z: number }

const players = new Map<string, PlayerState>()
let seed: string | null = null
let edits: Record<string, [number, number][]> = {}
let mobsCache: unknown[] = []
let dropsCache: DropState[] = []
let timeCache: number | null = null
let hostId: string | null = null
const usedNames = new Set<string>()

const cleanName = (raw: unknown): string => {
  const s = String(raw ?? '').replace(/[^\w \-]/g, '').trim().slice(0, 16)
  return s || 'Steve'
}

const uniqueName = (raw: unknown): string => {
  const base = cleanName(raw)
  let name = base
  let i = 2
  while (usedNames.has(name)) name = `${base}${i++}`
  usedNames.add(name)
  return name
}

function pickHost(): void {
  // drop a stale host id (its socket is gone) before reassigning
  if (hostId && !players.has(hostId)) hostId = null;
  const next = players.keys().next()
  const newHost = next.done ? null : next.value
  if (newHost !== hostId) {
    hostId = newHost
    if (hostId) io.emit('host', { hostId })
  }
}

io.on('connection', (socket: Socket) => {
  socket.on('join', (data: { name?: string; seed?: string; edits?: Record<string, [number, number][]> }) => {
    const name = uniqueName(data?.name)
    const p: PlayerState = {
      id: socket.id, name,
      x: 0.5, y: 70, z: 0.5, yaw: 0, pitch: 0,
      flying: false, moving: false, lastSeen: Date.now(),
    }
    players.set(socket.id, p)
    // first player in an empty room seeds the world
    if (seed === null) {
      seed = data?.seed != null ? String(data.seed) : String(Math.floor(Math.random() * 99999999))
      const e = data?.edits
      edits = e && typeof e === 'object' ? e : {}
      mobsCache = []
      dropsCache = []
    }
    if (!hostId) hostId = socket.id
    socket.emit('joined', {
      id: socket.id,
      seed,
      edits,
      time: timeCache,
      players: Array.from(players.values()).map((q) => ({ id: q.id, name: q.name })),
      hostId,
      mobs: mobsCache,
      drops: dropsCache,
    })
    socket.broadcast.emit('pjoin', p)
    io.emit('host', { hostId })
  })

  socket.on('pos', (d: { x: number; y: number; z: number; yaw: number; pitch: number; flying: boolean; moving: boolean }) => {
    const p = players.get(socket.id)
    if (!p || !d || typeof d.x !== 'number') return
    p.x = +d.x; p.y = +d.y; p.z = +d.z
    p.yaw = +d.yaw || 0; p.pitch = +d.pitch || 0
    p.flying = !!d.flying; p.moving = !!d.moving
    p.lastSeen = Date.now()
  })

  socket.on('block', (d: { x: number; y: number; z: number; id: number }) => {
    if (!d || typeof d.x !== 'number' || typeof d.id !== 'number') return
    const cx = Math.floor(d.x) >> 4, cz = Math.floor(d.z) >> 4
    const key = `${cx},${cz}`
    const idx = (Math.floor(d.y) * 16 + (Math.floor(d.z) & 15)) * 16 + (Math.floor(d.x) & 15)
    const list = edits[key] ?? (edits[key] = [])
    const i = list.findIndex((e) => e[0] === idx)
    if (i >= 0) list[i][1] = d.id
    else list.push([idx, d.id])
    socket.broadcast.emit('block', { x: d.x, y: d.y, z: d.z, id: d.id })
  })

  socket.on('chat', (d: { text?: string }) => {
    const p = players.get(socket.id)
    const text = String(d?.text ?? '').slice(0, 120).trim()
    if (!p || !text) return
    io.emit('chat', { name: p.name, text })
  })

  // host-authoritative mob snapshots: cache + relay
  socket.on('mobs', (d: { states?: unknown[] }) => {
    if (!players.has(hostId ?? '')) pickHost() // self-heal a stale host id
    if (socket.id !== hostId) return
    mobsCache = Array.isArray(d?.states) ? d.states.slice(0, 64) : []
    socket.broadcast.emit('mobs', mobsCache)
  })

  socket.on('hit', (d: { id: number; dmg: number; kx: number; kz: number }) => {
    if (hostId && hostId !== socket.id) io.to(hostId).emit('mobs-hit', d)
  })

  socket.on('drop', (d: DropState) => {
    if (!d || typeof d.id !== 'number' || typeof d.item !== 'string') return
    const drop: DropState = { id: d.id, item: d.item.slice(0, 40), n: Math.max(1, Math.min(64, d.n | 0)), x: +d.x, y: +d.y, z: +d.z }
    dropsCache = [...dropsCache.slice(-120), drop]
    socket.broadcast.emit('drop', drop)
  })

  socket.on('pickup', (d: { id: number }) => {
    dropsCache = dropsCache.filter((q) => q.id !== d?.id)
    socket.broadcast.emit('pickup', { id: d?.id })
  })

  // host damages a remote player (zombie melee)
  socket.on('pdamage', (d: { target: string; dmg: number; kx: number; kz: number }) => {
    if (socket.id !== hostId || !d?.target) return
    io.to(d.target).emit('pdamage', { dmg: +d.dmg || 1, kx: +d.kx || 0, kz: +d.kz || 0 })
  })

  socket.on('time', (d: { t: number }) => {
    if (socket.id !== hostId) return
    timeCache = d?.t ?? null
    socket.broadcast.emit('time', { t: timeCache })
  })

  socket.on('disconnect', () => {
    const p = players.get(socket.id)
    if (p) {
      players.delete(socket.id)
      usedNames.delete(p.name)
      socket.broadcast.emit('pleave', { id: socket.id })
    }
    pickHost()
  })

  socket.on('error', () => { /* keep the room alive */ })
})

// broadcast aggregated player states at 10Hz
setInterval(() => {
  if (players.size === 0) return
  const now = Date.now()
  const states = Array.from(players.values())
    .filter((p) => now - p.lastSeen < 8000)
    .map((p) => ({
      id: p.id, name: p.name,
      x: +p.x.toFixed(2), y: +p.y.toFixed(2), z: +p.z.toFixed(2),
      yaw: +p.yaw.toFixed(2), pitch: +p.pitch.toFixed(2),
      flying: p.flying, moving: p.moving,
    }))
  io.emit('pstates', states)
}, 100)

const PORT = 3003
httpServer.listen(PORT, () => {
  console.log(`Voxelcraft multiplayer service on port ${PORT}`)
})

process.on('SIGTERM', () => {
  httpServer.close(() => process.exit(0))
})
process.on('SIGINT', () => {
  httpServer.close(() => process.exit(0))
})
