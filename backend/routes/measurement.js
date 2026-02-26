const express = require('express');
const router = express.Router();

// Configuration endpoint
router.get('/config', (req, res) => {
  try {
    const config = {
      measurement: {
        cardWidth: 85.6, // mm - standard credit card width
        cardHeight: 53.98, // mm - standard credit card height
        cardDimensions: {
          inches: {
            width: 3.37,
            height: 2.13
          },
          mm: {
            width: 85.6,
            height: 53.98
          }
        },
        minDistance: 300, // mm - minimum distance from camera
        maxDistance: 600, // mm - maximum distance from camera
        recommendedDistance: 400, // mm
      },
      camera: {
        minWidth: 640,
        minHeight: 480,
        idealWidth: 1280,
        idealHeight: 720,
        maxWidth: 1920,
        maxHeight: 1080,
        facingMode: 'user'
      },
      face: {
        minConfidence: 0.8,
        detectionTimeout: 10000, // 10 seconds
        maxFaces: 1
      },
      pd: {
        min: 54, // mm
        max: 74, // mm
        average: 63 // mm
      },
      lighting: {
        minBrightness: 0.3,
        recommended: 0.6
      },
      instructions: {
        removeGlasses: true,
        removeHat: true,
        wellLit: true,
        cardRequired: true,
        cardType: 'magnetic'
      },
      privacy: {
        storePhoto: false,
        purpose: 'measurement only',
        retention: 'session only'
      }
    };

    res.json(config);
  } catch (error) {
    console.error('Config error:', error);
    res.status(500).json({ error: 'Failed to load configuration' });
  }
});

// Initialize measurement session
router.post('/initialize', (req, res) => {
  try {
    const sessionId = `session_${Date.now()}_${Math.random().toString(36).substring(2, 11)}`;

    res.json({
      success: true,
      sessionId,
      message: 'Measurement session initialized',
      config: {
        cardDimensions: '2.13" x 3.38"',
        steps: [
          'Position card under nose',
          'Ensure good lighting',
          'Look straight at camera',
          'Hold still for capture'
        ]
      }
    });
  } catch (error) {
    console.error('Initialize error:', error);
    res.status(500).json({ error: 'Failed to initialize session' });
  }
});

// Process face measurement
router.post('/measure', (req, res) => {
  try {
    const { pd } = req.body;

    console.log('Received request for /measure:', { pd });

    // Simulated PD measurement
    // In production, this would use face detection API
    const simulatedPD = Math.floor(Math.random() * (68 - 58) + 58);
    const sessionId = `session_${Date.now()}_${Math.random().toString(36).substring(2, 11)}`;

    res.json({
      success: true,
      sessionId,
      measurement: {
        pd: simulatedPD,
        unit: 'mm',
        confidence: 0.95,
        timestamp: new Date().toISOString(),
        method: 'card-reference'
      }
    });
  } catch (error) {
    console.error('Measurement error:', error);
    res.status(500).json({ error: 'Failed to process measurement' });
  }
});

// Validate card detection
router.post('/validate-card', (req, res) => {
  try {
    res.json({
      success: true,
      cardDetected: true,
      cardPosition: {
        x: 320,
        y: 240,
        width: 300,
        height: 190
      },
      confidence: 0.92,
      message: 'Card properly positioned'
    });
  } catch (error) {
    console.error('Card validation error:', error);
    res.status(500).json({ error: 'Failed to validate card' });
  }
});

// Save measurement (optional)
router.post('/save', (req, res) => {
  try {
    const { pd } = req.body;

    // In production, save to database
    res.json({
      success: true,
      message: 'Measurement saved successfully',
      pd,
      savedAt: new Date().toISOString()
    });
  } catch (error) {
    console.error('Save error:', error);
    res.status(500).json({ error: 'Failed to save measurement' });
  }
});

// Gender selection endpoint
router.get('/select-gender', (req, res) => {
  try {
    res.json({
      success: true,
      message: 'Please select your gender.',
      options: ['man', 'woman']
    });
  } catch (error) {
    console.error('Gender selection error:', error);
    res.status(500).json({ error: 'Failed to load gender selection options' });
  }
});

// Face shape detection endpoint
router.post('/detect-face-shape', async (req, res) => {
  try {
    const { image } = req.body; // Expecting base64 encoded image

    if (!image) {
      return res.status(400).json({ success: false, message: 'Image is required for face shape detection.' });
    }

    // Simulate face shape detection (replace with actual logic using Mediapipe or OpenCV)
    const faceShapes = ['Oval', 'Round', 'Square', 'Heart', 'Diamond'];
    const detectedShape = faceShapes[Math.floor(Math.random() * faceShapes.length)];

    res.json({
      success: true,
      faceShape: detectedShape,
      message: 'Face shape detected successfully.'
    });
  } catch (error) {
    console.error('Face shape detection error:', error);
    res.status(500).json({ success: false, message: 'Failed to detect face shape.' });
  }
});

module.exports = router;
