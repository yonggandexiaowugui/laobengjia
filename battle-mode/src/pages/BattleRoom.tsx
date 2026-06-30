import { useEffect, useRef, useState } from 'react'
import { useGameStore } from '../store/gameStore'
import { useCamera } from '../hooks/useCamera'
import { useFaceDetection } from '../hooks/useFaceDetection'
import { useRoomSocket } from '../hooks/useRoomSocket'
import { useWebRTC } from '../hooks/useWebRTC'
import { calculateSmileScore, smoothScore, medianBaseline, scoreToStatus } from '../lib/smileScore'
import type { Role } from '../types'
import { CameraView } from '../components/CameraView'
import { SmileBar } from '../components/SmileBar'
import { Timer } from '../components/Timer'
import { StatusBadge } from '../components/StatusBadge'
import { BattleControls } from '../components/BattleControls'
import { TauntBubble } from '../components/TauntBubble'
import { Result } from './Result'
import { ItemEffectLayer, parseItemEffect, useItemEffect } from '../components/ItemEffectLayer'
import { useItem as useShopItem, fetchUserInfo } from '../lib/shopApi'

interface Props {
  roomId: string
}

const SMILE_THRESHOLD = 60
const SMILE_HOLD_MS = 500
const DETECT_INTERVAL = 100
const SEND_INTERVAL = 200
const TAUNTS = ['😏 你快绷不住了', '😝 就这？', '🤣 别忍了', '😂 看你能撑多久']
const SHOP_ITEMS = [
  { id: 'bomb', emoji: '💣', name: '炸弹' },
  { id: 'rose', emoji: '🌹', name: '玫瑰' },
  { id: 'chicken', emoji: '🐔', name: '鸡汤' },
  { id: 'ghost', emoji: '👻', name: '惊吓' },
  { id: 'gift', emoji: '🎁', name: '礼物' },
]

function playBeep() {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    const ctx = new Ctx()
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.frequency.value = 880
    gain.gain.value = 0.1
    osc.start()
    osc.stop(ctx.currentTime + 0.2)
  } catch {
    // ignore
  }
}

export function BattleRoom({ roomId }: Props) {
  const role = (new URLSearchParams(location.search).get('role') as Role) || 'host'

  // 初始化房间信息
  useEffect(() => {
    useGameStore.getState().reset()
    useGameStore.getState().setRoomInfo(roomId, role)
  }, [roomId, role])

  const { stream, error: camError, start: startCamera } = useCamera()
  const {
    ready: faceReady,
    loading: faceLoading,
    error: faceError,
    load: loadFace,
    detect,
  } = useFaceDetection()
  const { connect, send, close: closeSocket, setSignalHandler } = useRoomSocket()
  const { init: initWebRTC, handleSignal, tryOffer, remoteStream, close: closeWebRTC } = useWebRTC()

  // 订阅 store
  const clientId = useGameStore((s) => s.clientId)
  const status = useGameStore((s) => s.status)
  const roomState = useGameStore((s) => s.roomState)
  const oppOnline = useGameStore((s) => s.oppOnline)
  const myScore = useGameStore((s) => s.myScore)
  const myStatus = useGameStore((s) => s.myStatus)
  const oppScore = useGameStore((s) => s.oppScore)
  const oppStatus = useGameStore((s) => s.oppStatus)
  const result = useGameStore((s) => s.result)
  const taunts = useGameStore((s) => s.taunts)
  const userInfo = useGameStore((s) => s.userInfo)

  const localVideoRef = useRef<HTMLVideoElement>(null)
  const baselineSamplesRef = useRef<number[]>([])
  const smoothRef = useRef(0)
  const holdStartRef = useRef(0)
  const lastSendRef = useRef(0)
  const detectingRef = useRef(false)
  const faceReadyRef = useRef(false)
  const [countdownLeft, setCountdownLeft] = useState(3)
  const [faceMissing, setFaceMissing] = useState(false)
  const [copied, setCopied] = useState(false)
  const { effect: itemEffect, triggerEffect } = useItemEffect()

  // 1. 启动摄像头 + 加载模型 + 连 WS + 加载用户库存
  useEffect(() => {
    let cancelled = false
    void (async () => {
      const s = await startCamera()
      if (!s || cancelled) return
      await loadFace()
      if (cancelled) return
      connect(roomId, clientId, role)
      // 加载用户信息（绷币 + 道具库存）
      try {
        const info = await fetchUserInfo(clientId)
        useGameStore.getState().setUserInfo(info)
      } catch { /* 非致命 */ }
    })()
    return () => {
      cancelled = true
      closeSocket()
      closeWebRTC()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 2. 信令处理注册
  useEffect(() => {
    setSignalHandler(handleSignal)
  }, [handleSignal, setSignalHandler])

  // 同步 faceReady 到 ref（避免倒计时 useEffect 依赖 faceReady 导致重启）
  useEffect(() => {
    faceReadyRef.current = faceReady
  }, [faceReady])

  // 监听 taunts：收到道具消息时触发视觉干扰效果
  const lastTauntIdRef = useRef(0)
  useEffect(() => {
    if (taunts.length === 0) return
    const latest = taunts[taunts.length - 1]
    if (latest.id <= lastTauntIdRef.current) return
    lastTauntIdRef.current = latest.id
    const eff = parseItemEffect(latest.content)
    if (eff) triggerEffect(eff)
  }, [taunts, triggerEffect])

  // 3. WebRTC init —— 只要摄像头就绪就初始化（不依赖 faceReady）
  useEffect(() => {
    if (stream) {
      initWebRTC(role, stream, (p) => send({ type: 'signal', payload: p }))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stream])

  // 3b. host 端：等对手在线后主动发 offer（避免对手还没连上 WS 时 offer 被丢弃）
  useEffect(() => {
    if (oppOnline && role === 'host') {
      tryOffer()
    }
  }, [oppOnline, role, tryOffer])

  // 4. 倒计时 + 校准采样（纯计数器实现，不依赖时间戳，deps 只有 status）
  useEffect(() => {
    if (status !== 'countdown') return
    baselineSamplesRef.current = []
    smoothRef.current = 0
    holdStartRef.current = 0

    // 倒计时：3 → 2 → 1 → GO → playing
    let n = 3
    setCountdownLeft(n)
    const tick = window.setInterval(() => {
      n -= 1
      if (n > 0) {
        setCountdownLeft(n)
      } else {
        setCountdownLeft(0)
        window.clearInterval(tick)
        useGameStore.getState().setMyBaseline(medianBaseline(baselineSamplesRef.current))
        useGameStore.getState().setPlaying()
      }
    }, 1000)

    // 校准采样循环（与倒计时并行，采集基线）
    const sampleLoop = window.setInterval(async () => {
      const v = localVideoRef.current
      if (!v || !faceReadyRef.current || detectingRef.current) return
      detectingRef.current = true
      const lms = await detect(v)
      detectingRef.current = false
      if (lms) {
        baselineSamplesRef.current.push(calculateSmileScore(lms))
        setFaceMissing(false)
      } else {
        setFaceMissing(true)
      }
    }, DETECT_INTERVAL)

    return () => {
      window.clearInterval(tick)
      window.clearInterval(sampleLoop)
    }
  }, [status])

  // 5. 对战检测循环
  useEffect(() => {
    if (status !== 'playing') return
    // 用本地时钟：playing 开始的瞬间 = 现在
    const startTime = Date.now()
    const loop = window.setInterval(async () => {
      const v = localVideoRef.current
      if (!v || !faceReadyRef.current || detectingRef.current) return
      detectingRef.current = true
      const lms = await detect(v)
      detectingRef.current = false
      if (!lms) {
        setFaceMissing(true)
        return
      }
      setFaceMissing(false)
      const raw = calculateSmileScore(lms)
      const smooth = smoothScore(raw, smoothRef.current)
      smoothRef.current = smooth
      // 直接使用平滑后的原始分数（不再减去校准基线，避免校准偏差导致 0%）
      const display = Math.max(0, Math.min(100, smooth))
      useGameStore.getState().updateMyScore(display)
      useGameStore.getState().setMyDuration(Date.now() - startTime)

      const now = Date.now()
      if (now - lastSendRef.current >= SEND_INTERVAL) {
        lastSendRef.current = now
        send({ type: 'progress', payload: { score: display, status: scoreToStatus(display) } })
      }

      if (display > SMILE_THRESHOLD) {
        if (holdStartRef.current === 0) {
          holdStartRef.current = now
        } else if (now - holdStartRef.current >= SMILE_HOLD_MS) {
          send({
            type: 'result',
            payload: { outcome: 'lose', reason: 'broke', durationMs: now - startTime },
          })
          window.clearInterval(loop)
        }
      } else {
        holdStartRef.current = 0
      }
    }, DETECT_INTERVAL)
    return () => clearInterval(loop)
  }, [status, detect, send])

  // 已 settled → 结果页
  if (status === 'settled' && result) {
    return <Result />
  }

  const meReady = !!stream && faceReady
  const myPlayer = roomState?.players.find((p) => p.clientId === clientId)
  const meAlreadyReady = myPlayer?.ready

  const handleReady = () => send({ type: 'ready', payload: { ready: true } })
  const handleSurrender = () => {
    if (!confirm('确定投降吗？对方获胜')) return
    send({
      type: 'result',
      payload: { outcome: 'lose', reason: 'surrender', durationMs: useGameStore.getState().myDurationMs },
    })
  }
  const handleTaunt = () => {
    const content = TAUNTS[Math.floor(Math.random() * TAUNTS.length)]
    send({ type: 'emoji', payload: { content } })
  }
  const handleItem = async () => {
    // 从库存中选第一个有数量的道具使用
    if (!userInfo?.items) {
      alert('道具库存为空，请先到商城购买')
      return
    }
    const owned = SHOP_ITEMS.filter((it) => (userInfo.items[it.id] ?? 0) > 0)
    if (owned.length === 0) {
      alert('道具库存为空，请先到商城购买')
      return
    }
    const it = owned[Math.floor(Math.random() * owned.length)]
    // 扣减库存（先本地扣，再通知后端）
    useGameStore.getState().decItem(it.id)
    try { await useShopItem(clientId, it.id) } catch { /* 非致命 */ }
    // 发送给对手（emoji 消息会触发对手的画面效果）
    send({ type: 'emoji', payload: { content: `${it.emoji} ${it.name}！` } })
    playBeep()
  }

  const copyRoom = () => {
    const url = `${location.origin}/battle/?room=${roomId}&role=guest`
    navigator.clipboard?.writeText(url).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    })
  }

  // 加载中 / 错误
  if (camError || faceError) {
    return (
      <div className="screen">
        <div className="container">
          <p className="error-text">{camError || faceError}</p>
          <button className="btn btn-primary btn-block" onClick={() => window.location.reload()}>
            重试
          </button>
          <button className="btn btn-secondary btn-block" onClick={() => location.href = '/'} style={{ marginTop: 8 }}>
            返回大厅
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="screen battle-room">
      <div className="container">
        {/* 等待 / 准备阶段 */}
        {(status === 'idle' || status === 'lobby') && (
          <div className="waiting-view">
            <h2 className="screen-title">
              {role === 'host' ? '房间已创建' : '已加入房间'}
            </h2>
            <div className="room-id-box">
              <span className="room-id-label">房间号</span>
              <span className="room-id-value">{roomId}</span>
              {role === 'host' && (
                <button className="btn btn-ghost btn-sm" onClick={copyRoom}>
                  {copied ? '已复制' : '复制链接'}
                </button>
              )}
            </div>

            <div className="player-status-row">
              <div className={`player-chip ${meReady ? 'online' : ''}`}>
                你（{role === 'host' ? '房主' : '挑战者'}）
                {faceLoading && ' · 加载AI...'}
              </div>
              <div className={`player-chip ${oppOnline ? 'online' : 'offline'}`}>
                对手 {oppOnline ? '已在线' : '等待中...'}
              </div>
            </div>

            <CameraView ref={localVideoRef} stream={stream} mirror label="你的画面" />

            {!meReady && (
              <p className="hint-text">{faceLoading ? '正在加载AI模型...' : '正在启动摄像头...'}</p>
            )}
            {meReady && !oppOnline && <p className="hint-text">等待对手加入...</p>}
            {meReady && oppOnline && !meAlreadyReady && (
              <button className="btn btn-primary btn-block" onClick={handleReady}>
                准备好了
              </button>
            )}
            {meAlreadyReady && <p className="hint-text">已准备，等待对手...</p>}
          </div>
        )}

        {/* 倒计时阶段 */}
        {status === 'countdown' && (
          <div className="countdown-view">
            <CameraView ref={localVideoRef} stream={stream} mirror label="你" />
            <div className="countdown-big">{countdownLeft > 0 ? countdownLeft : 'GO!'}</div>
            <p className="hint-text">{faceMissing ? '❌ 请将面部对准摄像头' : '😐 校准中，保持正常表情'}</p>
          </div>
        )}

        {/* 对战阶段 */}
        {status === 'playing' && (
          <div className="playing-view">
            <div className="player-panel me-panel">
              <CameraView ref={localVideoRef} stream={stream} mirror label="你" />
              <div className="panel-info">
                <Timer running={status === 'playing'} />
                <SmileBar score={myScore} status={myStatus} />
                <StatusBadge status={myStatus} />
              </div>
            </div>

            <div className="vs-divider">
              <span className="vs-badge">VS</span>
              <span className="room-mini">#{roomId.slice(-6)}</span>
            </div>

            <div className="player-panel opp-panel">
              <div className="opp-camera-wrap">
                <CameraView stream={remoteStream} label="对手" />
                <TauntBubble />
              </div>
              <div className="panel-info">
                <SmileBar score={oppScore} status={oppStatus} />
                <StatusBadge status={oppStatus} />
              </div>
            </div>

            {faceMissing && <p className="face-warn">❌ 未检测到人脸，请对准摄像头</p>}

            <BattleControls
              onSurrender={handleSurrender}
              onTaunt={handleTaunt}
              onItem={handleItem}
              itemCount={Object.values(userInfo?.items ?? {}).reduce((a, b) => a + b, 0)}
            />
          </div>
        )}

        {/* 道具视觉干扰效果覆盖层 */}
        <ItemEffectLayer effect={itemEffect} />
      </div>
    </div>
  )
}
