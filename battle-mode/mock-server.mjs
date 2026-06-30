// 老绷家 mock room-server（Node.js 版）
// 用于本地开发联调，不依赖 Go 环境
// 对齐 server/internal/ws 协议：POST /rooms + GET /ws + 消息转发
//
// 用法：node mock-server.mjs
// 默认监听 :18080

import http from 'node:http'
import { WebSocketServer } from 'ws'
import crypto from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'

const PORT = parseInt(process.env.PORT || '18080', 10)
const HOST = process.env.HOST || '127.0.0.1'
const DB_PATH = process.env.DB_PATH || 'laobengjia.db'

// ── 数据库初始化 ──
const db = new DatabaseSync(DB_PATH)
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    client_id   TEXT PRIMARY KEY,
    coins       INTEGER NOT NULL DEFAULT 5000,
    last_checkin TEXT,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS user_items (
    client_id  TEXT NOT NULL,
    item_id    TEXT NOT NULL,
    quantity   INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (client_id, item_id)
  );
  CREATE TABLE IF NOT EXISTS site_stats (
    key   TEXT PRIMARY KEY,
    value INTEGER NOT NULL DEFAULT 0
  );
`)

// ── 商城道具定义 ──
const SHOP_ITEMS = [
  { id: 'bomb',      emoji: '💣', name: '炸弹',   desc: '对手画面闪白震动',  price: 100 },
  { id: 'rose',      emoji: '🌹', name: '玫瑰',   desc: '对手画面飘花瓣',    price: 75 },
  { id: 'chicken',   emoji: '🐔', name: '鸡汤',   desc: '弹出鸡汤文字',      price: 50 },
  { id: 'ghost',     emoji: '👻', name: '惊吓',   desc: '闪现鬼影',          price: 100 },
  { id: 'gift',      emoji: '🎁', name: '礼物',   desc: '随机效果惊喜',      price: 150 },
]

// 获取或创建用户（首次访问自动注册，送 5000 绷币）
function getOrCreateUser(clientId) {
  let row = db.prepare('SELECT * FROM users WHERE client_id = ?').get(clientId)
  if (!row) {
    db.prepare('INSERT INTO users (client_id, coins) VALUES (?, 5000)').run(clientId)
    row = db.prepare('SELECT * FROM users WHERE client_id = ?').get(clientId)
  }
  return row
}

// 获取用户库存
function getUserItems(clientId) {
  const rows = db.prepare('SELECT item_id, quantity FROM user_items WHERE client_id = ? AND quantity > 0').all(clientId)
  const map = {}
  for (const r of rows) map[r.item_id] = r.quantity
  return map
}

// HTTP body 解析
function parseBody(req) {
  return new Promise((resolve) => {
    let body = ''
    req.on('data', (c) => { body += c })
    req.on('end', () => {
      try { resolve(body ? JSON.parse(body) : {}) }
      catch { resolve({}) }
    })
  })
}

// JSON 响应
function jsonRes(res, code, data) {
  res.writeHead(code, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(data))
}

// 房间状态机（对齐 room.go）
const Status = {
  Waiting: 'waiting',
  Ready: 'ready',
  Countdown: 'countdown',
  Playing: 'playing',
  Settled: 'settled',
}

// 房间存储
const rooms = new Map() // roomId -> { id, status, players: Map(clientId->player), settled, startAt }

function newRoomId() {
  return crypto.randomBytes(10).toString('base64url').replace(/[-_]/g, '').slice(0, 16).toUpperCase()
}

function nowMs() { return Date.now() }

function createRoom() {
  let id
  do { id = newRoomId() } while (rooms.has(id))
  rooms.set(id, { id, status: Status.Waiting, players: new Map(), settled: false, startAt: 0 })
  return id
}

function statePayload(room) {
  return {
    roomId: room.id,
    status: room.status,
    players: [...room.players.values()].map((p) => ({
      clientId: p.clientId, role: p.role, online: p.online, ready: p.ready,
    })),
  }
}

function broadcast(room, msg, exceptClientId = null) {
  const data = JSON.stringify(msg)
  for (const p of room.players.values()) {
    if (p.online && p.ws && p.ws.readyState === 1 && p.clientId !== exceptClientId) {
      p.ws.send(data)
    }
  }
}

function broadcastAll(room, msg) {
  broadcast(room, msg, null)
}

function opponentOf(room, clientId) {
  for (const p of room.players.values()) {
    if (p.clientId !== clientId && p.online) return p
  }
  return null
}

function bothReady(room) {
  const arr = [...room.players.values()].filter((p) => p.online)
  return arr.length === 2 && arr.every((p) => p.ready)
}

// WebSocket 消息处理
function handleMessage(room, player, msg) {
  const send = (m) => { if (player.ws?.readyState === 1) player.ws.send(JSON.stringify(m)) }

  switch (msg.type) {
    case 'ping':
      send({ type: 'pong', roomId: room.id, clientId: player.clientId, timestamp: nowMs() })
      break

    case 'ready': {
      player.ready = !!msg.payload?.ready
      // 双方都 ready 且未在倒计时/对战中 → 开始
      // 注：result 之后只要双方都 ready 就能再次开始（支持"再来一局"）
      if (bothReady(room) && room.status !== Status.Countdown && room.status !== Status.Playing) {
        room.status = Status.Countdown
        room.startAt = nowMs() + 3000
        broadcastAll(room, {
          type: 'start', roomId: room.id, timestamp: nowMs(),
          payload: { serverNowMs: nowMs(), startAtMs: room.startAt, countdownMs: 3000 },
        })
      }
      // 广播房间状态（包括 player.ready 变化）
      broadcastAll(room, { type: 'room_state', roomId: room.id, timestamp: nowMs(), payload: statePayload(room) })
      break
    }

    case 'progress':
    case 'emoji':
    case 'signal': {
      // 仅转发给对手
      const opp = opponentOf(room, player.clientId)
      if (opp?.ws?.readyState === 1) {
        opp.ws.send(JSON.stringify({ ...msg, roomId: room.id, clientId: player.clientId, timestamp: nowMs() }))
      }
      break
    }

    case 'result': {
      const p = msg.payload || {}
      const result = { ...p }
      if (p.outcome === 'lose') {
        result.loserId = player.clientId
        const opp = opponentOf(room, player.clientId)
        if (opp) result.winnerId = opp.clientId
      } else if (p.outcome === 'win') {
        result.winnerId = player.clientId
        const opp = opponentOf(room, player.clientId)
        if (opp) result.loserId = opp.clientId
      }
      // 关键：设为 settled 并重置双方 ready，让"再来一局"能重新触发 countdown
      room.status = Status.Settled
      for (const pl of room.players.values()) {
        pl.ready = false
      }
      player.lastResult = result
      broadcastAll(room, { type: 'result', roomId: room.id, timestamp: nowMs(), payload: result })
      broadcastAll(room, { type: 'room_state', roomId: room.id, timestamp: nowMs(), payload: statePayload(room) })
      break
    }

    case 'leave': {
      player.online = false
      player.ready = false
      player.ws = null
      broadcastAll(room, { type: 'room_state', roomId: room.id, timestamp: nowMs(), payload: statePayload(room) })
      break
    }

    default:
      send({ type: 'error', roomId: room.id, clientId: player.clientId, timestamp: nowMs(), payload: { message: 'unsupported message type' } })
  }
}

// HTTP 服务
const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return }

  const url = new URL(req.url, `http://${req.headers.host}`)
  const path = url.pathname

  // ── 原有路由 ──
  if (path === '/healthz') return jsonRes(res, 200, { ok: true })

  if (path === '/rooms' && req.method === 'POST') {
    const roomId = createRoom()
    console.log(`[room] created ${roomId}`)
    return jsonRes(res, 200, { roomId })
  }

  // ── 用户系统 API ──

  // GET /api/user/:clientId — 获取用户信息（余额、签到状态、库存）
  if (path.startsWith('/api/user/') && req.method === 'GET') {
    const clientId = path.split('/').pop()
    if (!clientId) return jsonRes(res, 400, { error: 'missing clientId' })
    const user = getOrCreateUser(clientId)
    const items = getUserItems(clientId)
    const today = new Date().toISOString().slice(0, 10)
    const canCheckin = user.last_checkin !== today
    return jsonRes(res, 200, {
      clientId: user.client_id,
      coins: user.coins,
      lastCheckin: user.last_checkin,
      canCheckin,
      items,
    })
  }

  // POST /api/user/:clientId/checkin — 每日签到，送 1000 绷币
  if (path.startsWith('/api/user/') && path.endsWith('/checkin') && req.method === 'POST') {
    const clientId = path.split('/')[3]
    if (!clientId) return jsonRes(res, 400, { error: 'missing clientId' })
    const user = getOrCreateUser(clientId)
    const today = new Date().toISOString().slice(0, 10)
    if (user.last_checkin === today) {
      return jsonRes(res, 400, { error: '今日已签到', coins: user.coins })
    }
    db.prepare('UPDATE users SET coins = coins + 1000, last_checkin = ? WHERE client_id = ?').run(today, clientId)
    const updated = db.prepare('SELECT coins FROM users WHERE client_id = ?').get(clientId)
    console.log(`[user] ${clientId.slice(0, 8)} checkin +1000 → ${updated.coins}`)
    return jsonRes(res, 200, { ok: true, coins: updated.coins, reward: 1000 })
  }

  // GET /api/shop/items — 获取商城道具列表
  if (path === '/api/shop/items' && req.method === 'GET') {
    return jsonRes(res, 200, { items: SHOP_ITEMS })
  }

  // POST /api/shop/buy — 购买道具
  if (path === '/api/shop/buy' && req.method === 'POST') {
    const body = await parseBody(req)
    const { clientId, itemId } = body
    if (!clientId || !itemId) return jsonRes(res, 400, { error: '缺少参数' })
    const item = SHOP_ITEMS.find((i) => i.id === itemId)
    if (!item) return jsonRes(res, 400, { error: '道具不存在' })
    const user = getOrCreateUser(clientId)
    if (user.coins < item.price) return jsonRes(res, 400, { error: '绷币不足', coins: user.coins })
    // 扣币 + 加库存
    db.prepare('UPDATE users SET coins = coins - ? WHERE client_id = ?').run(item.price, clientId)
    db.prepare(`
      INSERT INTO user_items (client_id, item_id, quantity) VALUES (?, ?, 1)
      ON CONFLICT(client_id, item_id) DO UPDATE SET quantity = quantity + 1
    `).run(clientId, itemId)
    const updated = db.prepare('SELECT coins FROM users WHERE client_id = ?').get(clientId)
    const items = getUserItems(clientId)
    console.log(`[shop] ${clientId.slice(0, 8)} bought ${item.name} for ${item.price} → ${updated.coins}`)
    return jsonRes(res, 200, { ok: true, coins: updated.coins, items })
  }

  // POST /api/shop/use — 使用道具（扣减库存）
  if (path === '/api/shop/use' && req.method === 'POST') {
    const body = await parseBody(req)
    const { clientId, itemId } = body
    if (!clientId || !itemId) return jsonRes(res, 400, { error: '缺少参数' })
    const items = getUserItems(clientId)
    if (!items[itemId] || items[itemId] <= 0) {
      return jsonRes(res, 400, { error: '道具不足' })
    }
    db.prepare('UPDATE user_items SET quantity = quantity - 1 WHERE client_id = ? AND item_id = ?').run(clientId, itemId)
    console.log(`[shop] ${clientId.slice(0, 8)} used ${itemId}, remaining: ${(items[itemId] || 1) - 1}`)
    return jsonRes(res, 200, { ok: true })
  }

  // ── 统计 API ──

  // POST /api/visit — 上报一次访问
  if (path === '/api/visit' && req.method === 'POST') {
    const body = await parseBody(req)
    const { clientId } = body
    // 总访问次数 +1
    db.prepare(`
      INSERT INTO site_stats (key, value) VALUES ('total_visits', 1)
      ON CONFLICT(key) DO UPDATE SET value = value + 1
    `).run()
    // 唯一用户去重计数
    if (clientId) {
      db.exec(`CREATE TABLE IF NOT EXISTS counted_visitors (client_id TEXT PRIMARY KEY)`)
      try {
        db.prepare('INSERT INTO counted_visitors (client_id) VALUES (?)').run(clientId)
        // 没抛异常说明是新用户
        db.prepare(`
          INSERT INTO site_stats (key, value) VALUES ('unique_visitors', 1)
          ON CONFLICT(key) DO UPDATE SET value = value + 1
        `).run()
      } catch {
        // clientId 已存在，不重复计数
      }
    }
    return jsonRes(res, 200, { ok: true })
  }

  // GET /api/stats — 获取统计信息
  if (path === '/api/stats' && req.method === 'GET') {
    const rows = db.prepare('SELECT key, value FROM site_stats').all()
    const stats = { totalVisits: 0, uniqueVisitors: 0 }
    for (const r of rows) {
      if (r.key === 'total_visits') stats.totalVisits = r.value
      if (r.key === 'unique_visitors') stats.uniqueVisitors = r.value
    }
    return jsonRes(res, 200, stats)
  }

  res.writeHead(404); res.end('not found')
})

// WebSocket 服务
const wss = new WebSocketServer({ server, path: '/ws' })

wss.on('connection', (ws, req) => {
  const url = new URL(req.url, `http://${req.headers.host}`)
  const roomId = url.searchParams.get('roomId')
  const clientId = url.searchParams.get('clientId')
  const role = url.searchParams.get('role')

  if (!roomId || !clientId || (role !== 'host' && role !== 'guest')) {
    ws.send(JSON.stringify({ type: 'error', payload: { message: 'invalid roomId/clientId/role' } }))
    ws.close()
    return
  }

  let room = rooms.get(roomId)
  if (!room) {
    room = { id: roomId, status: Status.Waiting, players: new Map(), settled: false, startAt: 0 }
    rooms.set(roomId, room)
  }

  // 检查能否加入：同 role 的旧 player 如果 WS 已断开，清理后允许新连接替换
  const existingByRole = [...room.players.values()].find((p) => p.role === role && p.clientId !== clientId)
  if (existingByRole) {
    if (existingByRole.online && existingByRole.ws && existingByRole.ws.readyState === 1) {
      ws.send(JSON.stringify({ type: 'error', payload: { message: '该角色位置已被占用' } }))
      ws.close()
      return
    }
    // 旧 player 已断开（整页刷新 / 掉线），清理后允许新连接
    console.log(`[ws] 清理断开的 ${existingByRole.role} player ${existingByRole.clientId.slice(0, 8)}`)
    room.players.delete(existingByRole.clientId)
  }

  // 注册玩家
  let player = room.players.get(clientId)
  if (!player) {
    player = { clientId, role, online: false, ready: false, ws: null }
    room.players.set(clientId, player)
  }
  player.role = role
  player.online = true
  player.ws = ws

  console.log(`[ws] ${clientId.slice(0, 8)} joined ${roomId} as ${role}`)

  // 广播房间状态
  broadcastAll(room, { type: 'room_state', roomId: room.id, timestamp: nowMs(), payload: statePayload(room) })

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString())
      if (!msg.type) return
      handleMessage(room, player, msg)
    } catch {
      // 忽略非法 JSON
    }
  })

  ws.on('close', () => {
    player.online = false
    player.ready = false
    player.ws = null
    broadcastAll(room, { type: 'room_state', roomId: room.id, timestamp: nowMs(), payload: statePayload(room) })
    console.log(`[ws] ${clientId.slice(0, 8)} left ${roomId}`)
  })
})

server.listen(PORT, HOST, () => {
  console.log(`\n  老绷家 mock room-server 运行中`)
  console.log(`  → HTTP  http://${HOST}:${PORT}`)
  console.log(`  → WS    ws://${HOST}:${PORT}/ws?roomId=&clientId=&role=host|guest`)
  console.log(`  → 健康检查 http://${HOST}:${PORT}/healthz\n`)
})
