import { useEffect, useState, useCallback } from 'react'

// 道具视觉干扰效果覆盖层
// 收到对手发来的道具时，在画面上播放对应动画

export type ItemEffect =
  | { type: 'bomb' }
  | { type: 'rose' }
  | { type: 'chicken' }
  | { type: 'ghost' }
  | { type: 'gift' }
  | null

const CHICKEN_SOUPS = [
  '🐔 人生如逆旅，我亦是行人',
  '🐔 笑一笑，十年少',
  '🐔 绷住，你就赢了',
  '🐔 别笑，想想你的银行卡',
]

export function ItemEffectLayer({ effect }: { effect: ItemEffect }) {
  const [petals, setPetals] = useState<number[]>([])

  useEffect(() => {
    if (effect?.type === 'rose') {
      setPetals(Array.from({ length: 20 }, (_, i) => i))
      const t = setTimeout(() => setPetals([]), 3000)
      return () => clearTimeout(t)
    }
  }, [effect])

  if (!effect) return null

  if (effect.type === 'bomb') {
    return (
      <>
        <div className="effect-overlay effect-flash" />
        <div className="effect-overlay">
          <span className="effect-text">💥</span>
        </div>
      </>
    )
  }

  if (effect.type === 'rose') {
    return (
      <div className="effect-petals">
        {petals.map((i) => (
          <span
            key={i}
            className="petal"
            style={{
              left: `${(i * 5) % 100}%`,
              animationDelay: `${(i * 0.15) % 2}s`,
            }}
          >
            🌹
          </span>
        ))}
      </div>
    )
  }

  if (effect.type === 'chicken') {
    return (
      <div className="effect-overlay">
        <span className="effect-text" style={{ fontSize: 28 }}>
          {CHICKEN_SOUPS[Math.floor(Math.random() * CHICKEN_SOUPS.length)]}
        </span>
      </div>
    )
  }

  if (effect.type === 'ghost') {
    return (
      <div className="effect-overlay">
        <span className="effect-ghost">👻</span>
      </div>
    )
  }

  if (effect.type === 'gift') {
    // 随机效果
    const gifts = ['🎉', '🎊', '✨', '🎁']
    return (
      <div className="effect-overlay">
        <span className="effect-text">{gifts[Math.floor(Math.random() * gifts.length)]}</span>
      </div>
    )
  }

  return null
}

// 解析收到的 emoji 消息，判断是否为道具效果
export function parseItemEffect(content: string): ItemEffect {
  if (content.includes('💣')) return { type: 'bomb' }
  if (content.includes('🌹')) return { type: 'rose' }
  if (content.includes('🐔')) return { type: 'chicken' }
  if (content.includes('👻')) return { type: 'ghost' }
  if (content.includes('🎁')) return { type: 'gift' }
  return null
}

// hook: 管理道具效果状态
export function useItemEffect() {
  const [effect, setEffect] = useState<ItemEffect>(null)

  const triggerEffect = useCallback((e: ItemEffect) => {
    if (!e) return
    setEffect(e)
    // 1.5s 后清除（动画播完）
    setTimeout(() => setEffect(null), 1500)
  }, [])

  return { effect, triggerEffect }
}
