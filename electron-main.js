const { app, BrowserWindow, Tray, Menu, ipcMain, nativeImage, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const QRCode = require('qrcode');
const { start, lanIPs } = require('./server');

// Fixes blank/black windows caused by GPU/driver problems on some PCs.
// disableHardwareAcceleration() alone is not enough on some Windows setups,
// so the GPU process and GPU compositing are switched off as well.
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-gpu');
app.commandLine.appendSwitch('disable-gpu-compositing');

// A second copy must stop completely, not just ask to quit and keep running.
if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }

let win, tray, srv, quitting = false, fellBack = false;
const pinFile = () => path.join(app.getPath('userData'), 'pin.txt');
function log(...a) {
  try { fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.appendFileSync(path.join(app.getPath('userData'), 'log.txt'), new Date().toISOString() + ' ' + a.join(' ') + '\n'); } catch {}
}
function newPin() {
  const p = String(crypto.randomInt(1000, 10000)); // 1000-9999 inclusive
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
const admin = {
  info,
  newPin: () => { srv.setPin(newPin()); return info(); },
  autostart: v => { app.setLoginItemSettings({ openAtLogin: !!v }); return info(); },
};

function openInBrowser() { if (srv) shell.openExternal(`http://127.0.0.1:${srv.port}/pc`); }
function fallback(why) {
  log('window problem:', why);
  if (fellBack) return;
  fellBack = true; openInBrowser();
}

// Detects a window that is blank (nothing drawn) and opens the same page in the browser instead
async function checkWindow(wc) {
  try {
    if (wc.isDestroyed()) return;
    const img = await Promise.race([wc.capturePage(), new Promise((_, r) => setTimeout(() => r(new Error('timeout')), 3000))]);
    const size = img.getSize();
    if (!size.width) return fallback('empty capture');
    const b = img.toBitmap(); const seen = new Set();
    for (let i = 0; i + 3 < b.length; i += 4 * 13) { seen.add(b.readUInt32LE(i)); if (seen.size > 3) break; }
    log('window colours seen:', seen.size);
    if (seen.size < 3) fallback('window looks blank');
  } catch (e) { fallback('check failed: ' + e.message); }
}

function showWindow() {
  if (!win || win.isDestroyed()) {
    win = new BrowserWindow({ width: 400, height: 720, resizable: false, autoHideMenuBar: true, title: 'Phone Remote', backgroundColor: '#14171c',
      icon: path.join(__dirname, 'build', 'icon.png'), webPreferences: { preload: path.join(__dirname, 'preload.js') } });
    const wc = win.webContents;
    wc.on('did-finish-load', () => { log('window loaded'); setTimeout(() => checkWindow(wc), 3000); });
    wc.on('render-process-gone', (_e, d) => fallback('renderer gone: ' + d.reason));
    wc.on('console-message', (_e, _l, m) => log('console:', m));
    wc.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
      if (!isMainFrame || code === -3) return; // ignore sub-frame errors and aborted loads
      fallback('load failed: ' + desc + ' ' + url);
      win.loadURL('data:text/html,' + encodeURIComponent('<body style="font:15px system-ui;padding:20px"><h3>Phone Remote could not load its window</h3><p>' + desc + ' (' + code + ')</p><p>Opening the page in your browser instead.</p></body>'));
    });
    wc.on('before-input-event', (_e, i) => { if (i.type === 'keyDown' && i.key === 'F12') wc.toggleDevTools(); });
    win.loadFile(path.join(__dirname, 'desk', 'index.html'));
    win.on('close', e => { if (!quitting) { e.preventDefault(); win.hide(); } }); // keep running in the tray
  }
  win.show(); win.focus();
}

app.on('second-instance', showWindow);
app.on('window-all-closed', () => {});
app.on('before-quit', () => { quitting = true; });
process.on('uncaughtException', e => log('uncaught:', e.stack || e.message));

app.whenReady().then(async () => {
  try { srv = await start({ pin: loadPin(), admin }); }
  catch (e) { log('start failed:', e.stack || e.message); dialog.showErrorBox('Phone Remote could not start', e.message); return app.quit(); }
  log('server on port', srv.port);

  ipcMain.handle('info', info);
  ipcMain.handle('new-pin', admin.newPin);
  ipcMain.handle('autostart', (_, v) => admin.autostart(v));

  const icon = nativeImage.createFromPath(path.join(__dirname, 'build', 'icon.png')).resize({ width: 18, height: 18 });
  tray = new Tray(icon);
  tray.setToolTip('Phone Remote');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Show address and PIN', click: showWindow },
    { label: 'Open address and PIN in browser', click: openInBrowser },
    { type: 'separator' },
    { label: 'Quit', click: () => { quitting = true; app.quit(); } },
  ]));
  tray.on('click', showWindow);
  showWindow();
});
