import type { SmileStatus } from '../types'

interface Props {
  score: number
  status: SmileStatus
}

const STATUS_COLOR: Record<SmileStatus, string> = {
  stable: '#10B981',
  smile: '#F59E0B',
  grin: '#F59E0B',
  broke: '#F43F5E',
}

// 微笑指数进度条，对齐单人页 meter 样式
export function SmileBar({ score, status }: Props) {
  return (
    <div className="smile-bar">
      <div className="smile-bar-label">微笑指数</div>
      <div className="smile-bar-track">
        <div
          className="smile-bar-fill"
          style={{ width: `${Math.min(100, Math.max(0, score))}%`, background: STATUS_COLOR[status] }}
        />
      </div>
      <div className="smile-bar-value">{Math.round(score)}%</div>
    </div>
  )
}
