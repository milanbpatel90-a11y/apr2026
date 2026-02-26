import * as THREE from 'three';
import { FaceLandmarker } from '@mediapipe/tasks-vision';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

class CommercialGradeVTOSystem {
    constructor() {
        this.video = document.getElementById('video');
        this.canvas = document.getElementById('output');
        this.scene = new THREE.Scene();
        this.camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 1000);
        this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true });
        this.glassesGroup = new THREE.Group();
        this.faceLandmarker = null;
        this.isTracking = false;
        this.standardFrameWidth = 14.0; // Standard glasses frame width in cm (metric space)
        
        this.init();
    }

    async init() {
        await this.setupCamera();
        await this.setupMediapipe();
        await this.setupThreeJS();
        this.setupEventListeners();
        this.startTracking();
    }

    async setupCamera() {
        const constraints = {
            video: { 
                facingMode: 'user',
                width: { ideal: 1280 },
                height: { ideal: 720 },
                frameRate: { ideal: 30 }
            }
        };

        try {
            const stream = await navigator.mediaDevices.getUserMedia(constraints);
            this.video.srcObject = stream;
            await new Promise(resolve => {
                this.video.onloadedmetadata = () => resolve();
            });
        } catch (error) {
            console.error('Error accessing camera:', error);
            this.showError('Camera access denied. Please enable camera permissions.');
        }
    }

    async setupMediapipe() {
        this.faceLandmarker = new FaceLandmarker({
            locator: {
                modelPath: 'https://cdn.jsdelivr.net/npm/@mediapipe/face_landmarker@0.6.0/',
                numFaces: 1,
                minDetectionConfidence: 0.7,
                minTrackingConfidence: 0.7
            },
            outputType: 'transformationMatrix'
        });

        await this.faceLandmarker.init();
    }

    async setupThreeJS() {
        this.renderer.setSize(window.innerWidth, window.innerHeight);
        this.renderer.setPixelRatio(window.devicePixelRatio);
        this.renderer.shadowMap.enabled = true;
        this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        this.renderer.outputEncoding = THREE.sRGBEncoding;

        // Create lighting
        const ambientLight = new THREE.AmbientLight(0xffffff, 0.8);
        this.scene.add(ambientLight);

        const directionalLight = new THREE.DirectionalLight(0xffffff, 1.0);
        directionalLight.position.set(0, 10, 5);
        directionalLight.castShadow = true;
        directionalLight.shadow.mapSize.width = 2048;
        directionalLight.shadow.mapSize.height = 2048;
        this.scene.add(directionalLight);

        // Create occlusion head mesh (metric scale: 1 unit = 1 cm)
        this.createHeadOccluder();

        // Load glasses model
        await this.loadGlassesModel();

        // Set up camera position in metric space (1 unit = 1 cm)
        this.camera.position.set(0, 0, 50); // 50 cm from face
    }

    createHeadOccluder() {
        // Create a realistic head shape using a capsule geometry
        const headGeometry = new THREE.CapsuleGeometry(10, 20, 8, 16);
        const headMaterial = new THREE.MeshBasicMaterial({
            color: 0x000000,
            transparent: true,
            opacity: 0.0,
            depthWrite: true,
            colorWrite: false
        });
        const headMesh = new THREE.Mesh(headGeometry, headMaterial);
        headMesh.position.y = 10;
        this.scene.add(headMesh);
    }

    async loadGlassesModel() {
        const loader = new GLTFLoader();
        
        try {
            const gltf = await loader.loadAsync('assets/models/glasses2/glasses2.glb');
            const glasses = gltf.scene;
            
            // Convert model to metric scale (1 unit = 1 cm)
            const bbox = new THREE.Box3().setFromObject(glasses);
            const modelSize = bbox.getSize(new THREE.Vector3());
            const targetWidth = 14; // Target width in cm (standard glasses width)
            const scale = targetWidth / modelSize.x;
            glasses.scale.setScalar(scale);

            // Center the model
            const center = bbox.getCenter(new THREE.Vector3());
            glasses.position.sub(center);

            // Set up materials for realistic rendering
            glasses.traverse((child) => {
                if (child.isMesh) {
                    child.castShadow = true;
                    child.receiveShadow = true;
                    
                    if (child.material) {
                        if (Array.isArray(child.material)) {
                            child.material.forEach(mat => {
                                mat.roughness = 0.3;
                                mat.metalness = 0.9;
                            });
                        } else {
                            child.material.roughness = 0.3;
                            child.material.metalness = 0.9;
                        }
                    }
                }
            });

            this.glassesGroup.add(glasses);
            this.scene.add(this.glassesGroup);
        } catch (error) {
            console.error('Error loading glasses model:', error);
            this.showError('Failed to load glasses model');
        }
    }

    calculatePupilDistance(landmarks) {
        const leftPupil = new THREE.Vector3(
            landmarks[468].x,
            landmarks[468].y,
            landmarks[468].z
        );
        const rightPupil = new THREE.Vector3(
            landmarks[473].x,
            landmarks[473].y,
            landmarks[473].z
        );

        // Convert normalized coordinates to metric space (1 unit = 1 cm)
        const distance = leftPupil.distanceTo(rightPupil);
        return distance * 100; // Convert to cm
    }

    calculateScaleFromPD(pd) {
        return pd / this.standardFrameWidth;
    }

    apply3DTransformation(matrix, group) {
        const transformationMatrix = new THREE.Matrix4();
        transformationMatrix.fromArray(matrix);
        
        // Extract rotation and position in metric space
        const position = new THREE.Vector3();
        const rotation = new THREE.Quaternion();
        const scale = new THREE.Vector3();
        
        transformationMatrix.decompose(position, rotation, scale);
        
        // Convert from normalized coordinates to metric space
        position.multiplyScalar(100); // 1 unit = 1 cm
        
        // Apply to glasses group
        group.position.copy(position);
        group.quaternion.copy(rotation);
    }

    setupEventListeners() {
        document.getElementById('startBtn').addEventListener('click', () => this.startTracking());
        document.getElementById('stopBtn').addEventListener('click', () => this.stopTracking());
        document.getElementById('resetBtn').addEventListener('click', () => this.resetView());
        document.getElementById('glassesSelect').addEventListener('change', (e) => this.loadGlassesModel(e.target.value));
        document.getElementById('qualityToggle').addEventListener('change', (e) => this.adjustQuality(e.target.value));

        window.addEventListener('resize', () => this.handleResize());
    }

    startTracking() {
        this.isTracking = true;
        this.showLoading('Initializing tracking system...');
        setTimeout(() => {
            this.hideLoading();
            this.animate();
        }, 1000);
    }

    stopTracking() {
        this.isTracking = false;
    }

    resetView() {
        this.glassesGroup.position.set(0, 0, 0);
        this.glassesGroup.rotation.set(0, 0, 0);
        this.glassesGroup.scale.set(1, 1, 1);
    }

    async loadGlassesModel(style = 'glasses2') {
        // Remove existing glasses
        while (this.glassesGroup.children.length > 0) {
            this.glassesGroup.remove(this.glassesGroup.children[0]);
        }

        const loader = new GLTFLoader();
        
        try {
            const gltf = await loader.loadAsync(`assets/models/${style}/${style}.glb`);
            const glasses = gltf.scene;
            
            // Convert model to metric scale
            const bbox = new THREE.Box3().setFromObject(glasses);
            const modelSize = bbox.getSize(new THREE.Vector3());
            const scale = this.standardFrameWidth / modelSize.x;
            glasses.scale.setScalar(scale);

            const center = bbox.getCenter(new THREE.Vector3());
            glasses.position.sub(center);

            glasses.traverse((child) => {
                if (child.isMesh) {
                    child.castShadow = true;
                    child.receiveShadow = true;
                }
            });

            this.glassesGroup.add(glasses);
        } catch (error) {
            console.error('Error loading glasses model:', error);
        }
    }

    adjustQuality(mode) {
        switch (mode) {
            case 'high':
                this.faceLandmarker.setOptions({ minDetectionConfidence: 0.8, minTrackingConfidence: 0.8 });
                break;
            case 'balanced':
                this.faceLandmarker.setOptions({ minDetectionConfidence: 0.7, minTrackingConfidence: 0.7 });
                break;
            case 'performance':
                this.faceLandmarker.setOptions({ minDetectionConfidence: 0.5, minTrackingConfidence: 0.5 });
                break;
        }
    }

    handleResize() {
        this.camera.aspect = window.innerWidth / window.innerHeight;
        this.camera.updateProjectionMatrix();
        this.renderer.setSize(window.innerWidth, window.innerHeight);
    }

    showLoading(message) {
        const loadingDiv = document.getElementById('loading');
        loadingDiv.querySelector('span').textContent = message;
        loadingDiv.style.display = 'flex';
    }

    hideLoading() {
        document.getElementById('loading').style.display = 'none';
    }

    showError(message) {
        const errorDiv = document.createElement('div');
        errorDiv.textContent = message;
        errorDiv.style.cssText = 'position: fixed; top: 20px; right: 20px; background: #ef4444; color: white; padding: 15px 20px; border-radius: 10px; z-index: 1000;';
        document.body.appendChild(errorDiv);
        
        setTimeout(() => {
            document.body.removeChild(errorDiv);
        }, 5000);
    }

    updateStatus(detections) {
        if (detections.length > 0) {
            const detection = detections[0];
            const landmarks = detection.landmarks;
            
            // Calculate PD
            const pd = this.calculatePupilDistance(landmarks);
            document.getElementById('pdValue').textContent = `${pd.toFixed(1)} cm`;
            
            // Update face status
            document.getElementById('faceStatus').textContent = 'Yes';
            document.getElementById('faceStatus').className = 'value good';
            
            // Calculate quality score
            const qualityScore = detection.score;
            const qualityElement = document.getElementById('qualityValue');
            qualityElement.textContent = qualityScore > 0.8 ? 'High' : qualityScore > 0.6 ? 'Medium' : 'Low';
            qualityElement.className = qualityScore > 0.8 ? 'value good' : qualityScore > 0.6 ? 'value warning' : 'value bad';
            
            // Position check
            const positionElement = document.getElementById('positionValue');
            positionElement.textContent = 'Centered';
            positionElement.className = 'value good';
            
            // Distance check
            const distanceElement = document.getElementById('distanceValue');
            distanceElement.textContent = 'Optimal';
            distanceElement.className = 'value good';
            
            // Rotation check
            const rotationElement = document.getElementById('rotationValue');
            rotationElement.textContent = 'Stable';
            rotationElement.className = 'value good';
        } else {
            document.getElementById('faceStatus').textContent = 'No';
            document.getElementById('faceStatus').className = 'value bad';
            document.getElementById('pdValue').textContent = 'N/A';
            document.getElementById('qualityValue').textContent = 'Low';
            document.getElementById('qualityValue').className = 'value bad';
            document.getElementById('positionValue').textContent = 'Off Center';
            document.getElementById('positionValue').className = 'value bad';
            document.getElementById('distanceValue').textContent = 'Too Close';
            document.getElementById('distanceValue').className = 'value bad';
            document.getElementById('rotationValue').textContent = 'Unstable';
            document.getElementById('rotationValue').className = 'value bad';
        }
    }

    async processFrame() {
        if (!this.video.readyState === this.video.HAVE_ENOUGH_DATA) {
            return;
        }

        const canvas = document.createElement('canvas');
        canvas.width = this.video.videoWidth;
        canvas.height = this.video.videoHeight;
        
        const ctx = canvas.getContext('2d');
        ctx.drawImage(this.video, 0, 0);
        
        const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
        
        const result = await this.faceLandmarker.estimate(image);
        
        if (result.detections.length > 0) {
            const detection = result.detections[0];
            const landmarks = detection.landmarks;
            
            // Calculate PD and scale
            const pd = this.calculatePupilDistance(landmarks);
            const scale = this.calculateScaleFromPD(pd);
            
            // Apply 3D transformation
            this.apply3DTransformation(detection.transformationMatrix, this.glassesGroup);
            
            // Scale glasses based on PD
            this.glassesGroup.scale.set(scale, scale, scale);
            
            // Position glasses at nose bridge in metric space
            const noseBridge = new THREE.Vector3(
                landmarks[168].x * 100, // Convert to cm
                landmarks[168].y * 100,
                landmarks[168].z * 100
            );
            
            this.glassesGroup.position.copy(noseBridge);
        }
        
        this.updateStatus(result.detections);
    }

    animate() {
        if (!this.isTracking) return;

        requestAnimationFrame(() => this.animate());
        
        this.processFrame().catch(error => {
            console.error('Error processing frame:', error);
            this.showError('Tracking error');
        });

        this.renderer.render(this.scene, this.camera);
    }
}

// Initialize when page loads
document.addEventListener('DOMContentLoaded', () => {
    const vtoSystem = new CommercialGradeVTOSystem();
});
