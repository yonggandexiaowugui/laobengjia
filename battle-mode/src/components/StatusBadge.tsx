import type { SmileStatus } from '../types'
import { STATUS_TEXT } from '../lib/smileScore'

interface Props {
  status: SmileStatus
}

// 状态标签，沿用现网 4 档文案
export function StatusBadge({ status }: Props) {
  return <div className={`status-badge status-${status}`}>{STATUS_TEXT[status]}</div>
}
