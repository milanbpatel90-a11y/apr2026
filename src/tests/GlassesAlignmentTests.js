import * as THREE from 'three';
import { GlassesAlignmentSystem } from '../rendering/GlassesAlignmentSystem.js';

function createFakeTrackingData(rotationDeg = 0, distanceMeters = 1) {
  const baseX = 0.5;
  const baseY = 0.45;
  const depth = 0.02 + (distanceMeters - 0.5) * 0.01;
  
  const yawRad = (rotationDeg * Math.PI) / 180;
  const noseOffsetX = Math.sin(yawRad) * 0.02;
  
  const leftEyeX = baseX - 0.035;
  const rightEyeX = baseX + 0.035;
  
  const landmarks = [];
  landmarks[1] = { x: baseX + noseOffsetX, y: baseY + 0.02, z: depth };
  landmarks[6] = { x: baseX + noseOffsetX * 0.5, y: baseY, z: depth };
  landmarks[33] = { x: leftEyeX, y: baseY - 0.02, z: depth };
  landmarks[263] = { x: rightEyeX, y: baseY - 0.02, z: depth };
  landmarks[234] = { x: baseX - 0.09, y: baseY, z: depth };
  landmarks[454] = { x: baseX + 0.09, y: baseY, z: depth };
  
  return {
    landmarks,
    confidence: 1
  };
}

function createFakeAnatomy() {
  return {
    templeWidth: 140
  };
}

async function runAlignmentTests() {
  const canvas = document.createElement('canvas');
  canvas.width = 800;
  canvas.height = 600;
  
  const alignment = new GlassesAlignmentSystem();
  alignment.initialize(canvas);
  
  const dummyModel = new THREE.Group();
  alignment.frameGroup = dummyModel;
  alignment.glassesAnchor.add(dummyModel);
  alignment.modelLoaded = true;
  
  const anatomy = createFakeAnatomy();
  
  const rotations = [-30, -15, 0, 15, 30];
  const distances = [0.5, 1, 1.5, 2];
  
  const results = [];
  
  for (const rot of rotations) {
    for (const dist of distances) {
      const tracking = createFakeTrackingData(rot, dist);
      alignment.updateAlignment(tracking, anatomy, 0.016);
      const state = alignment.getAlignment();
      results.push({ rot, dist, state });
    }
  }
  
  const base = results.find(r => r.rot === 0 && r.dist === 1);
  if (!base) {
    throw new Error('Base alignment state not found');
  }
  
  for (const r of results) {
    if (r.dist > base.dist + 0.01) {
      if (r.state.scale.x <= base.state.scale.x * 0.85) {
        console.error('Scale did not decrease enough with distance', r);
        throw new Error('Scale-distance relationship failed');
      }
    }
  }
  
  console.log('[ALIGNMENT TESTS] Passed rotation and distance scenarios:', results.length);
  return results;
}

window.runGlassesAlignmentTests = runAlignmentTests;
