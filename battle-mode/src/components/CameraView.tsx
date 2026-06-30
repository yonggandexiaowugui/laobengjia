import { forwardRef, useEffect, useRef } from 'react'

interface Props {
  stream: MediaStream | null
  /** 本地预览镜像翻转 */
  mirror?: boolean
  label?: string
  className?: string
}

// 摄像头画面容器。本地流镜像，远端流不翻转
// forwardRef 暴露 video 元素，供检测循环使用
export const CameraView = forwardRef<HTMLVideoElement, Props>(function CameraView(
  { stream, mirror = false, label, className = '' },
  ref,
) {
  const internalRef = useRef<HTMLVideoElement | null>(null)

  useEffect(() => {
    if (internalRef.current) {
      internalRef.current.srcObject = stream
    }
  }, [stream])

  return (
    <div className={`camera-view ${className}`}>
      <video
        ref={(el) => {
          internalRef.current = el
          if (typeof ref === 'function') ref(el)
          else if (ref) (ref as { current: HTMLVideoElement | null }).current = el
        }}
        autoPlay
        playsInline
        muted
        style={{ transform: mirror ? 'scaleX(-1)' : undefined }}
      />
      {!stream && <div className="camera-placeholder">等待画面...</div>}
      {label && <div className="camera-label">{label}</div>}
    </div>
  )
})
