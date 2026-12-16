const { app, BrowserWindow, Tray, Menu, ipcMain, nativeImage, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const QRCode = require('qrcode');
const { start, lanIPs } = require('./server');

// Fixes blank white windows caused by GPU/driver problems on some PCs
app.disableHardwareAcceleration();

if (!app.requestSingleInstanceLock()) app.quit();

let win, tray, srv, quitting = false;
const pinFile = () => path.join(app.getPath('userData'), 'pin.txt');
function newPin() {
  const p = String(crypto.randomInt(1000, 9999));
  fs.mkdirSync(app.getPath('userData'), { recursive: true });
  fs.writeFileSync(pinFile(), p);
  return p;
}
function loadPin() {
  try { const p = fs.readFileSync(pinFile(), 'utf8').trim(); if (/^\d{4}$/.test(p)) return p; } catch {}
  return newPin();
}

async function info() {
  const addrs = lanIPs().map(ip => `${ip}:${srv.port}`);
  const qr = addrs[0] ? await QRCode.toDataURL('http://' + addrs[0], { margin: 1, width: 240 }) : null;
  return { addrs, pin: srv.getPin(), qr, autostart: app.getLoginItemSettings().openAtLogin };
}

function showWindow() {
  if (!win) {
    win = new BrowserWindow({ width: 400, height: 660, resizable: false, autoHideMenuBar: true, title: 'Phone Remote', backgroundColor: '#14171c',
      icon: path.join(__dirname, 'build', 'icon.png'), webPreferences: { preload: path.join(__dirname, 'preload.js') } });
    win.loadFile(path.join(__dirname, 'desk', 'index.html'));
    // If the window page can't load, show why instead of a blank window. F12 opens developer tools.
    win.webContents.on('did-fail-load', (_e, code, desc, url) => {
      win.loadURL('data:text/html,' + encodeURIComponent(
        '<body style="font:15px system-ui;padding:20px"><h3>Phone Remote could not load its window</h3>' +
        '<p>' + desc + ' (' + code + ')</p><p style="word-break:break-all;color:#666">' + url + '</p>' +
        '<p>The "desk" folder is probably missing from the GitHub repository. Add it, then build again.</p></body>'));
    });
    win.webContents.on('before-input-event', (_e, i) => { if (i.type === 'keyDown' && i.key === 'F12') win.webContents.toggleDevTools(); });
    win.on('close', e => { if (!quitting) { e.preventDefault(); win.hide(); } }); // keep running in the tray
  }
  win.show(); win.focus();
}

app.on('second-instance', showWindow);
app.on('window-all-closed', () => {});
app.on('before-quit', () => { quitting = true; });

app.whenReady().then(async () => {
  try { srv = await start({ pin: loadPin() }); }
  catch (e) { dialog.showErrorBox('Phone Remote could not start', e.message); return app.quit(); }

  ipcMain.handle('info', info);
  ipcMain.handle('new-pin', () => { srv.setPin(newPin()); return info(); });
  ipcMain.handle('autostart', (_, v) => { app.setLoginItemSettings({ openAtLogin: !!v }); return info(); });

  const icon = nativeImage.createFromPath(path.join(__dirname, 'build', 'icon.png')).resize({ width: 18, height: 18 });
  tray = new Tray(icon);
  tray.setToolTip('Phone Remote');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Show address and PIN', click: showWindow },
    { type: 'separator' },
    { label: 'Quit', click: () => { quitting = true; app.quit(); } },
  ]));
  tray.on('click', showWindow);
  showWindow();
});
