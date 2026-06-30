import { useGameStore } from '../store/gameStore'

// 结果页：显示胜负 + 双方数据对比，只提供"返回大厅"（重新创建房间）
export function Result() {
  const result = useGameStore((s) => s.result)
  const clientId = useGameStore((s) => s.clientId)
  const myDurationMs = useGameStore((s) => s.myDurationMs)
  const myMaxScore = useGameStore((s) => s.myMaxScore)
  const oppScore = useGameStore((s) => s.oppScore)

  const win = result?.winnerId === clientId
  const mySec = Math.floor(myDurationMs / 1000)

  const handleHome = () => {
    useGameStore.getState().reset()
    // 整页跳转：BattleRoom 卸载时 cleanup 会关闭 WS + WebRTC
    window.location.href = '/'
  }

  return (
    <div className="screen">
      <div className="container result-container">
        <div className={`result-icon ${win ? 'win' : 'lose'}`}>{win ? '🎉' : '😅'}</div>
        <h2 className={`result-title ${win ? 'win' : 'lose'}`}>
          {win ? '你赢了！' : '你绷不住了！'}
        </h2>
        <p className="result-message">
          {result?.reason === 'surrender'
            ? '你选择了投降，对手获胜。'
            : result?.reason === 'opponent-left'
              ? '对手掉线，你赢了。'
              : result?.reason === 'broke'
                ? '嘴角没绷住，AI裁判响哨了。'
                : win
                  ? '稳得像冰箱里的西瓜。'
                  : '破功不可怕，下把把面子绷回来。'}
        </p>

        <div className="result-stats">
          <div className="result-stat">
            <span className="result-stat-value">{mySec}</span>
            <span className="result-stat-label">坚持秒数</span>
          </div>
          <div className="result-stat">
            <span className="result-stat-value">{Math.round(myMaxScore)}</span>
            <span className="result-stat-label">我的最高指数</span>
          </div>
          <div className="result-stat">
            <span className="result-stat-value">{Math.round(oppScore)}</span>
            <span className="result-stat-label">对手最后指数</span>
          </div>
        </div>

        <button className="btn btn-primary btn-block" onClick={handleHome}>
          返回大厅
        </button>
      </div>
    </div>
  )
}
