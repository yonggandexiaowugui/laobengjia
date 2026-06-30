import { useState, useRef, useCallback, useEffect } from 'react'
import type { Role, SignalPayload } from '../types'

const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.qq.com:3478' },
  { urls: 'stun:stun.miwifi.com:3478' },
  { urls: 'stun:stun.chat.bilibili.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
]

function getIceServers(): RTCIceServer[] {
  try {
    const custom = (window as any).__ICE_SERVERS__
    if (Array.isArray(custom) && custom.length > 0) {
      return custom
    }
  } catch {}
  return DEFAULT_ICE_SERVERS
}

// WebRTC P2P 视频，信令经 room-server WebSocket 中转
// 简化方案：host 主动 offer，guest 被动 answer（避免 perfect negotiation 复杂时序）
export function useWebRTC() {
  const pcRef = useRef<RTCPeerConnection | null>(null)
  const sendSignalRef = useRef<((p: SignalPayload) => void) | null>(null)
  const roleRef = useRef<Role>('host')
  const offerTimerRef = useRef<number | null>(null)
  const offerRetriesRef = useRef(0)
  // 信号缓冲：PC 还没初始化时收到的信号暂存，init 后重放
  const pendingSignalsRef = useRef<SignalPayload[]>([])

  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null)
  const [connected, setConnected] = useState(false)

  // host 端：主动 createOffer 并发送
  const tryOffer = useCallback(async () => {
    const pc = pcRef.current
    if (!pc) return
    if (pc.signalingState !== 'stable') {
      console.log('[rtc] skip offer, signalingState =', pc.signalingState)
      return
    }
    try {
      const offer = await pc.createOffer()
      await pc.setLocalDescription(offer)
      sendSignalRef.current?.({ kind: 'offer', data: pc.localDescription!.toJSON() })
      console.log('[rtc] sent offer')
    } catch (e) {
      console.warn('[rtc] createOffer failed:', e)
      if (offerRetriesRef.current < 5) {
        offerRetriesRef.current += 1
        offerTimerRef.current = window.setTimeout(tryOffer, 800)
      }
    }
  }, [])

  // 处理收到的信令
  const handleSignal = useCallback(async (p: SignalPayload) => {
    const pc = pcRef.current
    if (!pc) {
      pendingSignalsRef.current.push(p)
      console.log('[rtc] buffered signal:', p.kind, 'pending =', pendingSignalsRef.current.length)
      return
    }
    try {
      if (p.kind === 'offer') {
        if (pc.signalingState !== 'stable' && pc.signalingState !== 'have-remote-offer') {
          console.warn('[rtc] ignore offer, signalingState =', pc.signalingState)
          return
        }
        await pc.setRemoteDescription(p.data as RTCSessionDescriptionInit)
        const answer = await pc.createAnswer()
        await pc.setLocalDescription(answer)
        sendSignalRef.current?.({ kind: 'answer', data: pc.localDescription!.toJSON() })
        console.log('[rtc] sent answer')
      } else if (p.kind === 'answer') {
        if (pc.signalingState === 'have-local-offer') {
          await pc.setRemoteDescription(p.data as RTCSessionDescriptionInit)
          console.log('[rtc] set remote answer')
        } else {
          console.warn('[rtc] ignore answer, signalingState =', pc.signalingState)
        }
      } else if (p.kind === 'ice') {
        try {
          await pc.addIceCandidate(p.data as RTCIceCandidateInit)
        } catch (e) {
          console.warn('[rtc] addIceCandidate failed:', e)
        }
      }
    } catch (e) {
      console.warn('[rtc] handleSignal error:', e, p.kind)
    }
  }, [])

  // 处理缓冲的信号（PC 初始化后调用）
  const flushPendingSignals = useCallback(async () => {
    const pc = pcRef.current
    if (!pc) return
    const queued = pendingSignalsRef.current.splice(0)
    for (const p of queued) {
      await handleSignal(p)
    }
  }, [handleSignal])

  const init = useCallback(
    (role: Role, localStream: MediaStream, sendSignal: (p: SignalPayload) => void) => {
      if (pcRef.current) {
        try { pcRef.current.close() } catch { /* ignore */ }
        pcRef.current = null
        setRemoteStream(null)
        setConnected(false)
      }
      if (offerTimerRef.current) {
        clearTimeout(offerTimerRef.current)
        offerTimerRef.current = null
      }
      offerRetriesRef.current = 0

      sendSignalRef.current = sendSignal
      roleRef.current = role

      const pc = new RTCPeerConnection({ iceServers: getIceServers() })
      pcRef.current = pc

      localStream.getTracks().forEach((t) => pc.addTrack(t, localStream))

      pc.ontrack = (e) => {
        console.log('[rtc] ontrack:', e.streams[0]?.id, 'tracks:', e.streams[0]?.getTracks().length)
        setRemoteStream(e.streams[0])
      }

      pc.onicecandidate = (e) => {
        if (e.candidate) {
          sendSignalRef.current?.({ kind: 'ice', data: e.candidate.toJSON() })
        }
      }

      pc.oniceconnectionstatechange = () => {
        console.log('[rtc] ice state =', pc.iceConnectionState)
      }
      pc.onconnectionstatechange = () => {
        const s = pc.connectionState
        console.log('[rtc] connection state =', s)
        setConnected(s === 'connected')
        if (s === 'failed' || s === 'disconnected') {
          console.warn('[rtc] connection', s, '→ clear remote stream')
          setRemoteStream(null)
          if (s === 'failed') {
            try { pc.restartIce() } catch { /* ignore */ }
          }
        }
      }

      // init 后：先 flush 缓冲信号（其中可能已经有对端的 offer）
      flushPendingSignals()
    },
    [flushPendingSignals],
  )

  const close = useCallback(() => {
    if (offerTimerRef.current) {
      clearTimeout(offerTimerRef.current)
      offerTimerRef.current = null
    }
    pcRef.current?.getSenders().forEach((s) => {
      try { s.track?.stop() } catch { /* ignore */ }
    })
    pcRef.current?.close()
    pcRef.current = null
    pendingSignalsRef.current = []
    setRemoteStream(null)
    setConnected(false)
  }, [])

  useEffect(() => {
    return () => {
      if (offerTimerRef.current) clearTimeout(offerTimerRef.current)
      pcRef.current?.close()
      pcRef.current = null
      pendingSignalsRef.current = []
    }
  }, [])

  return { init, handleSignal, tryOffer, remoteStream, connected, close }
}
