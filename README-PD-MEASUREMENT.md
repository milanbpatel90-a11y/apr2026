# PD Measurement Replica

A complete pupillary distance measurement application using credit card reference.

## Prerequisites

- Node.js (v14 or higher)
- npm or yarn

## Installation

1. Install backend dependencies:
```bash
cd backend
npm install
```

2. Start the server:
```bash
npm start
```

Or for development with auto-reload:
```bash
npm run dev
```

3. Open browser:
```
http://localhost:3000
```

## Features

- ✅ Pixel-perfect UI matching the reference screenshots
- ✅ Camera integration for face capture
- ✅ Credit card reference measurement
- ✅ Real-time face detection guidance
- ✅ PD calculation and display
- ✅ Responsive design
- ✅ Privacy-focused (no photo storage)

## API Endpoints

- `GET /api/measurement/config` - Get measurement configuration
- `POST /api/measurement/initialize` - Initialize measurement session
- `POST /api/measurement/measure` - Process face measurement
- `POST /api/measurement/validate-card` - Validate card position
- `POST /api/measurement/save` - Save measurement result

## Browser Support

- Chrome (recommended)
- Firefox
- Safari
- Edge

Note: Camera access requires HTTPS or localhost.

## Project Structure

```
pd-measurement-replica/
├── backend/
│   ├── server.js           # Express server
│   ├── package.json
│   └── routes/
│       └── measurement.js  # API routes
└── frontend/
    ├── index.html
    ├── index-v2.html       # Main application
    ├── css/
    │   └── styles.css      # All styles
    └── js/
        └── measurement-replica.js  # Main logic
```

## Development

The application uses:
- **Backend**: Node.js + Express
- **Frontend**: Vanilla JavaScript (no framework required)
- **Styling**: Pure CSS with CSS variables
- **Camera**: WebRTC getUserMedia API

## Production Deployment

For production:
1. Set up HTTPS (required for camera access)
2. Configure CORS properly
3. Set environment variables for PORT
4. Use a process manager like PM2

```bash
npm install -g pm2
pm2 start backend/server.js --name pd-measurement
```

## License

MIT
