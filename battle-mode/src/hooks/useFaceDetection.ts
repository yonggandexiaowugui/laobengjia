import { useState, useRef, useCallback } from 'react'

// 表情检测 hook — battle-mode 版本
// 策略（按优先级）：
//   1) 浏览器原生 FaceDetector（Chrome 94+，零网络）
//   2) MediaPipe FaceMesh via tfjs（动态 CDN 加载，避开 Vite 依赖预打包的 ORB 问题）
// 算法复用 lib/smileScore.ts

type Landmark = { x: number; y: number }

type Detector = {
  kind: 'native' | 'tfjs'
  detect: (video: HTMLVideoElement) => Promise<Landmark[] | null>
}

// CDN 加载的 tfjs / face-landmarks-detection 最小类型定义
type TFJSRuntime = {
  setBackend: (b: string) => Promise<boolean>
  ready: () => Promise<void>
  getBackend: () => string
}

type FLDFace = {
  keypoints?: Array<{ x: number; y: number }>
  scaledMesh?: number[][]
  box?: { x: number; y: number; width: number; height: number }
}

type FLDRuntime = {
  SupportedModels: { MediaPipeFaceMesh: string }
  createDetector: (model: string, opts: unknown) => Promise<{
    estimateFaces: (input: HTMLCanvasElement) => Promise<FLDFace[]>
  }>
}

// 加载 script 标签（去重）
function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) {
      resolve()
      return
    }
    const s = document.createElement('script')
    s.src = src
    s.async = true
    s.onload = () => resolve()
    s.onerror = () => reject(new Error('加载失败: ' + src.split('/').pop()))
    document.head.appendChild(s)
  })
}

// ============== 方案 1：浏览器原生 FaceDetector ==============
type NativeFace = {
  boundingBox?: { x: number; y: number; width: number; height: number }
  landmarks?: Array<{
    category?: string
    anchorPoint?: { x: number; y: number }
    position?: { x: number; y: number }
    landmarks?: Array<{ x: number; y: number }>
  }>
}

function makeNativeDetector(): Detector | null {
  if (typeof window !== 'undefined' && 'FaceDetector' in window) {
    try {
      const FD = (window as unknown as {
        FaceDetector: new (opts: unknown) => { detect: (v: HTMLVideoElement) => Promise<NativeFace[]> }
      }).FaceDetector
      const fd = new FD({ fastMode: false, maxDetectedFaces: 1 })
      return {
        kind: 'native',
        detect: async (video: HTMLVideoElement) => {
          try {
            const faces = await fd.detect(video)
            if (!faces || faces.length === 0) return null
            const f = faces[0]
            const box = f.boundingBox || { x: 0, y: 0, width: 0, height: 0 }
            const kp: Record<string, { x: number; y: number }> = {}
            if (f.landmarks) {
              for (const lm of f.landmarks) {
                const pos = lm.anchorPoint || lm.position || (lm.landmarks && lm.landmarks[0])
                if (pos) kp[lm.category || ''] = { x: pos.x, y: pos.y }
              }
            }
            const leftEye = kp['leftEye'] || { x: box.x + box.width * 0.35, y: box.y + box.height * 0.35 }
            const rightEye = kp['rightEye'] || { x: box.x + box.width * 0.65, y: box.y + box.height * 0.35 }
            const nose = kp['noseBase'] || kp['nose'] || { x: box.x + box.width * 0.5, y: box.y + box.height * 0.55 }
            const mouth = kp['mouth'] || { x: box.x + box.width * 0.5, y: box.y + box.height * 0.75 }
            const eyeDist = Math.hypot(rightEye.x - leftEye.x, rightEye.y - leftEye.y)
            const mouthHalfWidth = eyeDist * 0.2
            return [
              leftEye, rightEye, nose,
              { x: mouth.x - mouthHalfWidth, y: mouth.y },
              { x: mouth.x + mouthHalfWidth, y: mouth.y },
            ]
          } catch {
            return null
          }
        },
      }
    } catch (e) {
      console.warn('[face-detect] Native FaceDetector init failed:', e)
    }
  }
  return null
}

// ============== 方案 2：MediaPipe FaceMesh via tfjs (CDN 加载) ==============
async function makeTfjsDetector(): Promise<Detector> {
  // 动态从 unpkg CDN 加载（与 solo-mode 一致，避免 Vite 依赖预打包的 ORB 问题）
  await loadScript('https://unpkg.com/@tensorflow/tfjs-core@4.14.0/dist/tf-core.min.js')
  await loadScript('https://unpkg.com/@tensorflow/tfjs-converter@4.14.0/dist/tf-converter.min.js')
  await loadScript('https://unpkg.com/@tensorflow/tfjs-backend-webgl@4.14.0/dist/tf-backend-webgl.min.js')

  const tf = (window as unknown as { tf: TFJSRuntime }).tf
  if (!tf) throw new Error('tfjs core 未加载')

  // WebGL 失败降级 CPU
  try {
    await tf.setBackend('webgl')
    await tf.ready()
  } catch (e) {
    console.warn('[face-detect] WebGL 失败，降级 CPU:', e)
    await loadScript('https://unpkg.com/@tensorflow/tfjs-backend-cpu@4.14.0/dist/tf-backend-cpu.min.js')
    await tf.setBackend('cpu')
    await tf.ready()
  }
  console.log('[face-detect] tf backend:', tf.getBackend())

  await loadScript('https://unpkg.com/@tensorflow-models/face-landmarks-detection@1.0.5/dist/face-landmarks-detection.js')

  const fld = (window as unknown as { faceLandmarksDetection: FLDRuntime }).faceLandmarksDetection
  if (!fld) throw new Error('faceLandmarksDetection 未加载')

  const detector = await fld.createDetector(
    fld.SupportedModels.MediaPipeFaceMesh,
    { runtime: 'tfjs', refineLandmarks: true, maxFaces: 1 },
  )

  // warmup：触发 shader 编译
  try {
    const c = document.createElement('canvas')
    c.width = 192
    c.height = 192
    const ctx = c.getContext('2d')!
    ctx.fillStyle = '#f0d0b0'
    ctx.fillRect(0, 0, 192, 192)
    await detector.estimateFaces(c)
    console.log('[face-detect] warmup done')
  } catch (e) {
    console.warn('[face-detect] warmup failed (non-fatal):', e)
  }

  return {
    kind: 'tfjs',
    detect: async (video: HTMLVideoElement) => {
      try {
        const vw = video.videoWidth || video.width
        const vh = video.videoHeight || video.height
        if (!vw || !vh) return null

        let canvas = (makeTfjsDetector as any)._canvas as HTMLCanvasElement | undefined
        if (!canvas) {
          canvas = document.createElement('canvas')
          ;(makeTfjsDetector as any)._canvas = canvas
        }
        if (canvas.width !== vw) canvas.width = vw
        if (canvas.height !== vh) canvas.height = vh
        const ctx = canvas.getContext('2d')!
        ctx.drawImage(video, 0, 0, vw, vh)

        const faces = await detector.estimateFaces(canvas)
        if (!faces || faces.length === 0) return null
        const face = faces[0]
        if (face.keypoints && face.keypoints.length > 0) {
          return face.keypoints.map((k: { x: number; y: number }) => ({ x: k.x, y: k.y }))
        }
        if (face.scaledMesh && face.scaledMesh.length > 0) {
          return face.scaledMesh.map((p: number[]) => ({ x: p[0], y: p[1] }))
        }
        return null
      } catch {
        return null
      }
    },
  }
}

export function useFaceDetection() {
  const [ready, setReady] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const detectorRef = useRef<Detector | null>(null)

  const load = useCallback(async (): Promise<boolean> => {
    if (detectorRef.current) return true
    setLoading(true)
    setError(null)

    // 方案 1：原生 FaceDetector
    const native = makeNativeDetector()
    if (native) {
      detectorRef.current = native
      setReady(true)
      console.log('[face-detect] ✅ 使用浏览器原生 FaceDetector')
      setLoading(false)
      return true
    }

    // 方案 2：tfjs (CDN)
    try {
      const tfjs = await makeTfjsDetector()
      detectorRef.current = tfjs
      setReady(true)
      console.log('[face-detect] ✅ tfjs FaceMesh 初始化完成')
      return true
    } catch (e) {
      console.error('[face-detect] ❌ tfjs 加载失败:', e)
      setError('AI模型加载失败：' + (e instanceof Error ? e.message : String(e)))
      return false
    } finally {
      setLoading(false)
    }
  }, [])

  const detect = useCallback(async (video: HTMLVideoElement): Promise<Landmark[] | null> => {
    const detector = detectorRef.current
    if (!detector || video.readyState < 2) return null
    try {
      return await detector.detect(video)
    } catch (e) {
      console.error('[face-detect] error:', e)
      return null
    }
  }, [])

  return { ready, loading, error, load, detect }
}
