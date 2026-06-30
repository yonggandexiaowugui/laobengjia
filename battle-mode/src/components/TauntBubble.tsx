import { AnimatePresence, motion } from 'framer-motion'
import { useGameStore } from '../store/gameStore'

// 嘲讽气泡层，叠加在对手画面上
export function TauntBubble() {
  const taunts = useGameStore((s) => s.taunts)
  return (
    <div className="taunt-layer">
      <AnimatePresence>
        {taunts.map((t) => (
          <motion.div
            key={t.id}
            className="taunt-bubble"
            initial={{ opacity: 0, scale: 0.5, y: 30 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.5, y: -20 }}
            transition={{ type: 'spring', stiffness: 300, damping: 20 }}
          >
            {t.content}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  )
}
