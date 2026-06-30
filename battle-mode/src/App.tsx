import { useSearchParams } from 'react-router-dom'
import { Lobby } from './pages/Lobby'
import { BattleRoom } from './pages/BattleRoom'
import { Shop } from './pages/Shop'

// 路由：/shop → 商城；无 room 参数 → 大厅；有 ?room=&role= → 对战房间
export default function App() {
  const [params] = useSearchParams()
  const room = params.get('room')
  const page = params.get('page')

  if (page === 'shop') return <Shop />
  if (room) return <BattleRoom roomId={room} />
  return <Lobby />
}
