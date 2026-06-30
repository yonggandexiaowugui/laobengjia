import { create } from 'zustand'
import type { RoomState, SmileStatus, ResultPayload, Role, ShopItem, UserInfo } from '../types'

interface Taunt { id: number; content: string }

interface GameStore {
  // 房间
  roomId: string | null
  clientId: string
  role: Role
  roomState: RoomState | null

  // 对战状态机
  status: 'idle' | 'lobby' | 'countdown' | 'playing' | 'settled'
  startAtMs: number
  countdownMs: number

  // 自己
  myScore: number
  myStatus: SmileStatus
  myBaseline: number
  myMaxScore: number
  myDurationMs: number

  // 对手
  oppScore: number
  oppStatus: SmileStatus
  oppOnline: boolean

  // 结果
  result: ResultPayload | null

  // 嘲讽气泡
  taunts: Taunt[]

  // ── 商城系统 ──
  userInfo: UserInfo | null
  shopItems: ShopItem[]
  shopLoading: boolean

  // actions
  setRoomInfo: (roomId: string, role: Role) => void
  setRoomState: (s: RoomState) => void
  startCountdown: (startAtMs: number, countdownMs: number) => void
  setPlaying: () => void
  setMyBaseline: (b: number) => void
  updateMyScore: (score: number) => void
  setMyDuration: (ms: number) => void
  updateOpponent: (score: number, status: SmileStatus) => void
  addTaunt: (content: string) => void
  removeTaunt: (id: number) => void
  setResult: (r: ResultPayload) => void
  reset: () => void

  // 商城 actions
  setUserInfo: (u: UserInfo) => void
  setShopItems: (items: ShopItem[]) => void
  setShopLoading: (b: boolean) => void
  updateCoins: (coins: number) => void
  updateItems: (items: Record<string, number>) => void
  decItem: (itemId: string) => void
}

let tauntId = 0

// 状态分档阈值（与 smileScore.ts 保持完全一致：20/40/60）
function statusFromScore(score: number): SmileStatus {
  if (score > 60) return 'broke'
  if (score > 40) return 'grin'
  if (score > 20) return 'smile'
  return 'stable'
}

export const useGameStore = create<GameStore>((set) => ({
  roomId: null,
  clientId: (() => {
    // 用 sessionStorage 隔离不同 tab，每个 tab 独立的 clientId
    // 这样本机双开测试时 host/guest 互不干扰；
    // 同一 tab 刷新后 clientId 保持稳定，能找回数据库里的绷币/道具
    const key = 'laobengjia_client_id'
    let id = sessionStorage.getItem(key)
    if (!id) {
      id = crypto.randomUUID()
      sessionStorage.setItem(key, id)
    }
    return id
  })(),
  role: 'host',
  roomState: null,
  status: 'idle',
  startAtMs: 0,
  countdownMs: 3000,
  myScore: 0,
  myStatus: 'stable',
  myBaseline: 0,
  myMaxScore: 0,
  myDurationMs: 0,
  oppScore: 0,
  oppStatus: 'stable',
  oppOnline: false,
  result: null,
  taunts: [],

  // 商城系统
  userInfo: null,
  shopItems: [],
  shopLoading: false,

  setRoomInfo: (roomId, role) => set({ roomId, role }),
  setRoomState: (s) => set((st) => ({
    roomState: s,
    oppOnline: s.players.some((p) => p.clientId !== st.clientId && p.online),
    status: st.status === 'idle' ? 'lobby' : st.status,
  })),
  startCountdown: (startAtMs, countdownMs) => set({ status: 'countdown', startAtMs, countdownMs }),
  setPlaying: () => set({ status: 'playing' }),
  setMyBaseline: (b) => set({ myBaseline: b }),
  updateMyScore: (score) => set((st) => ({
    myScore: score,
    myStatus: statusFromScore(score),
    myMaxScore: Math.max(st.myMaxScore, score),
  })),
  setMyDuration: (ms) => set({ myDurationMs: ms }),
  updateOpponent: (score, status) => set({ oppScore: score, oppStatus: status }),
  addTaunt: (content) => set((st) => {
    const id = ++tauntId
    window.setTimeout(() => useGameStore.getState().removeTaunt(id), 4000)
    return { taunts: [...st.taunts, { id, content }] }
  }),
  removeTaunt: (id) => set((st) => ({ taunts: st.taunts.filter((t) => t.id !== id) })),
  setResult: (r) => set({ result: r, status: 'settled' }),
  reset: () => set({
    roomId: null, roomState: null, status: 'idle', startAtMs: 0, countdownMs: 3000,
    myScore: 0, myStatus: 'stable', myBaseline: 0, myMaxScore: 0, myDurationMs: 0,
    oppScore: 0, oppStatus: 'stable', oppOnline: false, result: null, taunts: [],
  }),

  // ── 商城 actions ──
  setUserInfo: (u) => set({ userInfo: u }),
  setShopItems: (items) => set({ shopItems: items }),
  setShopLoading: (b) => set({ shopLoading: b }),
  updateCoins: (coins) => set((st) => ({
    userInfo: st.userInfo ? { ...st.userInfo, coins } : st.userInfo,
  })),
  updateItems: (items) => set((st) => ({
    userInfo: st.userInfo ? { ...st.userInfo, items } : st.userInfo,
  })),
  decItem: (itemId) => set((st) => {
    if (!st.userInfo) return st
    const items = { ...st.userInfo.items }
    if (items[itemId]) items[itemId] = Math.max(0, items[itemId] - 1)
    return { userInfo: { ...st.userInfo, items } }
  }),
}))
