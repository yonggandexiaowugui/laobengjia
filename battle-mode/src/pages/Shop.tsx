import { useEffect, useState } from 'react'
import { useGameStore } from '../store/gameStore'
import { fetchUserInfo, fetchShopItems, buyItem, checkin } from '../lib/shopApi'

// 商城页：显示绷币余额、道具列表、购买、签到
export function Shop() {
  const clientId = useGameStore((s) => s.clientId)
  const userInfo = useGameStore((s) => s.userInfo)
  const shopItems = useGameStore((s) => s.shopItems)
  const setUserInfo = useGameStore((s) => s.setUserInfo)
  const setShopItems = useGameStore((s) => s.setShopItems)
  const updateCoins = useGameStore((s) => s.updateCoins)
  const updateItems = useGameStore((s) => s.updateItems)

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [buying, setBuying] = useState<string | null>(null)
  const [checkinMsg, setCheckinMsg] = useState<string | null>(null)
  const [checkinDone, setCheckinDone] = useState(false)

  useEffect(() => {
    void (async () => {
      setLoading(true)
      try {
        const [info, items] = await Promise.all([
          fetchUserInfo(clientId),
          fetchShopItems(),
        ])
        setUserInfo(info)
        setShopItems(items)
        setCheckinDone(!info.canCheckin)
      } catch (e) {
        setError(e instanceof Error ? e.message : '加载失败')
      } finally {
        setLoading(false)
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId])

  const handleBuy = async (itemId: string) => {
    setBuying(itemId)
    setError(null)
    try {
      const res = await buyItem(clientId, itemId)
      updateCoins(res.coins)
      updateItems(res.items)
    } catch (e) {
      setError(e instanceof Error ? e.message : '购买失败')
    } finally {
      setBuying(null)
    }
  }

  const handleCheckin = async () => {
    setError(null)
    try {
      const res = await checkin(clientId)
      updateCoins(res.coins)
      setCheckinDone(true)
      setCheckinMsg(`签到成功！获得 ${res.reward} 绷币`)
      setTimeout(() => setCheckinMsg(null), 3000)
    } catch (e) {
      setError(e instanceof Error ? e.message : '签到失败')
    }
  }

  const handleBack = () => {
    // 开发环境回主界面（8080）；生产环境回根路径
    const isDev = location.hostname === 'localhost' || location.hostname === '127.0.0.1'
    window.location.href = isDev ? 'http://localhost:8080' : '/'
  }

  if (loading) {
    return (
      <div className="screen">
        <div className="container">
          <p className="hint-text">加载中...</p>
        </div>
      </div>
    )
  }

  return (
    <div className="screen">
      <div className="container">
        <h2 className="screen-title">商城</h2>

        {/* 绷币余额 + 签到 */}
        <div className="shop-wallet">
          <div className="wallet-balance">
            <span className="wallet-icon">🪙</span>
            <span className="wallet-value">{userInfo?.coins ?? 0}</span>
            <span className="wallet-label">绷币</span>
          </div>
          <button
            className={`btn btn-sm ${checkinDone ? 'btn-secondary' : 'btn-primary'}`}
            onClick={handleCheckin}
            disabled={checkinDone}
          >
            {checkinDone ? '✓ 已签到' : '📅 签到 +1000'}
          </button>
        </div>

        {checkinMsg && <p className="checkin-msg">{checkinMsg}</p>}
        {error && <p className="error-text">{error}</p>}

        {/* 道具列表 */}
        <div className="shop-item-list">
          {shopItems.map((item) => {
            const owned = userInfo?.items?.[item.id] ?? 0
            const canAfford = (userInfo?.coins ?? 0) >= item.price
            return (
              <div key={item.id} className="shop-item-card">
                <div className="shop-item-icon">{item.emoji}</div>
                <div className="shop-item-body">
                  <div className="shop-item-name">{item.name}</div>
                  <div className="shop-item-desc">{item.desc}</div>
                  <div className="shop-item-owned">已有 {owned} 个</div>
                </div>
                <div className="shop-item-action">
                  <div className="shop-item-price">{item.price} 🪙</div>
                  <button
                    className="btn btn-sm btn-primary"
                    onClick={() => handleBuy(item.id)}
                    disabled={!canAfford || buying === item.id}
                  >
                    {buying === item.id ? '...' : '购买'}
                  </button>
                </div>
              </div>
            )
          })}
        </div>

        <button className="btn btn-secondary btn-block" onClick={handleBack} style={{ marginTop: 16 }}>
          返回
        </button>
      </div>
    </div>
  )
}
