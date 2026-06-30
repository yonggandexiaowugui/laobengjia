// 微笑分算法 - 与 solo-mode app-v2.js 保持一致
// 支持 5 点（原生 FaceDetector） 与 MediaPipe FaceMesh 468 点
// v3.1 - 全面重写：嘴张开度（35分）+ 嘴角上扬（30分）+ MAR（20分）+ 嘴宽（15分）

import type { Landmark, SmileStatus } from '../types'

export function calculateSmileScore(landmarks: Landmark[]): number {
  if (!landmarks || landmarks.length < 5) return 0

  // 5 点格式 [左眼, 右眼, 鼻子, 左嘴角, 右嘴角] — 原生 FaceDetector
  if (landmarks.length <= 10) {
    const leftEye = landmarks[0]
    const rightEye = landmarks[1]
    const nose = landmarks[2]
    const leftCorner = landmarks[3]
    const rightCorner = landmarks[4]
    if (!leftEye || !rightEye || !nose || !leftCorner || !rightCorner) return 0

    const faceWidth = Math.hypot(rightEye.x - leftEye.x, rightEye.y - leftEye.y)
    if (faceWidth < 10) return 0
    const mouthWidth = Math.hypot(rightCorner.x - leftCorner.x, rightCorner.y - leftCorner.y)
    const avgLift = ((nose.y - leftCorner.y) + (nose.y - rightCorner.y)) / 2
    const normalizedWidth = mouthWidth / faceWidth
    const normalizedLift = avgLift / faceWidth

    let score = 0
    score += Math.min(50, Math.max(0, normalizedLift * 400))
    score += Math.min(50, Math.max(0, (normalizedWidth - 0.4) * 300))
    return Math.min(100, Math.max(0, score))
  }

  // MediaPipe FaceMesh 468 点
  const leftCorner = landmarks[61]   // 左嘴角
  const rightCorner = landmarks[291] // 右嘴角
  const upperLip = landmarks[13]     // 上唇外
  const lowerLip = landmarks[14]     // 下唇外
  const upperInnerLip = landmarks[82]   // 上唇内侧
  const lowerInnerLip = landmarks[312]  // 下唇内侧
  const noseTip = landmarks[168]     // 鼻尖（关键修正：之前是 1，是错的）
  const noseBase = landmarks[2]      // 鼻梁根部
  const leftEyeOuter = landmarks[33]
  const rightEyeOuter = landmarks[263]

  if (!leftCorner || !rightCorner || !leftEyeOuter || !rightEyeOuter) return 0

  // tfjs 返回像素坐标
  const faceWidth = Math.hypot(rightEyeOuter.x - leftEyeOuter.x, rightEyeOuter.y - leftEyeOuter.y)
  if (faceWidth < 20) return 0

  const mouthWidth = Math.hypot(rightCorner.x - leftCorner.x, rightCorner.y - leftCorner.y)

  // 嘴张开度：取内外唇最大值
  const mouthH1 = upperLip && lowerLip
    ? Math.hypot(lowerLip.x - upperLip.x, lowerLip.y - upperLip.y)
    : 0
  const mouthH2 = upperInnerLip && lowerInnerLip
    ? Math.hypot(lowerInnerLip.x - upperInnerLip.x, lowerInnerLip.y - upperInnerLip.y)
    : 0
  const mouthHeight = Math.max(mouthH1, mouthH2)

  // 嘴角上扬（用鼻梁根部 2 作为参考点，比鼻尖 168 更稳定）
  const noseRefY = noseBase ? noseBase.y : (noseTip ? noseTip.y : leftEyeOuter.y)
  const avgLift = ((noseRefY - leftCorner.y) + (noseRefY - rightCorner.y)) / 2

  // MAR (Mouth Aspect Ratio)
  const mouthAspectRatio = mouthHeight / Math.max(mouthWidth, 1)

  // 归一化
  const normalizedLift = avgLift / faceWidth
  const normalizedWidth = mouthWidth / faceWidth
  const normalizedHeight = mouthHeight / faceWidth

  // 权重分配
  let s1 = 0, s2 = 0, s3 = 0, s4 = 0
  // 1) 嘴角上扬（30分）
  s1 = Math.min(30, Math.max(0, normalizedLift * 500))
  // 2) 嘴张开度（35分）— 露齿大笑时最明显
  s2 = Math.min(35, Math.max(0, (normalizedHeight - 0.02) * 350))
  // 3) 嘴高/嘴宽比（20分）— 大笑时嘴变方
  s3 = Math.min(20, Math.max(0, (mouthAspectRatio - 0.15) * 100))
  // 4) 嘴宽扩张（15分）
  s4 = Math.min(15, Math.max(0, (normalizedWidth - 0.30) * 150))

  const score = s1 + s2 + s3 + s4

  if (Math.random() < 0.02) {
    console.log('[smile-debug]',
      'faceW:', faceWidth.toFixed(0),
      'lift:', normalizedLift.toFixed(3), '→s1:', s1.toFixed(1),
      'mH:', normalizedHeight.toFixed(3), '→s2:', s2.toFixed(1),
      'MAR:', mouthAspectRatio.toFixed(3), '→s3:', s3.toFixed(1),
      'mW:', normalizedWidth.toFixed(3), '→s4:', s4.toFixed(1),
      '→TOTAL:', score.toFixed(1))
  }

  return Math.min(100, Math.max(0, score))
}

// 状态分档（与 solo-mode 阈值保持一致）
export function scoreToStatus(score: number): SmileStatus {
  if (score > 60) return 'broke'
  if (score > 40) return 'grin'
  if (score > 20) return 'smile'
  return 'stable'
}

export const STATUS_TEXT: Record<SmileStatus, string> = {
  stable: '😐 正常绷脸',
  smile: '😬 嘴角动了...',
  grin: '🙂 正在微笑...',
  broke: '😄 检测到强烈微笑！',
}

export const STATUS_EMOJI: Record<SmileStatus, string> = {
  stable: '😐',
  smile: '😬',
  grin: '🙂',
  broke: '😄',
}

// 指数移动平均平滑（防抖）
export function smoothScore(raw: number, prev: number, alpha = 0.3): number {
  return alpha * raw + (1 - alpha) * prev
}

// 校准基线：取中位数
export function medianBaseline(samples: number[]): number {
  if (samples.length === 0) return 0
  const sorted = [...samples].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}
