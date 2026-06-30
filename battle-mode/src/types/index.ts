// 老绷家对战模式 - 共享类型定义
// 对齐 room-server/internal/ws/protocol.go

export type Role = 'host' | 'guest'

// 房间状态机（对齐 room.go）
export type RoomStatus = 'waiting' | 'ready' | 'countdown' | 'playing' | 'settled'

export interface PlayerState {
  clientId: string
  role: Role
  online: boolean
  ready: boolean
}

export interface RoomState {
  roomId: string
  status: RoomStatus
  players: PlayerState[]
}

// WS 消息（对齐 protocol.go Message）
export interface WSMessage {
  type: string
  roomId?: string
  clientId?: string
  seq?: number
  timestamp?: number
  payload?: unknown
}

// 各 payload
export interface ReadyPayload { ready: boolean }
export interface StartPayload { serverNowMs: number; startAtMs: number; countdownMs: number }
export interface ProgressPayload { score: number; status: SmileStatus }
export interface EmojiPayload { content: string }
export interface ResultPayload {
  outcome: 'win' | 'lose'
  reason?: string
  durationMs?: number
  winnerId?: string
  loserId?: string
}
export interface ErrorPayload { message: string }

// WebRTC 信令
export type SignalKind = 'offer' | 'answer' | 'ice'
export interface SignalPayload { kind: SignalKind; data: RTCSessionDescriptionInit | RTCIceCandidateInit }

// 微笑状态分档（与 smileScore.ts scoreToStatus 保持完全一致：20/40/60）
// stable: score<=20 😐 ｜ smile: 20<score<=40 😬 ｜ grin: 40<score<=60 🙂 ｜ broke: score>60 😄
export type SmileStatus = 'stable' | 'smile' | 'grin' | 'broke'

// 表情检测关键点
export interface Landmark { x: number; y: number }
export interface FaceResult { landmarks: Landmark[] }

// ── 商城系统 ──
export interface ShopItem {
  id: string
  emoji: string
  name: string
  desc: string
  price: number
}

export interface UserInfo {
  clientId: string
  coins: number
  lastCheckin: string | null
  canCheckin: boolean
  items: Record<string, number>
}
