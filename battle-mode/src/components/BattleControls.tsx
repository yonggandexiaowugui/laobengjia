import { Flag, MessageCircle, Zap } from 'lucide-react'

interface Props {
  onSurrender: () => void
  onTaunt: () => void
  onItem: () => void
  disabled?: boolean
  itemCount?: number  // 道具库存总数
}

// 底部操作栏：投降 / 嘲讽 / 道具
export function BattleControls({ onSurrender, onTaunt, onItem, disabled, itemCount = 0 }: Props) {
  return (
    <div className="battle-controls">
      <button className="btn btn-danger" onClick={onSurrender} disabled={disabled}>
        <Flag size={18} /> 投降
      </button>
      <button className="btn btn-secondary" onClick={onTaunt} disabled={disabled}>
        <MessageCircle size={18} /> 嘲讽
      </button>
      <button
        className="btn btn-ghost"
        onClick={onItem}
        disabled={disabled || itemCount === 0}
        title={itemCount === 0 ? '库存为空，先去商城购买' : `剩余 ${itemCount} 个道具`}
      >
        <Zap size={18} /> 道具{itemCount > 0 && ` (${itemCount})`}
      </button>
    </div>
  )
}
