# 老绷家网页版 v2

全网首款憋脸比拼线上对战游戏网页端。

## 项目结构

```
老绷家网页版v2/
├── solo-mode/           # 单人练习模式（vanilla JS，已可独立运行）
│   ├── index.html
│   ├── app.js
│   └── style.css
│
├── battle-mode/         # 好友对战模式（React + TypeScript + Vite）
│   ├── package.json     # npm install 后 npm run dev
│   ├── vite.config.ts   # proxy 已配 /ws /rooms 指向 room-server
│   ├── tsconfig.json
│   ├── index.html
│   ├── src/
│   │   ├── types/index.ts          # 类型定义（对齐 room-server 协议）
│   │   ├── lib/
│   │   │   ├── smileScore.ts       # 微笑分算法（移植自 solo-mode）
│   │   │   └── roomClient.ts      # WebSocket 客户端封装
│   │   ├── store/gameStore.ts      # zustand 状态管理
│   │   ├── hooks/
│   │   │   ├── useCamera.ts        # 摄像头管理
│   │   │   ├── useFaceDetection.ts # MediaPipe FaceMesh 表情检测
│   │   │   ├── useRoomSocket.ts   # WS 协议封装
│   │   │   └── useWebRTC.ts       # P2P 视频（perfect negotiation）
│   │   ├── components/            # UI 组件
│   │   ├── pages/                 # Lobby / BattleRoom / Result
│   │   └── styles/global.css      # 沿用 solo-mode 设计 token
│   └── dist/                      # npm run build 产物
│
└── server/            # Go WebSocket 房间服务器（已部署，需同步更新）
    ├── go.mod
    ├── cmd/room-server/main.go
    ├── internal/
    │   ├── config/config.go
    │   └── ws/
    │       ├── protocol.go   # 协议定义（含 TypeSignal WebRTC信令）
    │       ├── hub.go        # 消息路由（已改：signal 转发对手）
    │       ├── conn.go       # WebSocket 连接
    │       └── room.go       # 房间状态机
    ├── deploy/
    │   ├── deploy-ecs-18080.sh        # 部署脚本（已改 payload_limit=8192）
    │   └── systemd/laobengjia-room.service
    └── Dockerfile
```

## 快速本地运行

### 1. 启动 room-server（需 Go 1.22+）

```bash
cd server
go run ./cmd/room-server
# 监听 :18080，含 /healthz /rooms /ws
```

### 2. 启动对战前端（需 Node 18+）

```bash
cd battle-mode
npm install
npm run dev
# http://localhost:5173，proxy 已配 /ws /rooms → localhost:18080
```

### 3. 启动单人模式（任意静态服务器）

```bash
cd solo-mode
# 用 npx serve . 或 python -m http.server 8000
npx serve . -p 3000
# http://localhost:3000
```

### 4. 联调对战

1. 浏览器开 `http://localhost:5173`，点"创建房间"，复制房间号/链接
2. 另一个浏览器（或另一设备同局域网）打开链接
3. 双方都点"准备好了" → 3秒倒计时 → 同时开始对战

## 核心架构

### 通信架构

- **信令**：WebSocket（room-server）— 房间管理、状态同步、progress 推送、嘲讽、结果
- **视频**：WebRTC P2P 直连 — 信令（offer/answer/ice）经 room-server `signal` 类型中转，视频流端到端不经过服务器
- **表情检测**：MediaPipe FaceMesh 468 关键点 → 几何算法计算微笑分（本地处理，不上传）

### 微笑分算法（solo-mode 与 battle-mode 语义一致）

- `calculateSmileScore(landmarks)`：嘴角宽度/上扬/张嘴高度归一化，0-100 分
- `baseline`：开局前 5 秒采样中位数
- `displayScore = max(0, smoothScore - baseline)`
- 判破功：`displayScore > 70` 持续 800ms

### 服务器协议（room-server 改动说明）

- `TypeSignal = "signal"`（protocol.go）：WebRTC 信令（offer/answer/ice），仅转发给对手
- `hub.go`：新增 `TypeSignal` 分支，与 emoji/progress 同样 `opponentConns` 转发
- `ROOM_PAYLOAD_LIMIT=8192`（deploy 脚本）：容纳 SDP offer/answer

## 已改动文件清单

| 文件 | 改动内容 |
|------|----------|
| `server/internal/ws/protocol.go` | +`TypeSignal` 常量 |
| `server/internal/ws/hub.go` | +`TypeSignal` 转发分支 |
| `server/deploy/deploy-ecs-18080.sh` | `ROOM_PAYLOAD_LIMIT=8192` |
| `solo-mode/index.html` | +"好友对战"按钮 |
| `solo-mode/app.js` | +对战按钮事件，跳转 `/battle/` |
| `battle-mode/` | 全部为新文件 |

## 部署注意

1. **server** 改动后需重新 `go build` 并重启 room-server（systemd）
2. **solo-mode** 与 **battle-mode** 通过 nginx 同域分发：
   - `solo-mode/` → `/`
   - `battle-mode/dist/` → `/battle/`（需 `vite.config.ts` 中 `base: '/battle/'` 后重新 build）
3. 必须 HTTPS 才能调用摄像头（localhost 开发不受限）
