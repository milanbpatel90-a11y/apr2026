/**
 * app.js - Professional AI Glasses Try-On (Production v3.0)
 * 
 * World-class face tracking with precise glasses alignment
 * Features:
 * - MediaPipe FaceLandmarker (478 landmarks)
 * - Production-grade stabilization
 * - Accurate coordinate mapping
 * - Real-time glasses positioning
 */

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { PoseStabilizer } from './tracking/PoseStabilizer.js';
import { FaceMeshOccluder } from './tracking/FaceMeshOccluder.js';
import { TemplePositioning } from './anatomy/TemplePositioning.js';
import { FaceLandmarkerSystem } from './tracking/FaceLandmarkerSystem.js';
import { DeviceDetection } from './utils/deviceDetection.js';

// Pupillary Distance user explicitly requested
let PD = 65;

// ============================================================
// CONFIGURATION
// ============================================================
const CONFIG = {
  FRAME_LIBRARY_PATH: './assets/config/frameLibrary.json',

  // Glasses model
  GLB_PATH: './assets/models/glasses2/glasses2.glb',
  
  // Alignment settings
  GLASSES_WIDTH_RATIO: 0.92,    // Glasses slightly smaller than face width
  PD_TO_FRAME_WIDTH_RATIO: 2.05, // Approximate full front width from measured PD
  EYE_TO_FRAME_WIDTH_RATIO: 1.30, // Frame front should be modestly wider than eye outer span
  FACE_WIDTH_RATIO: 1.14,      // Bias fit to full visible face width
  EYE_DEPTH_MULTIPLIER: 1.45,  // Promote pupil-depth anchoring for real Z fit
  DEPTH_BLEND: 0.72,           // Blend eye depth with nose/temple depth
  SCALE_MIN: 0.8,            // Prevent under-sized frame
  SCALE_MAX: 2.1,            // Allow wider auto-fit on larger faces
  EAR_WIDTH_SCALE: 1.05,     // Ear-width driven sizing for temple lock
  SCALE_SMOOTHING_MIN: 0.14,  // Base interpolation for frame-size smoothing
  SCALE_SMOOTHING_MAX: 0.34,  // Faster interpolation when target size changes rapidly
  HORIZONTAL_COMPRESSION: 1.0, // Keep true computed width (no forced squeeze)
  NOSE_DEPTH_MULTIPLIER: 2.2, // Push frame depth with nose bridge z
  LENS_DROP_RATIO: 0.05,      // Place lens center slightly below pupil line
  TRACKING_CONFIDENCE_MIN: 0.35, // Freeze aggressive updates below this confidence
  MAX_POSITION_JUMP_RATIO: 0.22, // Max frame-to-frame pose jump as % of face width
  MAX_SCALE_STEP: 0.11,        // Clamp per-frame scale jumps
  MAX_ROTATION_STEP_RAD: 0.16, // Clamp per-frame rotation jumps
  DEFAULT_PD_MM: 63,           // Default PD when no measurement is available
  Y_OFFSET_RATIO: 0,           // Y from eye-center alignment
  Z_OFFSET: -5,                // Bring glasses closer to face
  MODEL_LOCAL_Y_OFFSET_RATIO: -0.4, // Lower model relative to anchor for better eye coverage
  MODEL_LOCAL_Z_OFFSET_RATIO: 0.02,  // Minimal local depth correction
  MODEL_FIX_ROTATION_DEG: { x: 0, y: 0, z: 180 }, // Upright correction for imported GLB
  DEPTH_SCALE: 0.85,
  AUTO_NORMALIZE_MODEL: true,
  MODEL_NORMALIZE_THRESHOLD_WIDTH: 180,
  MODEL_NORMALIZE_TARGET_WIDTH: 140,
  
  // Smoothing
  POSITION_SMOOTH: 0.08,
  ROTATION_SMOOTH: 0.06,
  SCALE_SMOOTH: 0.05,
  TEMPLE_LENGTH_GAIN: 1.18,     // Extend temple arms for better ear reach
  TEMPLE_YAW_SENSITIVITY: 0.65, // Temple response to head yaw
  TEMPLE_HINGE_BLEND: 0.35,     // Blend ear-angle cue into hinge rotation
  
  // Debug
  DEBUG: false,
  MAX_FPS: 60
};

class LandmarkSmoother {
  constructor(alpha = 0.28, maxDelta = 0.03) {
    this.alpha = alpha;
    this.maxDelta = maxDelta;
    this.prev = null;
  }

  reset() {
    this.prev = null;
  }

  filter(landmarks) {
    if (!Array.isArray(landmarks) || landmarks.length === 0) {
      return landmarks;
    }

    if (!this.prev || this.prev.length !== landmarks.length) {
      this.prev = landmarks.map((lm) => ({ x: lm.x, y: lm.y, z: lm.z }));
      return this.prev;
    }

    const filtered = new Array(landmarks.length);
    const inv = 1 - this.alpha;

    for (let i = 0; i < landmarks.length; i++) {
      const current = landmarks[i];
      const prev = this.prev[i];

      let dx = current.x - prev.x;
      let dy = current.y - prev.y;
      let dz = current.z - prev.z;
      const distance = Math.sqrt((dx * dx) + (dy * dy) + (dz * dz));

      if (distance > this.maxDelta && distance > 0) {
        const clamp = this.maxDelta / distance;
        dx *= clamp;
        dy *= clamp;
        dz *= clamp;
      }

      filtered[i] = {
        x: (this.alpha * (prev.x + dx)) + (inv * prev.x),
        y: (this.alpha * (prev.y + dy)) + (inv * prev.y),
        z: (this.alpha * (prev.z + dz)) + (inv * prev.z)
      };
    }

    this.prev = filtered;
    return filtered;
  }
}

// ============================================================
// GLOBAL STATE
// ============================================================
const State = {
  // DOM
  video: null,
  canvas: null,
  loadingScreen: null,
  badge: null,
  
  // Three.js
  renderer: null,
  scene: null,
  camera: null,
  glassesAnchor: null,
  modelOrigWidth: 140, // Default glasses width in mm
  modelParts: {
    leftTemple: null,
    rightTemple: null,
    frameFront: null
  },
  modelPath: CONFIG.GLB_PATH,
  currentFrameId: 'glasses2',
  frameCalibration: {
    modelLocalYOffsetRatio: CONFIG.MODEL_LOCAL_Y_OFFSET_RATIO,
    modelLocalZOffsetRatio: CONFIG.MODEL_LOCAL_Z_OFFSET_RATIO,
    bridgeOffsetMm: { x: 0, y: 0, z: 0 },
    hingeOffsetMm: { x: 0, y: 0, z: 0 },
    hingeWidthScale: 1,
    rotationOffsetDeg: { x: 0, y: 0, z: 0 }
  },
  
  // Tracking
  faceLandmarker: null,
  stabilizer: null,
  landmarkSmoother: null,
  clock: null,
  device: null,
  optimizedSettings: null,
  frameIntervalMs: 1000 / 60,
  lastProcessTime: 0,
  templePositioner: new TemplePositioning(),
  
  // Layout
  layout: {
    videoWidth: 0,
    videoHeight: 0,
    canvasWidth: 0,
    canvasHeight: 0,
    scale: 1,
    offsetX: 0,
    offsetY: 0
  },
  
  // State
  isInitialized: false,
  frameCount: 0,
  userPD: null,
  pdScaleFactor: 1,
  calibrationMode: false,
  calibrationUI: null,
  calibrationReloadTimer: null,
  runtimeYBiasMm: 0,
  runtimeZBiasMm: 0,
  runtimeZBiasControl: null,
  scaleEstimate: null,
  lastTargetPose: null
};

// ============================================================
// INITIALIZATION
// ============================================================

/**
 * Initialize the application
 */
async function initialize() {
  try {
    console.log('[APP] Initializing...');
    State.calibrationMode = isCalibrationMode();
    
    // Get DOM elements
    State.video = document.getElementById('user-video');
    State.canvas = document.getElementById('glasses-overlay');
    State.loadingScreen = document.getElementById('loading-screen');
    State.badge = document.getElementById('features-badge');
    
    if (!State.video || !State.canvas) {
      throw new Error('Required DOM elements not found');
    }

    hydratePDFromStorageOrQuery();
    hydrateRuntimeZBias();
    initDeviceProfile();
    await loadFrameConfiguration();
    
    // Initialize in sequence
    await initFaceLandmarker();
    await initCamera();
    initThreeJS();
    await loadGlassesModel();
    createCalibrationPanel();
    initRuntimeZBiasControl();
    
    // Initialize stabilizer
    State.stabilizer = new PoseStabilizer();
    State.landmarkSmoother = new LandmarkSmoother(0.28, 0.03);
    State.clock = new THREE.Clock();
    
    // Hide loading screen
    if (State.loadingScreen) {
      State.loadingScreen.style.display = 'none';
    }
    
    // Start render loop
    State.isInitialized = true;
    requestAnimationFrame(renderLoop);
    
    console.log('[APP] ✅ Ready');
    
  } catch (error) {
    console.error('[APP] Initialization failed:', error);
    showError(error.message);
  }
}

function hydratePDFromStorageOrQuery() {
  const params = new URLSearchParams(window.location.search);
  const pdFromQuery = Number(params.get('pd'));
  const pdFromStorage = Number(localStorage.getItem('pd-mm'));

  let selectedPD = Number.isFinite(pdFromQuery) ? pdFromQuery : pdFromStorage;
  if (!Number.isFinite(selectedPD)) {
    selectedPD = CONFIG.DEFAULT_PD_MM;
  }

  selectedPD = Math.max(54, Math.min(74, selectedPD));
  PD = selectedPD;
  State.userPD = selectedPD;
  State.pdScaleFactor = selectedPD / CONFIG.DEFAULT_PD_MM;
  localStorage.setItem('pd-mm', String(selectedPD));

  const pdDisplay = document.getElementById('pd-display');
  const modalPdValue = document.getElementById('modal-pd-value');
  if (pdDisplay) pdDisplay.textContent = `${Math.round(selectedPD)}mm`;
  if (modalPdValue) modalPdValue.textContent = `${Math.round(selectedPD)}`;

  console.log(`[APP] Using PD: ${selectedPD.toFixed(1)}mm (scale ${State.pdScaleFactor.toFixed(3)})`);
}

function hydrateRuntimeZBias() {
  const storedY = Number(localStorage.getItem('runtime-y-bias-mm'));
  if (!Number.isFinite(storedY)) {
    State.runtimeYBiasMm = 0;
  } else {
    State.runtimeYBiasMm = THREE.MathUtils.clamp(storedY, -20, 20);
  }

  const stored = Number(localStorage.getItem('runtime-z-bias-mm'));
  if (!Number.isFinite(stored)) {
    State.runtimeZBiasMm = 0;
    return;
  }
  State.runtimeZBiasMm = THREE.MathUtils.clamp(stored, -20, 20);
}

function estimateLivePDMm(landmarks) {
  const lp = landmarks[468];
  const rp = landmarks[473];
  const li = landmarks[469];
  const ri = landmarks[474];
  if (!lp || !rp || !li || !ri) return null;

  const lpPx = { x: lp.x * State.layout.videoWidth, y: lp.y * State.layout.videoHeight };
  const rpPx = { x: rp.x * State.layout.videoWidth, y: rp.y * State.layout.videoHeight };
  const liPx = { x: li.x * State.layout.videoWidth, y: li.y * State.layout.videoHeight };
  const riPx = { x: ri.x * State.layout.videoWidth, y: ri.y * State.layout.videoHeight };

  const pdPixels = Math.hypot(rpPx.x - lpPx.x, rpPx.y - lpPx.y);
  const leftIrisDiameter = Math.hypot(lpPx.x - liPx.x, lpPx.y - liPx.y) * 2;
  const rightIrisDiameter = Math.hypot(rpPx.x - riPx.x, rpPx.y - riPx.y) * 2;
  const irisPixels = (leftIrisDiameter + rightIrisDiameter) * 0.5;
  if (irisPixels <= 0.0001) return null;

  const mmPerPixel = 11.7 / irisPixels;
  return pdPixels * mmPerPixel;
}

function initDeviceProfile() {
  const detector = new DeviceDetection();
  const settings = detector.getOptimizedSettings();
  State.device = detector;
  State.optimizedSettings = settings;
  State.frameIntervalMs = 1000 / Math.max(15, settings?.performance?.maxFPS || CONFIG.MAX_FPS);
  console.log('[APP] Device profile:', detector.performanceTier, settings);
}

function isCalibrationMode() {
  const params = new URLSearchParams(window.location.search);
  return params.get('calib') === '1';
}

function getCalibrationStorageKey(frameId) {
  return `frame-calib-${frameId}`;
}

function mergeCalibration(base, override) {
  return {
    modelLocalYOffsetRatio: Number.isFinite(override?.modelLocalYOffsetRatio)
      ? override.modelLocalYOffsetRatio
      : base.modelLocalYOffsetRatio,
    modelLocalZOffsetRatio: Number.isFinite(override?.modelLocalZOffsetRatio)
      ? override.modelLocalZOffsetRatio
      : base.modelLocalZOffsetRatio,
    bridgeOffsetMm: {
      x: Number.isFinite(override?.bridgeOffsetMm?.x) ? override.bridgeOffsetMm.x : base.bridgeOffsetMm.x,
      y: Number.isFinite(override?.bridgeOffsetMm?.y) ? override.bridgeOffsetMm.y : base.bridgeOffsetMm.y,
      z: Number.isFinite(override?.bridgeOffsetMm?.z) ? override.bridgeOffsetMm.z : base.bridgeOffsetMm.z
    },
    hingeOffsetMm: {
      x: Number.isFinite(override?.hingeOffsetMm?.x) ? override.hingeOffsetMm.x : base.hingeOffsetMm.x,
      y: Number.isFinite(override?.hingeOffsetMm?.y) ? override.hingeOffsetMm.y : base.hingeOffsetMm.y,
      z: Number.isFinite(override?.hingeOffsetMm?.z) ? override.hingeOffsetMm.z : base.hingeOffsetMm.z
    },
    hingeWidthScale: Number.isFinite(override?.hingeWidthScale) ? override.hingeWidthScale : base.hingeWidthScale,
    lensWidthMm: Number.isFinite(override?.lensWidthMm) ? override.lensWidthMm : base.lensWidthMm,
    bridgeWidthMm: Number.isFinite(override?.bridgeWidthMm) ? override.bridgeWidthMm : base.bridgeWidthMm,
    frameFrontWidthMm: Number.isFinite(override?.frameFrontWidthMm)
      ? override.frameFrontWidthMm
      : base.frameFrontWidthMm,
    rotationOffsetDeg: {
      x: Number.isFinite(override?.rotationOffsetDeg?.x) ? override.rotationOffsetDeg.x : base.rotationOffsetDeg.x,
      y: Number.isFinite(override?.rotationOffsetDeg?.y) ? override.rotationOffsetDeg.y : base.rotationOffsetDeg.y,
      z: Number.isFinite(override?.rotationOffsetDeg?.z) ? override.rotationOffsetDeg.z : base.rotationOffsetDeg.z
    }
  };
}

function loadCalibrationOverrides(frameId) {
  try {
    const raw = localStorage.getItem(getCalibrationStorageKey(frameId));
    if (!raw) return null;
    return JSON.parse(raw);
  } catch (error) {
    console.warn('[APP] Failed to parse frame calibration overrides:', error.message);
    return null;
  }
}

function persistCalibrationOverrides() {
  try {
    localStorage.setItem(
      getCalibrationStorageKey(State.currentFrameId),
      JSON.stringify(State.frameCalibration)
    );
  } catch (error) {
    console.warn('[APP] Failed to persist calibration overrides:', error.message);
  }
}

function clearCalibrationOverrides() {
  localStorage.removeItem(getCalibrationStorageKey(State.currentFrameId));
}

function disposeObject3D(object) {
  object.traverse((child) => {
    if (child.geometry) child.geometry.dispose();
    if (child.material) {
      if (Array.isArray(child.material)) {
        child.material.forEach((material) => material.dispose());
      } else {
        child.material.dispose();
      }
    }
  });
}

async function reloadGlassesModel() {
  if (!State.scene || !State.glassesAnchor) return;
  const current = State.glassesAnchor;
  State.scene.remove(current);
  disposeObject3D(current);
  State.glassesAnchor = null;
  await loadGlassesModel();
}

function scheduleModelReload() {
  if (State.calibrationReloadTimer) {
    clearTimeout(State.calibrationReloadTimer);
  }
  State.calibrationReloadTimer = setTimeout(async () => {
    try {
      await reloadGlassesModel();
    } catch (error) {
      console.warn('[APP] Model reload after calibration failed:', error.message);
    }
  }, 150);
}

function getNestedValue(obj, path) {
  return path.split('.').reduce((current, key) => current?.[key], obj);
}

function setNestedValue(obj, path, value) {
  const keys = path.split('.');
  let current = obj;
  for (let i = 0; i < keys.length - 1; i++) {
    current = current[keys[i]];
  }
  current[keys[keys.length - 1]] = value;
}

function createCalibrationPanel() {
  if (!State.calibrationMode || State.calibrationUI) return;

  const panel = document.createElement('div');
  panel.id = 'calibration-panel';
  panel.style.cssText = `
    position: fixed;
    right: 12px;
    top: 72px;
    width: 280px;
    max-height: calc(100vh - 88px);
    overflow: auto;
    background: rgba(8, 12, 24, 0.94);
    color: #e5e7eb;
    border: 1px solid rgba(148,163,184,0.4);
    border-radius: 12px;
    padding: 10px;
    z-index: 12000;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
    font-size: 11px;
    line-height: 1.35;
    backdrop-filter: blur(6px);
  `;

  const title = document.createElement('div');
  title.textContent = `Frame Calibration: ${State.currentFrameId}`;
  title.style.cssText = 'font-weight:700;color:#93c5fd;margin-bottom:8px;';
  panel.appendChild(title);

  const note = document.createElement('div');
  note.textContent = 'Adjust sliders live. Model-local offsets trigger auto reload.';
  note.style.cssText = 'color:#cbd5e1;margin-bottom:8px;';
  panel.appendChild(note);

  const fields = [
    { label: 'Bridge X (mm)', path: 'bridgeOffsetMm.x', min: -8, max: 8, step: 0.1 },
    { label: 'Bridge Y (mm)', path: 'bridgeOffsetMm.y', min: -8, max: 8, step: 0.1 },
    { label: 'Bridge Z (mm)', path: 'bridgeOffsetMm.z', min: -8, max: 8, step: 0.1 },
    { label: 'Hinge X (mm)', path: 'hingeOffsetMm.x', min: -6, max: 6, step: 0.1 },
    { label: 'Hinge Y (mm)', path: 'hingeOffsetMm.y', min: -6, max: 6, step: 0.1 },
    { label: 'Hinge Z (mm)', path: 'hingeOffsetMm.z', min: -6, max: 6, step: 0.1 },
    { label: 'Hinge Width Scale', path: 'hingeWidthScale', min: 0.85, max: 1.15, step: 0.005 },
    { label: 'Rot X (deg)', path: 'rotationOffsetDeg.x', min: -12, max: 12, step: 0.2 },
    { label: 'Rot Y (deg)', path: 'rotationOffsetDeg.y', min: -12, max: 12, step: 0.2 },
    { label: 'Rot Z (deg)', path: 'rotationOffsetDeg.z', min: -12, max: 12, step: 0.2 },
    { label: 'Model Local Y', path: 'modelLocalYOffsetRatio', min: -1.2, max: 0.3, step: 0.01, reload: true },
    { label: 'Model Local Z', path: 'modelLocalZOffsetRatio', min: -0.2, max: 0.2, step: 0.005, reload: true }
  ];

  fields.forEach((field) => {
    const row = document.createElement('div');
    row.style.cssText = 'margin-bottom:8px;';

    const top = document.createElement('div');
    top.style.cssText = 'display:flex;justify-content:space-between;gap:8px;';

    const label = document.createElement('span');
    label.textContent = field.label;
    label.style.cssText = 'color:#cbd5e1;';
    top.appendChild(label);

    const value = document.createElement('span');
    value.style.cssText = 'color:#f8fafc;';
    top.appendChild(value);
    row.appendChild(top);

    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(field.min);
    input.max = String(field.max);
    input.step = String(field.step);
    const currentValue = Number(getNestedValue(State.frameCalibration, field.path) || 0);
    input.value = String(currentValue);
    value.textContent = currentValue.toFixed(3);
    input.style.cssText = 'width:100%;';

    input.addEventListener('input', () => {
      const next = Number(input.value);
      value.textContent = next.toFixed(3);
      setNestedValue(State.frameCalibration, field.path, next);
      persistCalibrationOverrides();
      if (field.reload) scheduleModelReload();
    });

    row.appendChild(input);
    panel.appendChild(row);
  });

  const buttonRow = document.createElement('div');
  buttonRow.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;';

  const exportBtn = document.createElement('button');
  exportBtn.type = 'button';
  exportBtn.textContent = 'Copy JSON';
  exportBtn.style.cssText = 'padding:6px 8px;background:#2563eb;color:#fff;border:none;border-radius:6px;cursor:pointer;';
  exportBtn.addEventListener('click', async () => {
    const snippet = JSON.stringify(State.frameCalibration, null, 2);
    try {
      await navigator.clipboard.writeText(snippet);
      exportBtn.textContent = 'Copied';
      setTimeout(() => { exportBtn.textContent = 'Copy JSON'; }, 1200);
    } catch (error) {
      console.log(snippet);
      exportBtn.textContent = 'Printed Console';
      setTimeout(() => { exportBtn.textContent = 'Copy JSON'; }, 1200);
    }
  });
  buttonRow.appendChild(exportBtn);

  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.textContent = 'Reset';
  resetBtn.style.cssText = 'padding:6px 8px;background:#475569;color:#fff;border:none;border-radius:6px;cursor:pointer;';
  resetBtn.addEventListener('click', async () => {
    clearCalibrationOverrides();
    await loadFrameConfiguration();
    await reloadGlassesModel();
    panel.remove();
    State.calibrationUI = null;
    createCalibrationPanel();
  });
  buttonRow.appendChild(resetBtn);

  const hideBtn = document.createElement('button');
  hideBtn.type = 'button';
  hideBtn.textContent = 'Hide';
  hideBtn.style.cssText = 'padding:6px 8px;background:#0f172a;color:#fff;border:1px solid #334155;border-radius:6px;cursor:pointer;';
  hideBtn.addEventListener('click', () => {
    panel.style.display = 'none';
  });
  buttonRow.appendChild(hideBtn);

  panel.appendChild(buttonRow);
  document.body.appendChild(panel);
  State.calibrationUI = panel;

  // Quick toggle key while in calib mode
  window.addEventListener('keydown', (event) => {
    if (event.key.toLowerCase() !== 'c' || !State.calibrationUI) return;
    const hidden = State.calibrationUI.style.display === 'none';
    State.calibrationUI.style.display = hidden ? 'block' : 'none';
  });
}

function initRuntimeZBiasControl() {
  if (State.runtimeZBiasControl || document.getElementById('runtime-z-bias-control')) return;

  const wrap = document.createElement('div');
  wrap.id = 'runtime-z-bias-control';
  wrap.style.cssText = `
    position: fixed;
    left: 12px;
    bottom: 12px;
    z-index: 12000;
    min-width: 220px;
    padding: 8px 10px;
    border-radius: 10px;
    border: 1px solid rgba(148,163,184,0.5);
    background: rgba(8,12,24,0.88);
    color: #e2e8f0;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
    font-size: 11px;
    backdrop-filter: blur(4px);
  `;

  const row = document.createElement('div');
  row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;';
  const title = document.createElement('span');
  title.textContent = 'Runtime Y/Z Bias';
  title.style.cssText = 'font-weight:700;color:#93c5fd;';
  const value = document.createElement('span');
  value.textContent = `Y ${State.runtimeYBiasMm.toFixed(1)} / Z ${State.runtimeZBiasMm.toFixed(1)} mm`;
  value.style.cssText = 'color:#f8fafc;';
  row.appendChild(title);
  row.appendChild(value);
  wrap.appendChild(row);

  const ySlider = document.createElement('input');
  ySlider.type = 'range';
  ySlider.min = '-20';
  ySlider.max = '20';
  ySlider.step = '0.1';
  ySlider.value = String(State.runtimeYBiasMm);
  ySlider.style.cssText = 'width:100%;';
  ySlider.addEventListener('input', () => {
    const next = THREE.MathUtils.clamp(Number(ySlider.value), -20, 20);
    State.runtimeYBiasMm = next;
    value.textContent = `Y ${State.runtimeYBiasMm.toFixed(1)} / Z ${State.runtimeZBiasMm.toFixed(1)} mm`;
    localStorage.setItem('runtime-y-bias-mm', String(next));
  });
  wrap.appendChild(ySlider);

  const slider = document.createElement('input');
  slider.type = 'range';
  slider.min = '-20';
  slider.max = '20';
  slider.step = '0.1';
  slider.value = String(State.runtimeZBiasMm);
  slider.style.cssText = 'width:100%;';
  slider.addEventListener('input', () => {
    const next = THREE.MathUtils.clamp(Number(slider.value), -20, 20);
    State.runtimeZBiasMm = next;
    value.textContent = `Y ${State.runtimeYBiasMm.toFixed(1)} / Z ${State.runtimeZBiasMm.toFixed(1)} mm`;
    localStorage.setItem('runtime-z-bias-mm', String(next));
  });
  wrap.appendChild(slider);

  document.body.appendChild(wrap);
  State.runtimeZBiasControl = wrap;
}

function resolveFrameId() {
  const params = new URLSearchParams(window.location.search);
  const fromQuery = params.get('frame');
  const fromStorage = localStorage.getItem('selected-frame-id');
  return (fromQuery || fromStorage || 'glasses2').trim();
}

function parseFrameCalibration(calibration = {}) {
  const bridgeOffsetMm = calibration.bridgeOffsetMm || {
    x: 0,
    y: Number.isFinite(calibration.sellionY) ? calibration.sellionY : 0,
    z: Number.isFinite(calibration.sellionZ) ? calibration.sellionZ : 0
  };
  const lensWidthMm = Number(calibration.lensWidth) || 52;
  const bridgeWidthMm = Number(calibration.bridgeWidth) || 18;
  const frameFrontWidthMm = Number(calibration.frameFrontWidthMm) || ((lensWidthMm * 2) + bridgeWidthMm + 8);

  return {
    modelLocalYOffsetRatio: Number.isFinite(calibration.modelLocalYOffsetRatio)
      ? calibration.modelLocalYOffsetRatio
      : CONFIG.MODEL_LOCAL_Y_OFFSET_RATIO,
    modelLocalZOffsetRatio: Number.isFinite(calibration.modelLocalZOffsetRatio)
      ? calibration.modelLocalZOffsetRatio
      : CONFIG.MODEL_LOCAL_Z_OFFSET_RATIO,
    bridgeOffsetMm: {
      x: Number(bridgeOffsetMm.x) || 0,
      y: Number(bridgeOffsetMm.y) || 0,
      z: Number(bridgeOffsetMm.z) || 0
    },
    hingeOffsetMm: {
      x: Number(calibration.hingeOffsetMm?.x) || 0,
      y: Number(calibration.hingeOffsetMm?.y) || 0,
      z: Number(calibration.hingeOffsetMm?.z) || 0
    },
    hingeWidthScale: Number.isFinite(calibration.hingeWidthScale)
      ? calibration.hingeWidthScale
      : 1,
    lensWidthMm,
    bridgeWidthMm,
    frameFrontWidthMm,
    rotationOffsetDeg: {
      x: Number(calibration.rotationOffsetDeg?.x) || 0,
      y: Number(calibration.rotationOffsetDeg?.y) || 0,
      z: Number(calibration.rotationOffsetDeg?.z) || 0
    }
  };
}

async function loadFrameConfiguration() {
  const frameId = resolveFrameId();
  State.currentFrameId = frameId;
  localStorage.setItem('selected-frame-id', frameId);

  try {
    const response = await fetch(CONFIG.FRAME_LIBRARY_PATH, { cache: 'no-store' });
    if (!response.ok) {
      throw new Error(`Frame library load failed: ${response.status}`);
    }

    const library = await response.json();
    const frame = (library.frames || []).find((item) => item.id === frameId) || library.frames?.[0];

    if (!frame) {
      throw new Error('No frame entries found in frameLibrary.json');
    }

    State.currentFrameId = frame.id;
    State.modelPath = frame.model || CONFIG.GLB_PATH;
    const baseCalibration = parseFrameCalibration(frame.calibration || {});
    const overrides = loadCalibrationOverrides(State.currentFrameId);
    State.frameCalibration = mergeCalibration(baseCalibration, overrides);
    console.log('[APP] Frame config loaded:', {
      id: State.currentFrameId,
      modelPath: State.modelPath,
      calibration: State.frameCalibration
    });
  } catch (error) {
    State.modelPath = CONFIG.GLB_PATH;
    State.frameCalibration = parseFrameCalibration({});
    console.warn('[APP] Using fallback frame config:', error.message);
  }
}

/**
 * Initialize MediaPipe FaceLandmarker
 */
async function initFaceLandmarker() {
  console.log('[APP] Loading FaceLandmarker...');
  State.faceLandmarker = new FaceLandmarkerSystem({
    performanceProfile: 'auto',
    delegate: 'GPU'
  });
  await State.faceLandmarker.initialize();
  
  console.log('[APP] FaceLandmarker loaded');
}

/**
 * Initialize camera
 */
async function initCamera() {
  console.log('[APP] Initializing camera...');
  const cameraSettings = State.optimizedSettings?.camera || {};
  const constraints = {
    video: {
      facingMode: 'user',
      width: { ideal: cameraSettings.width || 640 },
      height: { ideal: cameraSettings.height || 480 },
      frameRate: { ideal: cameraSettings.frameRate || 30, max: cameraSettings.frameRate || 30 }
    }
  };
  
  const stream = await navigator.mediaDevices.getUserMedia(constraints);
  State.video.srcObject = stream;
  
  await new Promise(resolve => {
    State.video.onloadedmetadata = () => {
      State.video.play();
      resolve();
    };
  });
  
  // Store video dimensions
  State.layout.videoWidth = State.video.videoWidth;
  State.layout.videoHeight = State.video.videoHeight;
  
  // Get canvas container dimensions
  const container = document.getElementById('try-on-container') || State.canvas.parentElement;
  State.layout.canvasWidth = container?.clientWidth || State.layout.videoWidth;
  State.layout.canvasHeight = container?.clientHeight || State.layout.videoHeight;
  
  // Set canvas size
  State.canvas.width = State.layout.canvasWidth;
  State.canvas.height = State.layout.canvasHeight;
  
  // Calculate cover-fit scaling
  const scaleX = State.layout.canvasWidth / State.layout.videoWidth;
  const scaleY = State.layout.canvasHeight / State.layout.videoHeight;
  State.layout.scale = Math.max(scaleX, scaleY);
  
  // Calculate offsets for centering
  State.layout.offsetX = (State.layout.videoWidth * State.layout.scale - State.layout.canvasWidth) / 2;
  State.layout.offsetY = (State.layout.videoHeight * State.layout.scale - State.layout.canvasHeight) / 2;
  
  console.log(`[APP] Camera: ${State.layout.videoWidth}x${State.layout.videoHeight}`);
  console.log(`[APP] Canvas: ${State.layout.canvasWidth}x${State.layout.canvasHeight}`);
}

/**
 * Initialize Three.js scene
 */
function initThreeJS() {
  console.log('[APP] Initializing Three.js...');
  
  // Create renderer
  State.renderer = new THREE.WebGLRenderer({
    canvas: State.canvas,
    alpha: true,
    antialias: true,
    powerPreference: 'high-performance'
  });
  
  State.renderer.setSize(State.layout.canvasWidth, State.layout.canvasHeight);
  const targetPixelRatio = State.optimizedSettings?.rendering?.pixelRatio || window.devicePixelRatio;
  State.renderer.setPixelRatio(Math.min(targetPixelRatio, 2));
  State.renderer.setClearColor(0x000000, 0);
  State.renderer.outputColorSpace = THREE.SRGBColorSpace;
  State.renderer.toneMapping = THREE.ACESFilmicToneMapping;
  State.renderer.toneMappingExposure = 1.0;
  
  // Create scene
  State.scene = new THREE.Scene();
  const pmremGenerator = new THREE.PMREMGenerator(State.renderer);
  State.scene.environment = pmremGenerator.fromScene(new RoomEnvironment(State.renderer), 0.04).texture;
  pmremGenerator.dispose();
  
  // Create perspective camera for true 3D (matched to pixel dimensions)
  const fov = 45;
  State.camera = new THREE.PerspectiveCamera(
    fov,
    State.layout.canvasWidth / State.layout.canvasHeight,
    1,
    4000
  );
  // Calculate Z distance so 1 three.js unit = 1 pixel at Z=0
  const cameraZ = (State.layout.canvasHeight / 2) / Math.tan(THREE.MathUtils.degToRad(fov / 2));
  State.camera.position.set(0, 0, cameraZ);
  State.camera.lookAt(0, 0, 0);
  State.cameraZ = cameraZ;
  State.layout.cameraZ = cameraZ;
  
  // True 3D Face Mesh Occluder (Crucial: invisible mask out of MediaPipe landmarks)
  State.faceOccluder = new FaceMeshOccluder();
  State.faceOccluder.getMesh().visible = false;
  State.scene.add(State.faceOccluder.getMesh());
  
  // Add lighting
  const ambientLight = new THREE.AmbientLight(0xffffff, 1.0);
  State.scene.add(ambientLight);
  
  const directionalLight = new THREE.DirectionalLight(0xffffff, 0.6);
  directionalLight.position.set(0, 100, 200);
  State.scene.add(directionalLight);
  
  const fillLight = new THREE.DirectionalLight(0xffffff, 0.3);
  fillLight.position.set(0, -50, 100);
  State.scene.add(fillLight);
  
  console.log('[APP] Three.js initialized');
}

// ============================================================
// MODEL LOADING & ORIENTATION
// ============================================================

/**
 * Load glasses model
 */
async function loadGlassesModel() {
  console.log(`[APP] Loading glasses model: ${State.modelPath} ...`);
  
  const loader = new GLTFLoader();
  const gltf = await loader.loadAsync(State.modelPath);
  const model = gltf.scene;
  State.modelParts = { leftTemple: null, rightTemple: null, frameFront: null };
  model.traverse((child) => {
    if (!child.isMesh || !child.material) return;
    const name = (child.name || '').toLowerCase();
    if (!State.modelParts.leftTemple && (name.includes('left') || name.includes('l_')) && (name.includes('temple') || name.includes('arm'))) {
      State.modelParts.leftTemple = child;
    }
    if (!State.modelParts.rightTemple && (name.includes('right') || name.includes('r_')) && (name.includes('temple') || name.includes('arm'))) {
      State.modelParts.rightTemple = child;
    }
    if (!State.modelParts.frameFront && (name.includes('front') || name.includes('frame') || name.includes('rim'))) {
      State.modelParts.frameFront = child;
    }

    child.castShadow = true;
    child.receiveShadow = false;
    const mat = child.material;
    if ('metalness' in mat) mat.metalness = Math.max(0.15, mat.metalness ?? 0.2);
    if ('roughness' in mat) mat.roughness = Math.min(0.55, mat.roughness ?? 0.45);
    if ('envMapIntensity' in mat) mat.envMapIntensity = 1.0;
    // Depth bias to reduce shimmer at face-occluder boundary (z-fighting-like artifacts).
    if ('polygonOffset' in mat) {
      mat.polygonOffset = true;
      mat.polygonOffsetFactor = -1;
      mat.polygonOffsetUnits = -1;
    }
  });

  // Step 1: Measure raw model dimensions
  model.updateMatrixWorld(true);
  const rawBox = new THREE.Box3().setFromObject(model);
  const rawSize = new THREE.Vector3();
  rawBox.getSize(rawSize);
  console.log(`[APP] Raw model size: X=${rawSize.x.toFixed(1)}, Y=${rawSize.y.toFixed(1)}, Z=${rawSize.z.toFixed(1)}`);

  if (CONFIG.AUTO_NORMALIZE_MODEL && rawSize.x > CONFIG.MODEL_NORMALIZE_THRESHOLD_WIDTH) {
    const normalizeScale = CONFIG.MODEL_NORMALIZE_TARGET_WIDTH / Math.max(rawSize.x, 1);
    model.scale.multiplyScalar(normalizeScale);
    model.updateMatrixWorld(true);

    const normalizedBox = new THREE.Box3().setFromObject(model);
    const normalizedSize = new THREE.Vector3();
    normalizedBox.getSize(normalizedSize);
    console.log(
      `[APP] Auto-normalized model by ${normalizeScale.toFixed(4)} => X=${normalizedSize.x.toFixed(1)}, Y=${normalizedSize.y.toFixed(1)}, Z=${normalizedSize.z.toFixed(1)}`
    );
  }

  // Apply import-orientation correction once before pivot/size fitting.
  model.rotation.set(
    THREE.MathUtils.degToRad(CONFIG.MODEL_FIX_ROTATION_DEG.x || 0),
    THREE.MathUtils.degToRad(CONFIG.MODEL_FIX_ROTATION_DEG.y || 0),
    THREE.MathUtils.degToRad(CONFIG.MODEL_FIX_ROTATION_DEG.z || 0)
  );
  model.updateMatrixWorld(true);

  // Step 2: Measure base model bounding box to compute center and scale
  // Note: We bypass heuristic rotation (orientGlassesModel) because it falsely triggers
  // on tall frames with short temples, causing temples to rotate 90 degrees downward.
  
  // Step 3: Re-measure from current orientation
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  const center = new THREE.Vector3();
  const size = new THREE.Vector3();
  box.getCenter(center);
  box.getSize(size);
  console.log(`[APP] Final model size: X=${size.x.toFixed(1)}, Y=${size.y.toFixed(1)}, Z=${size.z.toFixed(1)}`);

  // Step 5: Pivot correction
  // Prefer hinge midpoint pivot so scaling does not throw temples outward.
  let pivot = center;
  if (State.modelParts.leftTemple && State.modelParts.rightTemple) {
    const leftPos = new THREE.Vector3();
    const rightPos = new THREE.Vector3();
    State.modelParts.leftTemple.getWorldPosition(leftPos);
    State.modelParts.rightTemple.getWorldPosition(rightPos);
    pivot = leftPos.add(rightPos).multiplyScalar(0.5);
  }
  model.position.sub(pivot);

  // Small local corrections so the loaded model's lens centers sit on the pupil line.
  model.position.y += size.y * State.frameCalibration.modelLocalYOffsetRatio;
  model.position.z += size.z * State.frameCalibration.modelLocalZOffsetRatio;

  // Track width on X axis for scale normalization
  State.modelOrigWidth = Math.max(size.x, 1);

  // Cache temple baseline transforms for runtime hinge/yaw adjustments.
  if (State.modelParts.leftTemple) {
    State.modelParts.leftTemple.userData.baseRotation = State.modelParts.leftTemple.rotation.clone();
    State.modelParts.leftTemple.userData.baseScale = State.modelParts.leftTemple.scale.clone();
  }
  if (State.modelParts.rightTemple) {
    State.modelParts.rightTemple.userData.baseRotation = State.modelParts.rightTemple.rotation.clone();
    State.modelParts.rightTemple.userData.baseScale = State.modelParts.rightTemple.scale.clone();
  }
  
  console.log(`[APP] Model width for scaling: ${State.modelOrigWidth.toFixed(1)}`);
  
  // Create anchor group
  State.glassesAnchor = new THREE.Group();
  State.glassesAnchor.add(model);
  State.glassesAnchor.visible = false;
  State.scene.add(State.glassesAnchor);
  
  console.log('[APP] ✅ Glasses model loaded');
}


// ============================================================
// COORDINATE MAPPING
// ============================================================

/**
 * Map normalized landmark coordinates to canvas pixel coordinates
 */
function mapLandmarkToCanvas(landmark) {
  // Step 1: Mirror X coordinate to match the mirrored video
  const mirroredX = 1 - landmark.x;

  // Step 2: Convert from normalized [0,1] to video pixel coordinates
  const videoX = mirroredX * State.layout.videoWidth;
  const videoY = landmark.y * State.layout.videoHeight;

  // Step 3: Apply cover-fit scaling
  const scaledX = videoX * State.layout.scale;
  const scaledY = videoY * State.layout.scale;

  // Step 4: Apply offset for centering (cover-fit)
  const canvasX = scaledX - State.layout.offsetX;
  const canvasY = scaledY - State.layout.offsetY;

  // Step 5: Convert to center-relative coordinates
  const x = canvasX - State.layout.canvasWidth / 2;
  const y = -(canvasY - State.layout.canvasHeight / 2); // Invert Y for 3D space

  // Z coordinate: Scale appropriately
  const z = landmark.z * State.layout.videoWidth * State.layout.scale;

  return { x, y, z };
}

function clampScaleStep(nextValue, previousValue) {
  if (!Number.isFinite(previousValue)) return nextValue;
  const min = previousValue * (1 - CONFIG.MAX_SCALE_STEP);
  const max = previousValue * (1 + CONFIG.MAX_SCALE_STEP);
  return THREE.MathUtils.clamp(nextValue, min, max);
}

function computeTrackingConfidence(landmarks) {
  const lp = landmarks[468];
  const rp = landmarks[473];
  const forehead = landmarks[10];
  const chin = landmarks[152];
  const leftTemple = landmarks[234];
  const rightTemple = landmarks[454];
  if (!lp || !rp || !forehead || !chin || !leftTemple || !rightTemple) {
    return 0;
  }

  const eyeDistNorm = Math.hypot(rp.x - lp.x, rp.y - lp.y);
  const faceHeightNorm = Math.hypot(chin.x - forehead.x, chin.y - forehead.y);
  const templeSpanNorm = Math.hypot(rightTemple.x - leftTemple.x, rightTemple.y - leftTemple.y);
  const eyeDepthDelta = Math.abs((rp.z || 0) - (lp.z || 0));

  const eyeScore = THREE.MathUtils.clamp((eyeDistNorm - 0.035) / 0.06, 0, 1);
  const faceScore = THREE.MathUtils.clamp((faceHeightNorm - 0.20) / 0.22, 0, 1);
  const templeScore = THREE.MathUtils.clamp((templeSpanNorm - 0.12) / 0.22, 0, 1);
  const depthSymmetry = 1 - THREE.MathUtils.clamp(eyeDepthDelta / 0.04, 0, 1);

  return (eyeScore * 0.32) + (faceScore * 0.26) + (templeScore * 0.26) + (depthSymmetry * 0.16);
}

// ============================================================
// TRACKING & ALIGNMENT
// ============================================================

/**
 * Process landmarks and update glasses position - LENSEKART GRADE
 */
function updateGlassesPosition(landmarks, deltaTime) {
  if (!State.glassesAnchor || !landmarks) return;

  const lm = State.landmarkSmoother ? State.landmarkSmoother.filter(landmarks) : landmarks;

  // Key landmarks
  const leftEyeOuter = mapLandmarkToCanvas(lm[33]);
  const rightEyeOuter = mapLandmarkToCanvas(lm[263]);
  const leftEyeInner = mapLandmarkToCanvas(lm[133]);
  const rightEyeInner = mapLandmarkToCanvas(lm[362]);
  const noseBridge = mapLandmarkToCanvas(lm[6]); // Sellion (between eyes)
  const noseTip = mapLandmarkToCanvas(lm[1]);
  const leftTemple = mapLandmarkToCanvas(lm[234]);
  const rightTemple = mapLandmarkToCanvas(lm[454]);
  const leftCheek = mapLandmarkToCanvas(lm[116] || lm[127]);
  const rightCheek = mapLandmarkToCanvas(lm[345] || lm[356]);
  const forehead = mapLandmarkToCanvas(lm[10]);
  const chin = mapLandmarkToCanvas(lm[152]);

  // =====================
  // POSITION CALCULATION
  // =====================
  const eyeCenterX = (leftEyeOuter.x + rightEyeOuter.x) / 2;
  const posX = eyeCenterX;

  // Blend eye and nose anchors, then push downward by face proportion.
  const eyeCenterY = (leftEyeOuter.y + rightEyeOuter.y) / 2;
  const faceHeight = Math.hypot(chin.x - forehead.x, chin.y - forehead.y);
  const downShift = Math.max(faceHeight * 0.14, 14);
  const posY = ((eyeCenterY * 0.78) + (noseBridge.y * 0.22)) - downShift;

  // Depth blend from bridge + cheeks to keep temples closer to side-face depth.
  const faceDepth = (noseBridge.z + leftCheek.z + rightCheek.z) / 3;
  const posZ = (faceDepth * 0.7) + CONFIG.Z_OFFSET;
  const targetPosition = new THREE.Vector3(posX, posY, posZ);

  // =====================
  // SCALE CALCULATION
  // =====================
  const templeWidth = Math.hypot(
    leftTemple.x - rightTemple.x,
    leftTemple.y - rightTemple.y,
    leftTemple.z - rightTemple.z
  );

  const unclampedScale = (templeWidth * CONFIG.GLASSES_WIDTH_RATIO) / Math.max(State.modelOrigWidth, 1);
  const targetScaleValue = THREE.MathUtils.clamp(unclampedScale, CONFIG.SCALE_MIN, CONFIG.SCALE_MAX);
  const targetScale = new THREE.Vector3(targetScaleValue, targetScaleValue, targetScaleValue);

  // =====================
  // ROTATION CALCULATION
  // =====================
  const roll = Math.atan2(
    rightEyeOuter.y - leftEyeOuter.y,
    rightEyeOuter.x - leftEyeOuter.x
  );
  const yaw = (noseTip.x - eyeCenterX) * 0.002;
  const pitch = (noseTip.y - noseBridge.y) * 0.003;

  const targetRotation = new THREE.Quaternion();
  targetRotation.setFromEuler(new THREE.Euler(pitch, yaw, roll));

  // =====================
  // STABILIZATION
  // =====================
  State.stabilizer.update(targetPosition, targetRotation, targetScale, deltaTime);

  // =====================
  // APPLY TRANSFORM
  // =====================
  State.glassesAnchor.position.copy(State.stabilizer.position);
  State.glassesAnchor.quaternion.copy(State.stabilizer.rotation);
  State.glassesAnchor.scale.copy(State.stabilizer.scale);
  State.glassesAnchor.visible = true;

  // Temple-specific runtime alignment so arms wrap toward ears during head turns.
  if (State.modelParts.leftTemple && State.modelParts.rightTemple) {
    const leftBaseRotation = State.modelParts.leftTemple.userData.baseRotation || new THREE.Euler();
    const rightBaseRotation = State.modelParts.rightTemple.userData.baseRotation || new THREE.Euler();
    const leftBaseScale = State.modelParts.leftTemple.userData.baseScale || new THREE.Vector3(1, 1, 1);
    const rightBaseScale = State.modelParts.rightTemple.userData.baseScale || new THREE.Vector3(1, 1, 1);

    const leftHingeAngle = Math.atan2(
      leftTemple.y - leftEyeOuter.y,
      leftTemple.x - leftEyeOuter.x
    );
    const rightHingeAngle = Math.atan2(
      rightTemple.y - rightEyeOuter.y,
      rightTemple.x - rightEyeOuter.x
    );
    const yawDriven = yaw * CONFIG.TEMPLE_YAW_SENSITIVITY;
    const leftTargetY = leftBaseRotation.y + yawDriven + (leftHingeAngle * CONFIG.TEMPLE_HINGE_BLEND);
    const rightTargetY = rightBaseRotation.y - yawDriven - (rightHingeAngle * CONFIG.TEMPLE_HINGE_BLEND);

    State.modelParts.leftTemple.rotation.y = THREE.MathUtils.lerp(
      State.modelParts.leftTemple.rotation.y,
      leftTargetY,
      0.22
    );
    State.modelParts.rightTemple.rotation.y = THREE.MathUtils.lerp(
      State.modelParts.rightTemple.rotation.y,
      rightTargetY,
      0.22
    );

    State.modelParts.leftTemple.scale.x = leftBaseScale.x * CONFIG.TEMPLE_LENGTH_GAIN;
    State.modelParts.rightTemple.scale.x = rightBaseScale.x * CONFIG.TEMPLE_LENGTH_GAIN;
    State.modelParts.leftTemple.scale.y = leftBaseScale.y;
    State.modelParts.leftTemple.scale.z = leftBaseScale.z;
    State.modelParts.rightTemple.scale.y = rightBaseScale.y;
    State.modelParts.rightTemple.scale.z = rightBaseScale.z;
  }

  if (State.faceOccluder) {
    State.faceOccluder.update(lm, State.layout);
    State.faceOccluder.getMesh().visible = true;
  }

  const templePositions = State.templePositioner.calculateTemplePosition(lm, PD, templeWidth);
  updateStats(faceHeight, targetScaleValue, templePositions, 1);

  if (CONFIG.DEBUG) {
    drawDebugPoints([leftEyeOuter, rightEyeOuter, leftEyeInner, rightEyeInner, noseBridge, noseTip]);
  }
}

/**
 * Update stats display
 */
function updateStats(faceWidth, scale, templePositions, confidence = 1) {
  const faceWidthEl = document.getElementById('face-width');
  const scaleEl = document.getElementById('scale');
  const pdEl = document.getElementById('pd');
  
  if (faceWidthEl) faceWidthEl.textContent = `Face Width: ${faceWidth.toFixed(1)}px`;
  if (scaleEl) scaleEl.textContent = `Scale: ${scale.toFixed(3)}x`;
  if (pdEl) pdEl.textContent = `PD: ${PD}mm`;
  if (State.badge) {
    State.badge.style.opacity = `${THREE.MathUtils.clamp(0.45 + (confidence * 0.55), 0.45, 1)}`;
  }
  
  // Update temple positioning debug info
  if (templePositions && CONFIG.DEBUG) {
    console.log('[TEMPLE_POSITIONING] Left temple angle:', templePositions.left.angle.toFixed(1) + '°');
    console.log('[TEMPLE_POSITIONING] Right temple angle:', templePositions.right.angle.toFixed(1) + '°');
    console.log('[TEMPLE_POSITIONING] Confidence:', (templePositions.confidence * 100).toFixed(1) + '%');
  }
}

/**
 * Draw debug points
 */
function drawDebugPoints(points) {
  if (!window.debugLayer) {
    window.debugLayer = new THREE.Group();
    State.scene.add(window.debugLayer);
    
    const geometry = new THREE.SphereGeometry(3, 8, 8);
    for (let i = 0; i < points.length; i++) {
      const material = new THREE.MeshBasicMaterial({
        color: i === 2 ? 0x00ff00 : 0xff0000,
        depthTest: false
      });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.renderOrder = 999;
      window.debugLayer.add(mesh);
    }
  }
  
  const meshes = window.debugLayer.children;
  for (let i = 0; i < points.length && i < meshes.length; i++) {
    meshes[i].position.set(points[i].x, points[i].y, 100);
  }
}

// ============================================================
// RENDER LOOP
// ============================================================

/**
 * Main render loop
 */
function renderLoop() {
  if (!State.isInitialized) {
    requestAnimationFrame(renderLoop);
    return;
  }
  
  // Check video readiness
  if (State.video.readyState < 2 || !State.faceLandmarker) {
    requestAnimationFrame(renderLoop);
    return;
  }
  
  const deltaTime = State.clock.getDelta();
  const now = performance.now();
  if (now - State.lastProcessTime < State.frameIntervalMs) {
    State.renderer.render(State.scene, State.camera);
    requestAnimationFrame(renderLoop);
    return;
  }
  State.lastProcessTime = now;
  
  try {
    // Detect face landmarks
    const result = State.faceLandmarker.detectForVideo(State.video, now);
    
    if (result?.landmarks) {
      updateGlassesPosition(result.landmarks, deltaTime);
      
      if (State.badge) {
        State.badge.classList.add('active');
      }
    } else {
      State.landmarkSmoother?.reset();
      State.stabilizer?.reset();
      State.scaleEstimate = null;
      State.lastTargetPose = null;
      if (State.glassesAnchor) {
        State.glassesAnchor.visible = false;
      }
      if (State.faceOccluder) {
        State.faceOccluder.getMesh().visible = false;
      }
      
      if (State.badge) {
        State.badge.classList.remove('active');
      }
    }
    
    // Render scene
    State.renderer.render(State.scene, State.camera);
    
  } catch (error) {
    console.error('[APP] Render error:', error);
  }
  
  State.frameCount++;
  requestAnimationFrame(renderLoop);
}

// ============================================================
// ERROR HANDLING
// ============================================================

/**
 * Show error screen
 */
function showError(message) {
  if (State.loadingScreen) {
    State.loadingScreen.innerHTML = `
      <div style="text-align: center; padding: 2rem;">
        <div style="font-size: 3rem; margin-bottom: 1rem;">⚠️</div>
        <h2 style="margin-bottom: 0.5rem;">Error</h2>
        <p style="color: #888; margin-bottom: 1rem;">${message}</p>
        <button onclick="location.reload()" style="
          background: linear-gradient(135deg, #667eea, #764ba2);
          color: white;
          border: none;
          padding: 0.75rem 2rem;
          border-radius: 2rem;
          cursor: pointer;
        ">Retry</button>
      </div>
    `;
  }
}

// ============================================================
// EVENT LISTENERS
// ============================================================

// Handle window resize
window.addEventListener('resize', () => {
  if (!State.isInitialized || !State.renderer) return;
  
  const container = document.getElementById('try-on-container') || State.canvas.parentElement;
  State.layout.canvasWidth = container?.clientWidth || State.layout.canvasWidth;
  State.layout.canvasHeight = container?.clientHeight || State.layout.canvasHeight;
  
  // Recalculate scaling
  const scaleX = State.layout.canvasWidth / State.layout.videoWidth;
  const scaleY = State.layout.canvasHeight / State.layout.videoHeight;
  State.layout.scale = Math.max(scaleX, scaleY);
  State.layout.offsetX = (State.layout.videoWidth * State.layout.scale - State.layout.canvasWidth) / 2;
  State.layout.offsetY = (State.layout.videoHeight * State.layout.scale - State.layout.canvasHeight) / 2;
  
  // Update camera
  State.camera.aspect = State.layout.canvasWidth / State.layout.canvasHeight;
  State.camera.updateProjectionMatrix();
  
  // Update renderer
  State.renderer.setSize(State.layout.canvasWidth, State.layout.canvasHeight);
});

// Cleanup on page unload
window.addEventListener('beforeunload', () => {
  if (State.video && State.video.srcObject) {
    State.video.srcObject.getTracks().forEach(track => track.stop());
  }
});

// ============================================================
// START APPLICATION
// ============================================================

// Start when DOM is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initialize);
} else {
  initialize();
}

// Export for debugging
window.appState = State;
window.appConfig = CONFIG;
window.frameCalibration = {
  get: () => ({ ...State.frameCalibration }),
  set: async (nextCalibration) => {
    State.frameCalibration = mergeCalibration(State.frameCalibration, nextCalibration || {});
    persistCalibrationOverrides();
    await reloadGlassesModel();
  },
  clear: async () => {
    clearCalibrationOverrides();
    await loadFrameConfiguration();
    await reloadGlassesModel();
  }
};
