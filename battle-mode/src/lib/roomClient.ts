// room-server WebSocket 客户端封装
// 对接 GET /ws?roomId=&clientId=&role=host|guest

import type { Role, WSMessage } from '../types'

export interface RoomClientOptions {
  roomId: string
  clientId: string
  role: Role
  onMessage: (msg: WSMessage) => void
  onOpen?: () => void
  onClose?: () => void
  onError?: (e: Event) => void
}

export class RoomClient {
  private ws: WebSocket | null = null
  private pingTimer: number | null = null

  constructor(private opts: RoomClientOptions) {}

  get connected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN
  }

  connect() {
    const params = new URLSearchParams({
      roomId: this.opts.roomId,
      clientId: this.opts.clientId,
      role: this.opts.role,
    })
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:'
    const url = `${proto}//${location.host}/ws?${params.toString()}`
    const ws = new WebSocket(url)
    this.ws = ws
    ws.onopen = () => {
      this.opts.onOpen?.()
      this.startPing()
    }
    ws.onmessage = (e) => {
      try {
        this.opts.onMessage(JSON.parse(e.data))
      } catch {
        // 忽略非法 JSON
      }
    }
    ws.onclose = () => {
      this.stopPing()
      this.opts.onClose?.()
    }
    ws.onerror = (e) => this.opts.onError?.(e)
  }

  private startPing() {
    // 25s 心跳，防 nginx 75s 读超时断连
    this.pingTimer = window.setInterval(() => this.send({ type: 'ping' }), 25000)
  }

  private stopPing() {
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer)
      this.pingTimer = null
    }
  }

  send(msg: Omit<WSMessage, 'roomId' | 'clientId' | 'timestamp'>) {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg))
    }
  }

  close() {
    this.stopPing()
    try {
      this.send({ type: 'leave' })
    } catch {
      // ignore
    }
    this.ws?.close()
    this.ws = null
  }
}
