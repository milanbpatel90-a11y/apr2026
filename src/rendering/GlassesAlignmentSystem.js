/**
 * GlassesAlignmentSystem.js
 * 
 * Production-grade 3D glasses alignment for virtual try-on.
 * Following the STRICT GUIDE for Blender .glb connection and alignment fix.
 */

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import GUI from 'lil-gui';

export class GlassesAlignmentSystem {
  constructor(options = {}) {
    // 1. STEP 4 — CREATE CORRECT STRUCTURE
    this.anchor = new THREE.Group();
    this.calibrator = new THREE.Group();
    this.glassesModel = null;
    
    this.anchor.add(this.calibrator);
    
    // Config for STEP 6 — APPLY CALIBRATION
    this.config = {
      scale: 2.8,
      autoScaleFactor: 24,
      offsetX: 0.0,
      offsetY: -0.03,
      offsetZ: 0.12,
      rotX: 0.1,
      rotY: 0.0,
      rotZ: 0.0,
      ...options
    };

    this.userAdjustments = {
      offsetX: 0,
      offsetY: 0,
      offsetZ: 0,
      rotationX: 0,
      rotationY: 0,
      rotationZ: 0,
      scale: 1
    };

    // GUI Admin Panel
    this.gui = null;

    // Scene setup
    this.scene = null;
    this.camera = null;
    this.renderer = null;
    this.modelLoaded = false;
  }

  initialize(canvas) {
    this.scene = new THREE.Scene();
    
    // FIX 5 — CAMERA SETUP (THREE.JS)
    // Field of view 45, aspect 640/480, near 0.1, far 100
    this.camera = new THREE.PerspectiveCamera(45, 640 / 480, 0.1, 100);
    this.camera.position.z = 1.5;
    
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true
    });
    
    // FIX 1 — FORCE VIDEO + CANVAS SAME SIZE (MANDATORY)
    canvas.width = 640;
    canvas.height = 480;
    this.renderer.setSize(640, 480);
    this.renderer.setPixelRatio(1); // Set to 1 for precise pixel mapping
    
    this.scene.add(this.anchor);
    
    // 🧪 QUICK TEST — DEBUG CUBE (ATTACHED TO CALIBRATOR)
    const cube = new THREE.Mesh(
      new THREE.BoxGeometry(0.15, 0.15, 0.15),
      new THREE.MeshBasicMaterial({ 
        color: 0x00ff00, // Green for "system active"
        wireframe: true, 
        transparent: true, 
        opacity: 0.8 
      })
    );
    this.calibrator.add(cube);
    this.debugCube = cube;

    // Add a grid helper to see the scene orientation
    const grid = new THREE.GridHelper(2, 20, 0xffffff, 0x444444);
    grid.rotation.x = Math.PI / 2;
    grid.position.z = -1;
    this.scene.add(grid);
    
    // Add basic lights
    // FIX 7 — LIGHTING (IMPORTANT)
    this.scene.add(new THREE.AmbientLight(0xffffff, 1.2)); // Increased intensity
    const dirLight = new THREE.DirectionalLight(0xffffff, 1.0);
    dirLight.position.set(0, 5, 5);
    this.scene.add(dirLight);

    // Initial calibration
    this.applyCalibration();
    
    // Initialize Admin Panel
    this.initAdminPanel();
  }

  /**
   * Initialize lil-gui Admin Panel for live calibration
   */
  initAdminPanel() {
    if (this.gui) return;
    
    this.gui = new GUI({ title: '🕶️ Live Calibration' });
    
    // POSITION
    const posFolder = this.gui.addFolder('Position');
    posFolder.add(this.config, 'offsetX', -0.2, 0.2, 0.001).name('X Offset').onChange(() => this.applyCalibration());
    posFolder.add(this.config, 'offsetY', -0.2, 0.2, 0.001).name('Y Offset').onChange(() => this.applyCalibration());
    posFolder.add(this.config, 'offsetZ', -0.5, 0.5, 0.001).name('Z Offset').onChange(() => this.applyCalibration());
    posFolder.open();
    
    // ROTATION
    const rotFolder = this.gui.addFolder('Rotation');
    rotFolder.add(this.config, 'rotX', -1, 1, 0.01).name('X Rotation').onChange(() => this.applyCalibration());
    rotFolder.add(this.config, 'rotY', -1, 1, 0.01).name('Y Rotation').onChange(() => this.applyCalibration());
    rotFolder.add(this.config, 'rotZ', -1, 1, 0.01).name('Z Rotation').onChange(() => this.applyCalibration());
    rotFolder.open();
    
    // SCALE
    const scaleFolder = this.gui.addFolder('Scale');
    scaleFolder.add(this.config, 'scale', 1, 5, 0.01).name('Global Scale').onChange(() => this.applyCalibration());
    scaleFolder.open();
    
    // SAVE BUTTON
    this.gui.add({ 
      save: () => { 
        console.log("%c 🎯 CALIBRATION SAVED!", "color: #f9df64; font-weight: bold; font-size: 14px;");
        console.log("COPY THIS JSON INTO YOUR CONFIG:");
        console.log(JSON.stringify(this.config, null, 2));
        alert("Calibration JSON logged to console!");
      } 
    }, "save").name('💾 SAVE TO CONSOLE');
  }

  // 2. STEP 3 — LOAD MODEL (THREE.JS)
  async loadModel(modelPath, calibrationPath = null) {
    const loader = new GLTFLoader();
    const dracoLoader = new DRACOLoader();
    dracoLoader.setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.6/');
    loader.setDRACOLoader(dracoLoader);

    // Add a loading indicator (Yellow Box)
    const loaderBox = new THREE.Mesh(
      new THREE.BoxGeometry(0.1, 0.05, 0.02),
      new THREE.MeshBasicMaterial({ color: 0xffff00 })
    );
    this.calibrator.add(loaderBox);

    try {
      console.log(`[ALIGNMENT] Attempting to load model: ${modelPath} 🕶️`);
      
      const gltf = await loader.loadAsync(modelPath);
      console.log("GLTF LOADED SUCCESS ✅", gltf);

      // Remove loading indicator
      this.calibrator.remove(loaderBox);
      
      // 1. Remove old model and dispose
      if (this.glassesModel) {
        this.calibrator.remove(this.glassesModel);
        this.glassesModel.traverse(obj => {
          if (obj.geometry) obj.geometry.dispose();
          if (obj.material) {
            if (Array.isArray(obj.material)) obj.material.forEach(m => m.dispose());
            else obj.material.dispose();
          }
        });
      }

      this.glassesModel = gltf.scene;
      
      // Force materials and visibility
      this.glassesModel.traverse((obj) => {
        if (obj.isMesh) {
          obj.visible = true;
          if (obj.material) {
            obj.material.side = THREE.DoubleSide;
            obj.material.opacity = 1.0;
            obj.material.transparent = false;
            obj.material.needsUpdate = true;
          }
        }
      });

      this.glassesModel.scale.set(1, 1, 1);
      this.glassesModel.position.set(0, 0, 0);
      this.glassesModel.visible = true;
      
      this.calibrator.add(this.glassesModel);
      this.modelLoaded = true;
      
      // Hide debug cube once model is loaded
      if (this.debugCube) this.debugCube.visible = false;

      // 3. Load calibration
      if (calibrationPath) {
        try {
          const res = await fetch(calibrationPath);
          if (res.ok) {
            const config = await res.json();
            this.config = { ...this.config, ...config };
            this.applyCalibration();
          }
        } catch (e) {
          console.warn("[ALIGNMENT] Calibration load failed, using defaults");
        }
      }

      console.log(`[ALIGNMENT] Ready: ${modelPath}`);
    } catch (error) {
      console.error('[ALIGNMENT] LOAD FAILED! ❌', error);
      // Change loader box to red on failure
      loaderBox.material.color.set(0xff0000);
    }
  }

  // 3. STEP 6 — APPLY CALIBRATION (FINAL FIX)
  applyCalibration() {
    const uiOffsetScale = 0.001;
    const uiRotationScale = Math.PI / 180;
    const finalScale = (this.config.scale || 1) * (this.userAdjustments.scale || 1);

    this.calibrator.position.set(
      this.config.offsetX + ((this.userAdjustments.offsetX || 0) * uiOffsetScale),
      this.config.offsetY + ((this.userAdjustments.offsetY || 0) * uiOffsetScale),
      this.config.offsetZ + ((this.userAdjustments.offsetZ || 0) * uiOffsetScale)
    );

    this.calibrator.rotation.set(
      this.config.rotX + ((this.userAdjustments.rotationX || 0) * uiRotationScale),
      this.config.rotY + ((this.userAdjustments.rotationY || 0) * uiRotationScale),
      this.config.rotZ + ((this.userAdjustments.rotationZ || 0) * uiRotationScale)
    );

    this.calibrator.scale.set(
      finalScale,
      finalScale,
      finalScale
    );
  }

  // 4. STEP 5 & 7 — FACE TRACKING & SMOOTHING (AUTO-FIT)
  updateAlignment(trackingData, anatomyData, deltaTime = 0.016) {
    if (!this.modelLoaded || !trackingData.landmarks) return;

    const landmarks = trackingData.landmarks;
    
    // LANDMARKS (33: Left Eye, 263: Right Eye, 1: Nose Bridge)
    const leftEye = landmarks[33];
    const rightEye = landmarks[263];
    const nose = landmarks[1];

    if (!leftEye || !rightEye || !nose) return;

    // ---------------------------- 
    // CENTER POSITION 
    // ---------------------------- 
    const centerX = (leftEye.x + rightEye.x) / 2;
    const centerY = (leftEye.y + rightEye.y) / 2;

    // ---------------------------- 
    // DISTANCE (FACE WIDTH) 
    // ---------------------------- 
    const dx = rightEye.x - leftEye.x;
    const dy = rightEye.y - leftEye.y;
    const distance = Math.sqrt(dx * dx + dy * dy);

    // ---------------------------- 
    // AUTO SCALE (KEY) 
    // ---------------------------- 
    // Base scale factor adjusted for realistic glasses-to-eye-distance ratio
    const baseScale = (this.config.scale || 1) * (this.userAdjustments.scale || 1);
    const autoScale = distance * (this.config.autoScaleFactor || 24);
    const targetScale = Math.max(baseScale, autoScale);

    // ---------------------------- 
    // SMOOTHING (LERP) 
    // ---------------------------- 
    const lerp = (a, b, t) => a + (b - a) * t;
    const smoothing = 0.4; // 0.4 - 0.5 for balance between stability and responsiveness

    // FIX 4 — NORMALIZE LANDMARKS (CRITICAL)
    // MediaPipe gives 0-1 values, convert to -1 to 1 for Three.js scene space
    const sceneX = (centerX - 0.5) * 2;
    const sceneY = -(centerY - 0.5) * 2;

    // APPLY POSITION WITH SMOOTHING
    this.anchor.position.x = lerp(this.anchor.position.x, sceneX, smoothing);
    this.anchor.position.y = lerp(this.anchor.position.y, sceneY, smoothing);
    // Depth mapping: use eye distance to calculate Z, anchored at -1.0 as baseline
    const targetZ = -distance * 2; 
    this.anchor.position.z = lerp(this.anchor.position.z, targetZ, smoothing);

    // APPLY SCALE WITH SMOOTHING
    this.calibrator.scale.x = lerp(this.calibrator.scale.x, targetScale, smoothing);
    this.calibrator.scale.y = lerp(this.calibrator.scale.y, targetScale, smoothing);
    this.calibrator.scale.z = lerp(this.calibrator.scale.z, targetScale, smoothing);

    // ---------------------------- 
    // APPLY ROTATION (AUTO TILT)
    // ---------------------------- 
    // Roll (Z-axis)
    this.anchor.rotation.z = Math.atan2(dy, dx);
    
    // Pitch (X-axis) - Face tilt up/down
    this.anchor.rotation.x = (nose.y - centerY) * 2;
    
    // Yaw (Y-axis) - Face turn left/right
    this.anchor.rotation.y = (nose.x - centerX) * 2;
  }

  render() {
    if (this.renderer && this.scene && this.camera) {
      this.renderer.render(this.scene, this.camera);
    }
  }

  setUserAdjustments(adjustments) {
    this.userAdjustments = { ...this.userAdjustments, ...adjustments };
    this.applyCalibration();
  }

  destroy() {
    if (this.renderer) {
      this.renderer.dispose();
    }
  }
}

export default GlassesAlignmentSystem;
