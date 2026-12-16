// Copies the shared phone UI (../public) into the app's www folder
const fs = require('fs'), path = require('path');
const dst = path.join(__dirname, 'www');
fs.rmSync(dst, { recursive: true, force: true });
fs.cpSync(path.join(__dirname, '..', 'public'), dst, { recursive: true });
