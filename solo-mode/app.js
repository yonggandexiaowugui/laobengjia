/**
 * 老绷家 - 纯网页版
 * 绷住不笑挑战游戏
 */

// ==================== 常量配置 ====================
const CONFIG = {
  CALIBRATION_MS: 5000,
  CHALLENGE_MS: 30000,
  SMILE_THRESHOLD: 70,
  SMILE_HOLD_MS: 800,
  FACE_STALE_MS: 900,
};

const STORAGE_KEY = 'laobengjia_web_state_v1';

// ==================== 游戏状态 ====================
let store = {
  total: 0,
  success: 0,
  fail: 0,
  currentStreak: 0,
  bestStreak: 0,
};

let state = 'home';
let challengeData = {
  startTime: 0,
  elapsedMs: 0,
  smileScore: 0,
  smileHoldStart: 0,
  smileBaseline: null,
  lastFaceTime: 0,
  expressionText: '正常绷脸',
};

let cameraStream = null;
let animationFrame = null;

// ==================== DOM 元素 ====================
const $ = (id) => document.getElementById(id);

// ==================== 工具函数 ====================
function showToast(message, duration = 2000) {
  const toast = $('toast');
  toast.textContent = message;
  toast.classList.add('show');
  setTimeout(() => toast.classList.remove('show'), duration);
}

function switchScreen(screenName) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  $(`${screenName}-screen`).classList.add('active');
  state = screenName;
}

function getCurrentTitle(successCount) {
  if (successCount >= 20) return '绷住王者';
  if (successCount >= 10) return '憋笑高手';
  if (successCount >= 4) return '冷面达人';
  if (successCount >= 1) return '绷住新手';
  return '萌新玩家';
}

function getRandomPhrase(success) {
  const phrases = success ? [
    '这张脸稳得像冰箱里的西瓜。',
    'AI裁判盯了半天，还是你更能绷。',
    '一动不动是王者，嘴角没给机会。',
  ] : [
    '嘴角刚起飞，AI裁判就响哨了。',
    '破功不可怕，下把把面子绷回来。',
    '这次没绷住，但节目效果很足。',
  ];
  return phrases[Math.floor(Math.random() * phrases.length)];
}

// ==================== 本地存储 ====================
function loadStore() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? { ...store, ...JSON.parse(raw) } : store;
  } catch { return store; }
}

function saveStore() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(store)); } catch {}
}

function updateHomeUI() {
  $('total-count').textContent = store.total;
  $('success-count').textContent = store.success;
  $('best-streak').textContent = store.bestStreak;
  $('current-title').textContent = getCurrentTitle(store.success);
}

// ==================== 摄像头管理 ====================
async function startCamera(videoElement) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    console.error('getUserMedia not supported');
    showToast('当前浏览器不支持摄像头功能');
    return false;
  }
  
  if (location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
    console.error('Not in secure context');
    showToast('摄像头需要 HTTPS 环境，请使用 https:// 访问或配置域名+SSL证书', 5000);
    return false;
  }
  
  try {
    // 先检查权限状态
    if (navigator.permissions) {
      const status = await navigator.permissions.query({ name: 'camera' });
      console.log('Camera permission status:', status.state);
      if (status.state === 'denied') {
        showToast('摄像头权限已被拒绝，请在浏览器设置中开启');
        return false;
      }
      if (status.state === 'prompt') {
        showToast('请在弹出的对话框中允许摄像头权限');
      }
    }
    
    // 增加超时时间，权限对话框可能需要更多时间
    const timeoutPromise = new Promise((_, reject) => {
      setTimeout(() => reject(new Error('Camera timeout')), 30000);
    });
    
    console.log('Requesting camera access...');
    const stream = await Promise.race([
      navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user' },
        audio: false,
      }),
      timeoutPromise,
    ]);
    
    console.log('Camera stream obtained:', stream);
    videoElement.srcObject = stream;
    
    const playResult = await Promise.race([
      videoElement.play(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('Video play timeout')), 10000)),
    ]);
    
    cameraStream = stream;
    console.log('Camera started successfully');
    return true;
  } catch (e) {
    console.error('Camera error:', e);
    if (e.name === 'NotAllowedError' || e.name === 'PermissionDeniedError') {
      showToast('摄像头权限被拒绝，请检查浏览器设置');
    } else if (e.name === 'NotFoundError') {
      showToast('未检测到摄像头设备');
    } else if (e.name === 'NotReadableError') {
      showToast('摄像头被其他应用占用');
    } else if (e.message === 'Camera timeout') {
      showToast('摄像头启动超时，请检查是否被弹窗屏蔽');
    } else {
      showToast('无法访问摄像头: ' + (e.message || e.name));
    }
    return false;
  }
}

function stopCamera() {
  if (cameraStream) {
    cameraStream.getTracks().forEach(track => track.stop());
    cameraStream = null;
  }
}

// ==================== Face Detection ====================
// 使用 MediaPipe FaceMesh 468 关键点，几何算法计算微笑分
// 加载策略：unpkg CDN（ORB 友好），去掉 solutionPath（避免额外远程资源）
let faceDetector = null;

async function loadFaceDetection() {
  if (faceDetector) return true;
  
  // 加载 TensorFlow.js（unpkg 镜像，ORB 更宽松）
  const loadScript = (src) => new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) { resolve(); return }
    const s = document.createElement('script')
    s.src = src
    s.async = true
    s.onload = () => resolve()
    s.onerror = () => reject(new Error(`Failed to load ${src}`))
    document.head.appendChild(s)
  })

  await loadScript('https://unpkg.com/@tensorflow/tfjs-core@4.14.0/dist/tf-core.min.js')
  await loadScript('https://unpkg.com/@tensorflow/tfjs-converter@4.14.0/dist/tf-converter.min.js')
  await loadScript('https://unpkg.com/@tensorflow/tfjs-backend-webgl@4.14.0/dist/tf-backend-webgl.min.js')
  await loadScript('https://unpkg.com/@tensorflow-models/face-landmarks-detection@1.0.5/dist/face-landmarks-detection.js')

  // 初始化检测器
  try {
    const faceLandmarksDetection = window.faceLandmarksDetection
    if (!faceLandmarksDetection) {
      throw new Error('faceLandmarksDetection not found on window')
    }

    faceDetector = await faceLandmarksDetection.createDetector(
      faceLandmarksDetection.SupportedModels.MediaPipeFaceMesh,
      {
        runtime: 'tfjs',
        refineLandmarks: true,
        maxFaces: 1,
      }
    )
    console.log('Face detector initialized')
    return true
  } catch (e) {
    console.error('Failed to initialize face detector:', e)
    throw e
  }
}

async function detectFace(video) {
  if (!faceDetector) return null;
  
  try {
    const faces = await faceDetector.estimateFaces(video);
    if (!faces || faces.length === 0) {
      console.log('No faces detected');
      return null;
    }
    
    const face = faces[0];
    console.log('Face detected - keypoints:', face.keypoints ? face.keypoints.length : 'undefined', 
                'scaledMesh:', face.scaledMesh ? face.scaledMesh.length : 'undefined');
    
    return face;
  } catch (e) {
    console.error('Face detection error:', e);
    return null;
  }
}

function calculateSmileScore(landmarks) {
  if (!landmarks || landmarks.length < 5) {
    console.log('Not enough landmarks:', landmarks?.length);
    return 0;
  }
  
  // YOLO 格式：5个关键点 [左眼, 右眼, 鼻子, 左嘴角, 右嘴角]
  if (landmarks.length <= 10) {
    const leftEye = landmarks[0];
    const rightEye = landmarks[1];
    const nose = landmarks[2];
    const leftCorner = landmarks[3];
    const rightCorner = landmarks[4];
    
    if (!leftEye || !rightEye || !nose || !leftCorner || !rightCorner) {
      console.log('Missing YOLO landmarks');
      return 0;
    }
    
    const faceWidth = Math.hypot(rightEye.x - leftEye.x, rightEye.y - leftEye.y);
    if (faceWidth < 10) return 0;
    
    const mouthWidth = Math.hypot(rightCorner.x - leftCorner.x, rightCorner.y - leftCorner.y);
    const leftLift = nose.y - leftCorner.y;
    const rightLift = nose.y - rightCorner.y;
    
    const normalizedWidth = mouthWidth / faceWidth;
    const avgLift = (leftLift + rightLift) / 2;
    const normalizedLift = avgLift / faceWidth;
    
    let score = 0;
    score += Math.min(50, Math.max(0, normalizedLift * 400));
    score += Math.min(50, Math.max(0, (normalizedWidth - 0.4) * 300));
    
    return Math.min(100, Math.max(0, score));
  }
  
  // MediaPipe FaceMesh 格式：468个关键点（keypoints 数组，索引与 FaceMesh 一致）
  const leftCorner = landmarks[61];
  const rightCorner = landmarks[291];
  const upperLip = landmarks[13];
  const lowerLip = landmarks[14];
  const noseTip = landmarks[168];   // 鼻尖（pronasale）
  const noseBase = landmarks[94];   // 鼻底（小柱）
  const leftEyeOuter = landmarks[33];
  const rightEyeOuter = landmarks[263];
  
  if (!leftCorner || !rightCorner || !noseTip || !leftEyeOuter || !rightEyeOuter) {
    console.log('Missing key landmarks, total:', landmarks.length);
    return 0;
  }
  
  const faceWidth = Math.hypot(rightEyeOuter.x - leftEyeOuter.x, rightEyeOuter.y - leftEyeOuter.y);
  if (faceWidth < 0.5) {
    console.log('[smile-debug] faceWidth too small:', faceWidth,
      'leye:', JSON.stringify(leftEyeOuter), 'reye:', JSON.stringify(rightEyeOuter));
    return 0;
  }
  
  const mouthWidth = Math.hypot(rightCorner.x - leftCorner.x, rightCorner.y - leftCorner.y);
  const mouthHeight = Math.hypot(lowerLip.x - upperLip.x, lowerLip.y - upperLip.y);
  
  // 用鼻底（94）作为参考点比鼻尖（168）更稳定，因为鼻尖会随头部转动变化
  const noseRefY = noseBase ? noseBase.y : noseTip.y;
  
  const leftLift = noseRefY - leftCorner.y;
  const rightLift = noseRefY - rightCorner.y;
  const avgLift = (leftLift + rightLift) / 2;
  
  const normalizedWidth = mouthWidth / faceWidth;
  const normalizedHeight = mouthHeight / faceWidth;
  const normalizedLift = avgLift / faceWidth;
  
  let score = 0;
  score += Math.min(50, Math.max(0, normalizedLift * 600));
  score += Math.min(25, Math.max(0, (normalizedWidth - 0.25) * 200));
  score += Math.min(25, Math.max(0, (normalizedHeight - 0.02) * 250));
  
  if (Math.random() < 0.03) {
    console.log('[smile-debug] faceWidth:', faceWidth.toFixed(1),
      'normLift:', normalizedLift.toFixed(3),
      'normWidth:', normalizedWidth.toFixed(3),
      'normHeight:', normalizedHeight.toFixed(3),
      'score:', score.toFixed(1));
  }
  
  return Math.min(100, Math.max(0, score));
}

// ==================== 校准流程 ====================
let calibrationSamples = [];
let calibrationStartTime = 0;

function startCalibration() {
  calibrationSamples = [];
  calibrationStartTime = Date.now();
  
  $('calibration-status').innerHTML = `
    <p>请保持正常表情，AI正在校准...</p>
    <div class="progress-bar">
      <div class="progress-fill" id="calibration-progress"></div>
    </div>
  `;
  
  updateCalibrationProgress();
}

function updateCalibrationProgress() {
  if (state !== 'ready') return;
  
  const elapsed = Date.now() - calibrationStartTime;
  const progress = Math.min(100, (elapsed / CONFIG.CALIBRATION_MS) * 100);
  
  const progressEl = $('calibration-progress');
  if (progressEl) progressEl.style.width = `${progress}%`;
  
  if (elapsed < CONFIG.CALIBRATION_MS) {
    requestAnimationFrame(updateCalibrationProgress);
  } else {
    finishCalibration();
  }
}

function collectCalibrationSample(score) {
  if (calibrationSamples.length < 50) {
    calibrationSamples.push(score);
  }
}

function finishCalibration() {
  if (calibrationSamples.length > 0) {
    const sorted = [...calibrationSamples].sort((a, b) => a - b);
    challengeData.smileBaseline = sorted[Math.floor(sorted.length / 2)];
    console.log('校准基线:', challengeData.smileBaseline);
  }
  
  showToast('校准完成！');
  setTimeout(startChallenge, 500);
}

// ==================== 挑战流程 ====================
function startChallenge() {
  switchScreen('challenge');
  
  challengeData.startTime = Date.now();
  challengeData.elapsedMs = 0;
  challengeData.smileScore = 0;
  challengeData.smileHoldStart = 0;
  challengeData.lastFaceTime = Date.now();
  challengeData.expressionText = '正常绷脸';
  
  // 复用视频流
  $('challenge-video').srcObject = cameraStream;
  
  runChallengeLoop();
}

function updateChallengeUI() {
  const elapsedSec = Math.floor(challengeData.elapsedMs / 1000);
  const remainingSec = Math.max(0, 30 - elapsedSec);
  
  $('timer-value').textContent = remainingSec;
  $('smile-fill').style.width = `${challengeData.smileScore}%`;
  $('smile-value').textContent = `${Math.round(challengeData.smileScore)}%`;
  
  const feedback = $('expression-feedback');
  feedback.textContent = challengeData.expressionText;
  feedback.className = 'expression-feedback';
  
  if (challengeData.smileScore > 70) {
    feedback.classList.add('danger');
  } else if (challengeData.smileScore > 50) {
    feedback.classList.add('warning');
  }
}

function runChallengeLoop() {
  if (state !== 'challenge') return;
  
  challengeData.elapsedMs = Date.now() - challengeData.startTime;
  
  // 检查是否超时成功
  if (challengeData.elapsedMs >= CONFIG.CHALLENGE_MS) {
    finishChallenge(true);
    return;
  }
  
  updateChallengeUI();
  animationFrame = requestAnimationFrame(runChallengeLoop);
}

function finishChallenge(success) {
  if (animationFrame) {
    cancelAnimationFrame(animationFrame);
    animationFrame = null;
  }
  
  store.total++;
  if (success) {
    store.success++;
    store.currentStreak++;
    store.bestStreak = Math.max(store.bestStreak, store.currentStreak);
  } else {
    store.fail++;
    store.currentStreak = 0;
  }
  saveStore();
  
  showResult(success);
}

function showResult(success) {
  switchScreen('result');
  
  const durationSec = Math.floor(challengeData.elapsedMs / 1000);
  
  $('result-icon').textContent = success ? '🎉' : '😅';
  $('result-title').textContent = success ? '挑战成功！' : '破功了！';
  $('result-title').className = `result-title ${success ? 'success' : 'fail'}`;
  $('result-message').textContent = getRandomPhrase(success);
  $('result-duration').textContent = durationSec;
}

// ==================== 事件处理 ====================
async function handleStartClick() {
  switchScreen('ready');
  
  const loading = $('loading-overlay');
  loading.classList.remove('hidden');
  loading.innerHTML = '<div class="spinner"></div><p>正在加载...</p>';
  
  // 1. 启动摄像头
  loading.querySelector('p').textContent = '正在启动摄像头...';
  const cameraOk = await startCamera($('camera-preview'));
  if (!cameraOk) {
    loading.innerHTML = '<p style="color: #F43F5E;">摄像头启动失败</p><p style="font-size: 14px;">请检查权限设置</p>';
    return;
  }
  
  // 2. 加载 MediaPipe FaceMesh（去 CDN 方案，ORB 友好）
  loading.querySelector('p').textContent = '正在加载AI模型...';
  try {
    await loadFaceDetection();
    console.log('FaceMesh loaded successfully');
  } catch (e) {
    console.error('Face detection load error:', e);
    loading.innerHTML = '<p style="color: #F43F5E;">AI模型加载失败</p><p style="font-size: 14px;">请检查网络连接</p>';
    return;
  }
  
  // 3. 开始检测循环
  loading.querySelector('p').textContent = '准备就绪...';
  
  const detectLoop = async () => {
    if (state !== 'ready' && state !== 'challenge') return;
    
    const video = state === 'ready' ? $('camera-preview') : $('challenge-video');
    if (!video || video.readyState < 2) {
      requestAnimationFrame(detectLoop);
      return;
    }
    
    try {
      // 统一走 MediaPipe FaceMesh
      if (faceDetector) {
        const face = await detectFace(video)
        if (face) {
          challengeData.lastFaceTime = Date.now()

          // 提取关键点
          let landmarks = []
          if (face.scaledMesh && face.scaledMesh.length > 0) {
            landmarks = face.scaledMesh.map((p) => ({ x: p[0], y: p[1] }))
          } else if (face.keypoints && face.keypoints.length > 0) {
            landmarks = face.keypoints.map((k) => ({ x: k.x, y: k.y }))
          }

          const score = calculateSmileScore(landmarks)

          if (state === 'ready') {
            collectCalibrationSample(score)
            challengeData.expressionText = '😐 校准中...'
          } else if (state === 'challenge') {
            const displayScore = challengeData.smileBaseline !== null
              ? Math.max(0, score - challengeData.smileBaseline)
              : score

            challengeData.smileScore = displayScore

            if (displayScore > 70) {
              challengeData.expressionText = '😄 检测到强烈微笑！'
            } else if (displayScore > 50) {
              challengeData.expressionText = '🙂 正在微笑...'
            } else if (displayScore > 30) {
              challengeData.expressionText = '😬 嘴角动了...'
            } else {
              challengeData.expressionText = '😐 正常绷脸'
            }

            if (displayScore > CONFIG.SMILE_THRESHOLD) {
              if (challengeData.smileHoldStart === 0) {
                challengeData.smileHoldStart = Date.now()
              } else if (Date.now() - challengeData.smileHoldStart >= CONFIG.SMILE_HOLD_MS) {
                finishChallenge(false)
                return
              }
            } else {
              challengeData.smileHoldStart = 0
            }
          }
        } else if (state === 'challenge' && Date.now() - challengeData.lastFaceTime > CONFIG.FACE_STALE_MS) {
          challengeData.expressionText = '❌ 未检测到人脸'
        }
      }
    } catch (e) {
      console.error('Detection loop error:', e)
    }
    
    requestAnimationFrame(detectLoop);
  };
  
  detectLoop();
  
  // 4. 隐藏加载，开始校准
  loading.classList.add('hidden');
  startCalibration();
}

function handleBackClick() {
  stopCamera();
  switchScreen('home');
  updateHomeUI();
}

function handleGiveUpClick() {
  if (confirm('确定要放弃挑战吗？')) {
    finishChallenge(false);
  }
}

function handleRetryClick() {
  switchScreen('ready');
  $('loading-overlay').classList.add('hidden');
  startCalibration();
}

function handleHomeClick() {
  stopCamera();
  switchScreen('home');
  updateHomeUI();
}

// ==================== 初始化 ====================
function init() {
  store = loadStore();
  updateHomeUI();
  
  $('start-btn').addEventListener('click', handleStartClick);
  $('battle-btn').addEventListener('click', () => { location.href = '/battle/'; });
  $('back-btn').addEventListener('click', handleBackClick);
  $('give-up-btn').addEventListener('click', handleGiveUpClick);
  $('retry-btn').addEventListener('click', handleRetryClick);
  $('home-btn').addEventListener('click', handleHomeClick);
  
  console.log('老绷家网页版已初始化');
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
