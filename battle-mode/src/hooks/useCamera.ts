import { useState, useCallback, useEffect } from 'react'

// 摄像头 hook，对齐单人页 app.js startCamera 逻辑
export function useCamera() {
  const [stream, setStream] = useState<MediaStream | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const start = useCallback(async (): Promise<MediaStream | null> => {
    setLoading(true)
    setError(null)
    // 先释放旧流（防止多流冲突 / 设备被占用）
    setStream((prev) => {
      prev?.getTracks().forEach((t) => t.stop())
      return null
    })
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('当前浏览器不支持摄像头')
      }
      if (
        location.protocol !== 'https:' &&
        location.hostname !== 'localhost' &&
        location.hostname !== '127.0.0.1'
      ) {
        throw new Error('摄像头需要 HTTPS 环境，请使用 https:// 访问或配置域名+SSL证书')
      }
      const s = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user' },
        audio: false,
      })
      setStream(s)
      return s
    } catch (e) {
      const err = e as DOMException
      const msg =
        err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError'
          ? '摄像头权限被拒绝，请检查浏览器设置'
          : err.name === 'NotFoundError'
            ? '未检测到摄像头设备'
            : err.name === 'NotReadableError'
              ? '摄像头被其他应用占用'
              : err.message || '无法访问摄像头'
      setError(msg)
      return null
    } finally {
      setLoading(false)
    }
  }, [])

  const stop = useCallback(() => {
    setStream((s) => {
      s?.getTracks().forEach((t) => t.stop())
      return null
    })
  }, [])

  // 卸载时释放
  useEffect(() => {
    return () => {
      stream?.getTracks().forEach((t) => t.stop())
    }
  }, [stream])

  return { stream, error, loading, start, stop }
}
