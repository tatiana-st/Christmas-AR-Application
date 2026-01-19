# Christmas AR — Prototype

Prototype web AR app that uses the camera and OpenCV.js heuristics to detect a door, ceiling, and a ceiling line, then overlays festive decorations (SVGs) roughly at those positions.

Run locally (requires secure context / localhost):

1. From this project directory run a static server. Example with Python 3:

```bash
python -m http.server 8000
```

2. Open `http://localhost:8000` in a mobile device or desktop with camera access and allow the camera.

Notes and suggestions:
Using more realistic overlays
--------------------------------
You can replace the simple SVGs with realistic PNGs (transparent background) by placing files in the `assets/` folder and enabling the "Use realistic images (local)" checkbox in the control panel.

Recommended filenames (place into the project's `assets/` directory):
- `real_wreath.png`
- `real_starburst.png`
- `real_garland.png`

Example PowerShell commands to download images (replace the URLs with any image you prefer):

```powershell
# example (replace URL with an image you have the right to use)
curl -L -o .\assets\real_wreath.png "https://example.com/path/to/wreath.png"
curl -L -o .\assets\real_starburst.png "https://example.com/path/to/starburst.png"
curl -L -o .\assets\real_garland.png "https://example.com/path/to/garland.png"
```

Notes:
- Use PNGs with transparent backgrounds for best compositing results.
- If you prefer remote images, you can edit `index.html` or `app.js` to point overlays at external URLs, but local images avoid CORS/browser-blocking issues.
