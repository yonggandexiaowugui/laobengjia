import { useRef, useCallback } from 'react'
import { RoomClient } from '../lib/roomClient'
import { useGameStore } from '../store/gameStore'
import type {
  WSMessage, StartPayload, ProgressPayload, EmojiPayload,
  ResultPayload, RoomState, SignalPayload, Role,
} from '../types'

// room-server WebSocket 协议封装
export function useRoomSocket() {
  const clientRef = useRef<RoomClient | null>(null)
  // 信令回调由 useWebRTC 注入
  const signalHandlerRef = useRef<((p: SignalPayload) => void) | null>(null)

  const setSignalHandler = useCallback((h: ((p: SignalPayload) => void) | null) => {
    signalHandlerRef.current = h
  }, [])

  const connect = useCallback((roomId: string, clientId: string, role: Role) => {
    if (clientRef.current) clientRef.current.close()
    const store = useGameStore
    const client = new RoomClient({
      roomId,
      clientId,
      role,
      onMessage: (msg: WSMessage) => {
        switch (msg.type) {
          case 'room_state': {
            const s = msg.payload as RoomState
            store.getState().setRoomState(s)
            break
          }
          case 'start': {
            const p = msg.payload as StartPayload
            store.getState().startCountdown(p.startAtMs, p.countdownMs)
            break
          }
          case 'progress': {
            const p = msg.payload as ProgressPayload
            store.getState().updateOpponent(p.score, p.status)
            break
          }
          case 'emoji': {
            const p = msg.payload as EmojiPayload
            store.getState().addTaunt(p.content)
            break
          }
          case 'result': {
            const p = msg.payload as ResultPayload
            store.getState().setResult(p)
            break
          }
          case 'signal': {
            const p = msg.payload as SignalPayload
            signalHandlerRef.current?.(p)
            break
          }
          case 'error': {
            console.warn('[room] error:', msg.payload)
            break
          }
          default:
            break
        }
      },
    })
    clientRef.current = client
    client.connect()
  }, [])

  const send = useCallback((msg: Parameters<RoomClient['send']>[0]) => {
    clientRef.current?.send(msg)
  }, [])

  const close = useCallback(() => {
    clientRef.current?.close()
    clientRef.current = null
  }, [])

  return { connect, send, close, setSignalHandler }
}
