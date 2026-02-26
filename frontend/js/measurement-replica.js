/**
 * PD Measurement Replica Application
 * Main JavaScript file for handling PD measurement functionality
 */

class PDMeasurement {
    constructor() {
        this.config = null;
        this.sessionId = null;
        this.stream = null;
        this.video = null;
        this.canvas = null;
        this.selectedGender = null;
        this.apiBase = window.location.origin + '/api/measurement';

        this.init();
    }

    async init() {
        // Wait for DOM to be ready
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', () => this.setup());
        } else {
            this.setup();
        }
    }

    async setup() {
        // Cache DOM elements
        this.genderModal = document.getElementById('genderModal');
        this.modal = document.getElementById('instructionsModal');
        this.cameraView = document.getElementById('cameraView');
        this.video = document.getElementById('video');
        this.canvas = document.getElementById('canvas');
        this.loadingOverlay = document.getElementById('loadingOverlay');
        this.resultModal = document.getElementById('resultModal');

        console.log('DOM elements cached:', {
            genderModal: !!this.genderModal,
            modal: !!this.modal,
            cameraView: !!this.cameraView,
            video: !!this.video,
            canvas: !!this.canvas
        });

        // Bind event listeners
        this.bindEvents();

        // Load configuration
        await this.loadConfig();
    }

    bindEvents() {
        // Gender selection buttons
        const menBtn = document.getElementById('menButton');
        const womenBtn = document.getElementById('womenButton');

        if (menBtn) {
            menBtn.addEventListener('click', () => this.selectGender('men'));
        }
        if (womenBtn) {
            womenBtn.addEventListener('click', () => this.selectGender('women'));
        }

        // Start button
        const startBtn = document.getElementById('startButton');
        if (startBtn) {
            startBtn.addEventListener('click', () => this.startMeasurement());
        }

        // Close modal button
        const closeBtn = document.getElementById('closeModal');
        if (closeBtn) {
            closeBtn.addEventListener('click', () => this.closeModal());
        }

        // Capture button
        const captureBtn = document.getElementById('captureButton');
        if (captureBtn) {
            captureBtn.addEventListener('click', () => this.captureImage());
        }

        // Cancel button
        const cancelBtn = document.getElementById('cancelButton');
        if (cancelBtn) {
            cancelBtn.addEventListener('click', () => this.cancelMeasurement());
        }

        // Retake button
        const retakeBtn = document.getElementById('retakeButton');
        if (retakeBtn) {
            retakeBtn.addEventListener('click', () => this.retakeMeasurement());
        }

        // Save button
        const saveBtn = document.getElementById('saveButton');
        if (saveBtn) {
            saveBtn.addEventListener('click', () => this.saveMeasurement());
        }

        // Modal overlay click
        const overlay = document.querySelector('.modal-overlay');
        if (overlay) {
            overlay.addEventListener('click', () => this.closeModal());
        }

        // Add event listener for "Get Face Shape" button
        const faceShapeBtn = document.getElementById('getFaceShapeButton');
        if (faceShapeBtn) {
            faceShapeBtn.addEventListener('click', async () => {
                const imageData = this.captureImageData(); // Capture image data from the video feed
                await this.detectFaceShape(imageData);
            });
        }

        // Add event listener for "Improve Fit" button
        const improveFitBtn = document.getElementById('improveFitButton');
        if (improveFitBtn) {
            improveFitBtn.addEventListener('click', () => {
                window.location.href = '/improve-fit'; // Redirect to improve fit page
            });
        }

        // Add event listener for "Upload Image" button
        const uploadImageBtn = document.getElementById('uploadImageButton');
        if (uploadImageBtn) {
            const fileInput = uploadImageBtn.querySelector('input[type="file"]');
            if (fileInput) {
                fileInput.addEventListener('change', async (event) => {
                    const file = event.target.files[0];
                    if (file) {
                        const reader = new FileReader();
                        reader.onload = async (e) => {
                            const imageData = e.target.result;
                            await this.detectFaceShape(imageData);
                        };
                        reader.readAsDataURL(file);
                    }
                });
            }
        }

        // Add event listener for "Add to Favorite Products" button
        const addToFavoritesBtn = document.getElementById('addToFavoritesButton');
        if (addToFavoritesBtn) {
            addToFavoritesBtn.addEventListener('click', () => {
                alert('Product added to favorites!');
            });
        }
    }

    async loadConfig() {
        try {
            const response = await fetch(`${this.apiBase}/config`);
            if (!response.ok) {
                throw new Error(`HTTP error! status: ${response.status}`);
            }
            this.config = await response.json();
            console.log('Configuration loaded:', this.config);
        } catch (error) {
            console.error('Failed to load configuration:', error);
            this.showError('Failed to load measurement configuration. Please refresh the page.');
        }
    }

    selectGender(gender) {
        console.log('Gender selected:', gender);
        this.selectedGender = gender;

        // Hide gender modal
        if (this.genderModal) {
            this.genderModal.classList.remove('active');
            this.genderModal.classList.add('hidden');
        }

        // Show instructions modal
        if (this.modal) {
            this.modal.classList.remove('hidden');
            this.modal.classList.add('active');
        }
    }

    async startMeasurement() {
        console.log('startMeasurement called');
        try {
            // Initialize session
            console.log('Initializing session...');
            const initResponse = await fetch(`${this.apiBase}/initialize`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                }
            });

            if (!initResponse.ok) {
                throw new Error('Failed to initialize session');
            }

            const initData = await initResponse.json();
            this.sessionId = initData.sessionId;
            console.log('Session initialized:', this.sessionId);

            // Close modal first
            console.log('Closing modal...');
            if (this.modal) {
                this.modal.classList.remove('active');
                this.modal.classList.add('hidden');
            }

            // Show camera view
            console.log('Starting camera...');
            await this.startCamera();
        } catch (error) {
            console.error('Error starting measurement:', error);
            this.showError('Failed to start measurement. Please try again.');
        }
    }

    async startCamera() {
        try {
            console.log('startCamera called');

            // Get camera view element
            const cameraView = document.getElementById('cameraView');
            if (!cameraView) {
                console.error('Camera view element not found');
                this.showError('Camera view not available');
                return;
            }

            // Show camera view - remove all hidden classes and set display
            cameraView.classList.remove('hidden');
            cameraView.style.display = 'flex';
            console.log('Camera view display set to:', cameraView.style.display);
            console.log('Camera view classes:', cameraView.className);

            // Wait for DOM update
            await new Promise(resolve => setTimeout(resolve, 100));

            const constraints = {
                video: {
                    width: { ideal: 1280 },
                    height: { ideal: 720 },
                    facingMode: 'user'
                },
                audio: false
            };

            console.log('Requesting camera access...');
            this.stream = await navigator.mediaDevices.getUserMedia(constraints);
            console.log('Camera access granted');

            if (this.video) {
                this.video.srcObject = this.stream;
                // Wait for video to be ready
                await new Promise((resolve) => {
                    this.video.onloadedmetadata = () => {
                        console.log('Video metadata loaded, readyState:', this.video.readyState);
                        this.video.play()
                            .then(() => {
                                console.log('Video playing');
                                resolve();
                            })
                            .catch(err => {
                                console.error('Video play error:', err);
                                resolve();
                            });
                    };
                    // Handle case where metadata is already loaded
                    if (this.video.readyState >= 1) {
                        console.log('Video already loaded, readyState:', this.video.readyState);
                        this.video.play()
                            .then(() => {
                                console.log('Video playing (already loaded)');
                                resolve();
                            })
                            .catch(err => {
                                console.error('Video play error:', err);
                                resolve();
                            });
                    }
                });
                console.log('Camera started successfully');
            } else {
                console.error('Video element not found');
                this.showError('Video element not available');
            }
        } catch (error) {
            console.error('Camera error:', error);
            const cameraView = document.getElementById('cameraView');
            if (cameraView) {
                cameraView.classList.add('hidden');
                cameraView.style.display = 'none';
            }
            if (error.name === 'NotAllowedError') {
                this.showError('Camera permission denied. Please allow camera access and try again.');
            } else if (error.name === 'NotFoundError') {
                this.showError('No camera found. Please connect a camera and try again.');
            } else {
                this.showError('Unable to access camera: ' + error.message);
            }
        }
    }

    async captureImage() {
        try {
            // Show loading
            this.loadingOverlay.classList.remove('hidden');

            // Capture frame from video
            const context = this.canvas.getContext('2d');
            this.canvas.width = this.video.videoWidth;
            this.canvas.height = this.video.videoHeight;
            context.drawImage(this.video, 0, 0);

            // Convert to base64
            const imageData = this.canvas.toDataURL('image/jpeg', 0.8);

            // Send to server for processing
            const measureResponse = await fetch(`${this.apiBase}/measure`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    imageData,
                    sessionId: this.sessionId
                })
            });

            if (!measureResponse.ok) {
                throw new Error('Measurement failed');
            }

            const result = await measureResponse.json();

            // Hide loading
            this.loadingOverlay.classList.add('hidden');

            // Stop camera
            this.stopCamera();

            // Show result
            this.showResult(result.measurement);

        } catch (error) {
            console.error('Capture error:', error);
            this.loadingOverlay.classList.add('hidden');
            this.showError('Failed to process measurement. Please try again.');
        }
    }

    showResult(measurement) {
        const pdValue = document.getElementById('pdValue');
        const confidenceValue = document.getElementById('confidenceValue');

        if (pdValue) {
            pdValue.textContent = measurement.pd;
        }

        if (confidenceValue) {
            confidenceValue.textContent = Math.round(measurement.confidence * 100);
        }

        this.resultModal.classList.remove('hidden');
        this.resultModal.classList.add('active');
    }

    cancelMeasurement() {
        this.stopCamera();
        if (this.modal) {
            this.modal.classList.remove('hidden');
            this.modal.classList.add('active');
        }
    }

    retakeMeasurement() {
        this.resultModal.classList.add('hidden');
        this.resultModal.classList.remove('active');
        this.startMeasurement();
    }

    async saveMeasurement() {
        try {
            const pdValue = document.getElementById('pdValue').textContent;

            await fetch(`${this.apiBase}/save`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    pd: parseInt(pdValue),
                    sessionId: this.sessionId
                })
            });

            alert('Measurement saved successfully!');
            this.resultModal.classList.add('hidden');
            this.resultModal.classList.remove('active');
        } catch (error) {
            console.error('Save error:', error);
            this.showError('Failed to save measurement.');
        }
    }

    stopCamera() {
        console.log('stopCamera called');
        if (this.stream) {
            this.stream.getTracks().forEach(track => track.stop());
            this.stream = null;
        }
        if (this.video) {
            this.video.srcObject = null;
        }
        if (this.cameraView) {
            this.cameraView.classList.add('hidden');
            this.cameraView.style.display = 'none';
        }
        console.log('Camera stopped');
    }

    closeModal() {
        // Immediately hide the modal
        this.modal.classList.remove('active');
        this.modal.classList.add('hidden');
        this.modal.style.display = 'none';
    }

    showError(message) {
        // Simple alert for now - can be replaced with a custom modal
        alert(message);
    }

    async detectFaceShape(imageData) {
        try {
            const response = await fetch(`${this.apiBase}/detect-face-shape`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ image: imageData }),
            });

            const result = await response.json();
            if (result.success) {
                alert(`Detected Face Shape: ${result.faceShape}`);
            } else {
                alert('Failed to detect face shape. Please try again.');
            }
        } catch (error) {
            console.error('Error detecting face shape:', error);
            alert('An error occurred while detecting face shape.');
        }
    }

    captureImageData() {
        const canvas = document.createElement('canvas');
        canvas.width = this.video.videoWidth;
        canvas.height = this.video.videoHeight;
        const context = canvas.getContext('2d');
        context.drawImage(this.video, 0, 0, canvas.width, canvas.height);
        return canvas.toDataURL('image/png');
    }
}

// Initialize application
const app = new PDMeasurement();

// Export for module usage if needed
if (typeof module !== 'undefined' && module.exports) {
    module.exports = PDMeasurement;
}
