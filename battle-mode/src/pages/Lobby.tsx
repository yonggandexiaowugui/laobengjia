import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Plus, LogIn } from 'lucide-react'

// 从用户输入中提取房间号，支持多种格式：
// - 纯房间号: BZOD5JD1Q7XHIQ
// - 完整URL: http://localhost:5174/?room=BZOD5JD1Q7XHIQ
// - 短URL:   ?room=BZOD5JD1Q7XHIQ
// - 带role:  ?room=BZOD5JD1Q7XHIQ&role=host
function extractRoomId(input: string): string {
  const trimmed = input.trim()
  if (!trimmed) return ''

  // 如果是 URL，尝试用 URL/正则解析
  if (trimmed.includes('?') || trimmed.includes('://') || trimmed.startsWith('localhost')) {
    try {
      // 补全协议以便 URL 解析
      const urlString = trimmed.includes('://') ? trimmed : `http://${trimmed}`
      const url = new URL(urlString)
      const roomParam = url.searchParams.get('room')
      if (roomParam) return roomParam.trim()
    } catch {
      // URL 解析失败，用正则兜底
    }
    // 正则兜底：匹配 room= 后面的值
    const match = trimmed.match(/[?&]room=([^&?#]+)/i)
    if (match) return decodeURIComponent(match[1]).trim()
  }

  // 默认当作纯房间号
  return trimmed
}

// 大厅：创建房间 / 加入房间
export function Lobby() {
  const navigate = useNavigate()
  const [inputRoom, setInputRoom] = useState('')
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const createRoom = async () => {
    setCreating(true)
    setError(null)
    try {
      const res = await fetch('/rooms', { method: 'POST' })
      if (!res.ok) throw new Error('创建房间失败')
      const data = await res.json()
      navigate(`/?room=${data.roomId}&role=host`)
    } catch (e) {
      setError(e instanceof Error ? e.message : '创建失败')
    } finally {
      setCreating(false)
    }
  }

  const joinRoom = () => {
    const id = extractRoomId(inputRoom)
    if (!id) {
      setError('请输入房间号')
      return
    }
    setError(null)
    navigate(`/?room=${encodeURIComponent(id)}&role=guest`)
  }

  return (
    <div className="screen">
      <div className="container">
        <h1 className="title">老绷家</h1>
        <p className="subtitle">好友对战 · 绷住不笑</p>

        <div className="lobby-card">
          <button className="btn btn-primary btn-block" onClick={createRoom} disabled={creating}>
            <Plus size={20} /> {creating ? '创建中...' : '创建房间'}
          </button>

          <div className="divider">或</div>

          <input
            className="input"
            placeholder="输入房间号"
            value={inputRoom}
            onChange={(e) => setInputRoom(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && joinRoom()}
          />
          <button className="btn btn-secondary btn-block" onClick={joinRoom}>
            <LogIn size={20} /> 加入房间
          </button>

          {error && <p className="error-text">{error}</p>}
        </div>

        <p className="privacy-text">🔒 摄像头数据仅本地AI识别，视频P2P端到端</p>
      </div>
    </div>
  )
}
