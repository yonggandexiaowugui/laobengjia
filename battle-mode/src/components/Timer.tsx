import { useState, useEffect } from 'react'

interface Props {
  /** 是否处于 playing 状态；进入 playing 时开始计时 */
  running: boolean
}

// 计时器：用本地时钟，从 playing 开始累加秒数
// 不依赖 server 时间戳，避免 server-client 时钟偏差
export function Timer({ running }: Props) {
  const [sec, setSec] = useState(0)

  useEffect(() => {
    if (!running) {
      setSec(0)
      return
    }
    const startTime = Date.now()
    const tick = () => {
      setSec(Math.max(0, Math.floor((Date.now() - startTime) / 1000)))
    }
    tick()
    const id = window.setInterval(tick, 200)
    return () => clearInterval(id)
  }, [running])

  return (
    <div className="timer">
      <span className="timer-value">{sec}</span>
      <span className="timer-unit">秒</span>
    </div>
  )
}
