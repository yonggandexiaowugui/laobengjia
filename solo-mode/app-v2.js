/**
 * 老绷家 - 纯网页版
 * 绷住不笑挑战游戏
 * v3.1 - 修复重玩时检测循环未重启的 bug
 */

// ==================== 常量配置 ====================
const CONFIG = {
  CALIBRATION_MS: 5000,
  CHALLENGE_MS: 30000,
  SMILE_THRESHOLD: 60,    // 大笑阈值：超过即算破功
  SMILE_HOLD_MS: 500,     // 持续时间缩短，反应更灵敏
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
// 优先级：原生 FaceDetector (Chrome内置) > MediaPipe FaceMesh (tfjs)
let faceDetector = null;
let detectionMethod = 'none'; // 'native' | 'tfjs' | 'none'

async function loadFaceDetection() {
  if (faceDetector && detectionMethod !== 'none') return true;

  // 方案1：浏览器原生 FaceDetector（Chrome 94+，零依赖零网络）
  if ('FaceDetector' in window) {
    try {
      faceDetector = new window.FaceDetector({ fastMode: false, maxDetectedFaces: 1 });
      detectionMethod = 'native';
      console.log('[face-detect] ✅ 使用浏览器原生 FaceDetector');
      return true;
    } catch (e) {
      console.warn('[face-detect] ⚠️  原生 FaceDetector 初始化失败:', e.message);
    }
  } else {
    console.log('[face-detect] 浏览器不支持原生 FaceDetector，尝试 tfjs 方案...');
  }

  // 方案2：MediaPipe FaceMesh (tfjs)
  const loadScript = (src) => new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) { resolve(); return; }
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.onload = () => { console.log('[face-detect] 加载成功:', src.split('/').pop()); resolve(); };
    s.onerror = () => reject(new Error('Failed to load ' + src));
    document.head.appendChild(s);
  });

  try {
    console.log('[face-detect] 正在加载 tfjs 核心库...');
    await loadScript('https://unpkg.com/@tensorflow/tfjs-core@4.14.0/dist/tf-core.min.js');
    await loadScript('https://unpkg.com/@tensorflow/tfjs-converter@4.14.0/dist/tf-converter.min.js');
    await loadScript('https://unpkg.com/@tensorflow/tfjs-backend-webgl@4.14.0/dist/tf-backend-webgl.min.js');

    const tf = window.tf;
    if (!tf) throw new Error('tfjs core not loaded');

    // WebGL 失败降级到 CPU
    try {
      await tf.setBackend('webgl');
      await tf.ready();
    } catch (e) {
      console.warn('[face-detect] WebGL 失败，降级到 CPU:', e.message);
      await loadScript('https://unpkg.com/@tensorflow/tfjs-backend-cpu@4.14.0/dist/tf-backend-cpu.min.js');
      await tf.setBackend('cpu');
      await tf.ready();
    }
    console.log('[face-detect] tf backend:', tf.getBackend());

    console.log('[face-detect] 正在加载 face-landmarks-detection...');
    await loadScript('https://unpkg.com/@tensorflow-models/face-landmarks-detection@1.0.5/dist/face-landmarks-detection.js');

    const fld = window.faceLandmarksDetection;
    if (!fld) throw new Error('faceLandmarksDetection not found on window');

    console.log('[face-detect] 正在创建检测器（加载模型权重）...');
    faceDetector = await fld.createDetector(
      fld.SupportedModels.MediaPipeFaceMesh,
      { runtime: 'tfjs', refineLandmarks: true, maxFaces: 1 }
    );
    detectionMethod = 'tfjs';
    console.log('[face-detect] ✅ tfjs FaceMesh 初始化完成');

    // warmup：创建一个测试图像做一次推理，避免首次调用卡顿
    try {
      const warmupCanvas = document.createElement('canvas');
      warmupCanvas.width = 192;
      warmupCanvas.height = 192;
      const wctx = warmupCanvas.getContext('2d');
      wctx.fillStyle = '#f0d0b0';
      wctx.fillRect(0, 0, 192, 192);
      await faceDetector.estimateFaces(warmupCanvas);
      console.log('[face-detect] ✅ 模型预热完成');
    } catch (e) {
      console.warn('[face-detect] ⚠️  预热失败（非致命）:', e.message);
    }

    return true;
  } catch (e) {
    console.error('[face-detect] ❌ tfjs 加载失败:', e);
    detectionMethod = 'none';
    faceDetector = null;
    throw e;
  }
}

// 统一检测接口：返回 { keypoints: [{x,y}, ...], box: {x,y,width,height} }
// keypoints 为像素坐标数组：
//   - native: 5 点 [leftEye, rightEye, nose, leftMouth, rightMouth]
//   - tfjs: 468 点 FaceMesh 格式
let _detectCanvas = null;
let _detectFrameCount = 0;
let _faceFoundCount = 0;

async function detectFace(video) {
  if (!faceDetector) return null;

  try {
    if (detectionMethod === 'native') {
      const faces = await faceDetector.detect(video);
      if (!faces || faces.length === 0) return null;
      const f = faces[0];

      const box = f.boundingBox || { x: 0, y: 0, width: 0, height: 0 };
      const kp = {};
      if (f.landmarks) {
        for (const lm of f.landmarks) {
          const pos = lm.anchorPoint || lm.position || (lm.landmarks && lm.landmarks[0]);
          if (pos) kp[lm.category || ''] = { x: pos.x, y: pos.y };
        }
      }

      // 如果有足够的关键点，构建 5 点格式
      const leftEye = kp['leftEye'] || { x: box.x + box.width * 0.35, y: box.y + box.height * 0.35 };
      const rightEye = kp['rightEye'] || { x: box.x + box.width * 0.65, y: box.y + box.height * 0.35 };
      const nose = kp['noseBase'] || kp['nose'] || { x: box.x + box.width * 0.5, y: box.y + box.height * 0.55 };
      const mouth = kp['mouth'] || { x: box.x + box.width * 0.5, y: box.y + box.height * 0.75 };
      const eyeDist = Math.hypot(rightEye.x - leftEye.x, rightEye.y - leftEye.y);
      const mouthHalfWidth = eyeDist * 0.2;
      const leftCorner = { x: mouth.x - mouthHalfWidth, y: mouth.y };
      const rightCorner = { x: mouth.x + mouthHalfWidth, y: mouth.y };

      return { keypoints: [leftEye, rightEye, nose, leftCorner, rightCorner], box };
    }

    // tfjs 模式：先把 video 帧画到 canvas 再检测
    const vw = video.videoWidth || video.width;
    const vh = video.videoHeight || video.height;
    if (!vw || !vh) return null;

    if (!_detectCanvas) _detectCanvas = document.createElement('canvas');
    if (_detectCanvas.width !== vw) _detectCanvas.width = vw;
    if (_detectCanvas.height !== vh) _detectCanvas.height = vh;
    const ctx = _detectCanvas.getContext('2d');
    ctx.drawImage(video, 0, 0, vw, vh);

    const faces = await faceDetector.estimateFaces(_detectCanvas);
    _detectFrameCount++;

    if (faces && faces.length > 0) _faceFoundCount++;

    if (_detectFrameCount % 60 === 0) {
      console.log('[face-detect] 已检测', _detectFrameCount, '帧，检测到人脸', _faceFoundCount, '次');
    }

    if (!faces || faces.length === 0) return null;

    // 归一化：从 face 对象提取 keypoints，统一为 {x, y} 数组
    const face = faces[0];
    let keypoints = [];

    if (face.keypoints && face.keypoints.length > 0) {
      keypoints = face.keypoints.map(k => ({ x: k.x, y: k.y }));
    } else if (face.scaledMesh && face.scaledMesh.length > 0) {
      keypoints = face.scaledMesh.map(p => ({ x: p[0], y: p[1] }));
    }

    if (keypoints.length === 0) return null;

    const box = face.box || { x: 0, y: 0, width: 0, height: 0 };
    return { keypoints, box };
  } catch (e) {
    console.error('[face-detect] 检测错误:', e);
    return null;
  }
}

function calculateSmileScore(landmarks) {
  if (!landmarks || landmarks.length < 5) {
    return 0;
  }
  
  // 5点格式 [左眼, 右眼, 鼻子, 左嘴角, 右嘴角] —— 原生 FaceDetector
  if (landmarks.length <= 10) {
    const leftEye = landmarks[0];
    const rightEye = landmarks[1];
    const nose = landmarks[2];
    const leftCorner = landmarks[3];
    const rightCorner = landmarks[4];
    
    if (!leftEye || !rightEye || !nose || !leftCorner || !rightCorner) {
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
    
    if (Math.random() < 0.02) {
      console.log('[smile-debug] [5-point] faceWidth:', faceWidth.toFixed(1),
        'normLift:', normalizedLift.toFixed(3), 'score:', score.toFixed(1));
    }
    
    return Math.min(100, Math.max(0, score));
  }
  
  // MediaPipe FaceMesh 格式：468个关键点
  const leftCorner = landmarks[61];   // 左嘴角
  const rightCorner = landmarks[291]; // 右嘴角
  const upperLip = landmarks[13];     // 上唇外
  const lowerLip = landmarks[14];     // 下唇外
  const upperInnerLip = landmarks[82];   // 上唇内侧（refineLandmarks=true 时可用）
  const lowerInnerLip = landmarks[312];  // 下唇内侧
  const noseTip = landmarks[168];
  const noseBase = landmarks[2];     // 鼻梁根部
  const leftEyeOuter = landmarks[33];
  const rightEyeOuter = landmarks[263];
  
  if (!leftCorner || !rightCorner || !leftEyeOuter || !rightEyeOuter) {
    return 0;
  }
  
  // tfjs runtime 返回像素坐标
  const faceWidth = Math.hypot(rightEyeOuter.x - leftEyeOuter.x, rightEyeOuter.y - leftEyeOuter.y);
  if (faceWidth < 20) {
    return 0;
  }
  
  // 嘴宽度
  const mouthWidth = Math.hypot(rightCorner.x - leftCorner.x, rightCorner.y - leftCorner.y);
  
  // 嘴张开度：取多个测量值的最大值（兼容 refineLandmarks 开关）
  // 1) 上下唇外（13, 14）— 任何情况都可用
  const mouthH1 = upperLip && lowerLip
    ? Math.hypot(lowerLip.x - upperLip.x, lowerLip.y - upperLip.y)
    : 0;
  // 2) 上下唇内（82, 312）— refineLandmarks=true 才准确
  const mouthH2 = upperInnerLip && lowerInnerLip
    ? Math.hypot(lowerInnerLip.x - upperInnerLip.x, lowerInnerLip.y - upperInnerLip.y)
    : 0;
  const mouthHeight = Math.max(mouthH1, mouthH2);
  
  // ============ 核心指标 1：嘴角上扬 ============
  const noseRefY = noseBase ? noseBase.y : (noseTip ? noseTip.y : leftEyeOuter.y);
  const leftLift = noseRefY - leftCorner.y;
  const rightLift = noseRefY - rightCorner.y;
  const avgLift = (leftLift + rightLift) / 2;
  
  // ============ 核心指标 2：嘴高/嘴宽比 ============
  const mouthAspectRatio = mouthHeight / Math.max(mouthWidth, 1);
  
  // 归一化系数
  const normalizedLift = avgLift / faceWidth;
  const normalizedWidth = mouthWidth / faceWidth;
  const normalizedHeight = mouthHeight / faceWidth;
  
  let score = 0;
  
  // 1) 嘴角上扬（30分）
  const s1 = Math.min(30, Math.max(0, normalizedLift * 500));
  // 2) 嘴张开度（35分）— 露齿时最明显
  //    闭嘴时 normHeight ≈ 0.01-0.02
  //    微笑露齿 ≈ 0.05-0.10
  //    大笑露齿 ≈ 0.10-0.20
  const s2 = Math.min(35, Math.max(0, (normalizedHeight - 0.02) * 350));
  // 3) 嘴高/嘴宽比（20分）
  const s3 = Math.min(20, Math.max(0, (mouthAspectRatio - 0.15) * 100));
  // 4) 嘴宽扩张（15分）
  const s4 = Math.min(15, Math.max(0, (normalizedWidth - 0.30) * 150));
  
  score = s1 + s2 + s3 + s4;
  
  if (Math.random() < 0.05) {
    console.log('[smile-debug] [468-point]',
      'faceW:', faceWidth.toFixed(0),
      'lift:', normalizedLift.toFixed(3), '→s1:', s1.toFixed(1),
      'mH:', normalizedHeight.toFixed(3), '→s2:', s2.toFixed(1),
      'MAR:', mouthAspectRatio.toFixed(3), '→s3:', s3.toFixed(1),
      'mW:', normalizedWidth.toFixed(3), '→s4:', s4.toFixed(1),
      '→TOTAL:', score.toFixed(1));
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
  // 标记 detectLoop 退出（关键：确保所有循环都停下）
  state = 'result';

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
// 清理所有正在运行的循环（重玩时调用）
function cleanupAllLoops() {
  if (animationFrame) {
    cancelAnimationFrame(animationFrame);
    animationFrame = null;
  }
  state = 'home';
}

async function handleStartClick() {
  // 清理上一局残留循环
  cleanupAllLoops();

  switchScreen('ready');

  const loading = $('loading-overlay');
  loading.classList.remove('hidden');
  loading.innerHTML = '<div class="spinner"></div><p>正在加载...</p>';

  // 1. 启动摄像头
  loading.querySelector('p').textContent = '正在启动摄像头...';
  const cameraOk = await startCamera($('camera-preview'));
  if (!cameraOk) {
    loading.innerHTML = '<p style="color: #F43F5E;">摄像头启动失败</p><p style="font-size: 14px;">请检查权限设置</p><button class="btn btn-primary" id="back-home-btn" style="margin-top: 16px;">返回首页</button>';
    $('back-home-btn')?.addEventListener('click', handleBackClick);
    return;
  }

  // 2. 加载 MediaPipe FaceMesh（去 CDN 方案，ORB 友好）
  loading.querySelector('p').textContent = '正在加载AI模型...';
  try {
    await loadFaceDetection();
    console.log('FaceMesh loaded successfully');
  } catch (e) {
    console.error('Face detection load error:', e);
    loading.innerHTML = '<p style="color: #F43F5E;">AI模型加载失败</p><p style="font-size: 14px;">请检查网络连接</p><button class="btn btn-primary" id="back-home-btn" style="margin-top: 16px;">返回首页</button>';
    $('back-home-btn')?.addEventListener('click', handleBackClick);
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
      if (faceDetector) {
        const face = await detectFace(video)
        if (face && face.keypoints && face.keypoints.length > 0) {
          challengeData.lastFaceTime = Date.now()

          const score = calculateSmileScore(face.keypoints)

          if (state === 'ready') {
            collectCalibrationSample(score)
            challengeData.expressionText = '😐 校准中...'
          } else if (state === 'challenge') {
            // 直接使用原始分数作为显示分数（不再减去校准基线，避免校准偏差导致 0%）
            const displayScore = Math.max(0, Math.min(100, score));

            challengeData.smileScore = displayScore;

            if (displayScore > 60) {
              challengeData.expressionText = '😄 检测到强烈微笑！';
            } else if (displayScore > 40) {
              challengeData.expressionText = '🙂 正在微笑...';
            } else if (displayScore > 20) {
              challengeData.expressionText = '😬 嘴角动了...';
            } else {
              challengeData.expressionText = '😐 正常绷脸';
            }

            if (displayScore > CONFIG.SMILE_THRESHOLD) {
              if (challengeData.smileHoldStart === 0) {
                challengeData.smileHoldStart = Date.now();
              } else if (Date.now() - challengeData.smileHoldStart >= CONFIG.SMILE_HOLD_MS) {
                finishChallenge(false);
                return;
              }
            } else {
              challengeData.smileHoldStart = 0;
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
  if (animationFrame) {
    cancelAnimationFrame(animationFrame);
    animationFrame = null;
  }
  state = 'home';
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
  // 重置所有状态，重新开始完整流程（启动摄像头 + AI 模型 + 检测循环 + 校准）
  handleStartClick();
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
  
  console.log('老绷家网页版 v3.1 已初始化');
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
