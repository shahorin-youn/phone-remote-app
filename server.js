// Phone Remote server. Run directly (`npm start`) or from the desktop app.
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const { mouse, keyboard, Key, Button, Point } = require('@nut-tree-fork/nut-js');

mouse.config.autoDelayMs = 0;
keyboard.config.autoDelayMs = 0;

const KEYS = {
  enter: Key.Enter, backspace: Key.Backspace, tab: Key.Tab, esc: Key.Escape,
  up: Key.Up, down: Key.Down, left: Key.Left, right: Key.Right,
  delete: Key.Delete, home: Key.Home, end: Key.End, space: Key.Space,
  pageup: Key.PageUp, pagedown: Key.PageDown,
  volup: Key.AudioVolUp, voldown: Key.AudioVolDown, mute: Key.AudioMute,
  playpause: Key.AudioPlay, next: Key.AudioNext, prev: Key.AudioPrev,
  win: Key.LeftSuper, ctrl: Key.LeftControl, alt: Key.LeftAlt, shift: Key.LeftShift,
  c: Key.C, v: Key.V, x: Key.X, a: Key.A, z: Key.Z, f4: Key.F4, f5: Key.F5,
};

async function handle(m) {
  switch (m.t) {
    case 'move': { const p = await mouse.getPosition(); await mouse.setPosition(new Point(Math.round(p.x + m.dx), Math.round(p.y + m.dy))); break; }
    case 'click': await mouse.click(m.b === 'right' ? Button.RIGHT : m.b === 'middle' ? Button.MIDDLE : Button.LEFT); break;
    case 'double': await mouse.doubleClick(Button.LEFT); break;
    case 'down': await mouse.pressButton(Button.LEFT); break;
    case 'up': await mouse.releaseButton(Button.LEFT); break;
    case 'scroll': { const n = Math.round(Math.abs(m.dy)); if (n > 0) m.dy > 0 ? await mouse.scrollDown(n) : await mouse.scrollUp(n); break; }
    case 'text': if (m.s) await keyboard.type(String(m.s).slice(0, 500)); break;
    case 'key': { const k = KEYS[m.k]; if (k !== undefined) { await keyboard.pressKey(k); await keyboard.releaseKey(k); } break; }
    case 'combo': { const ks = (m.k || []).map(x => KEYS[x]).filter(x => x !== undefined); if (ks.length) { await keyboard.pressKey(...ks); await keyboard.releaseKey(...ks.reverse()); } break; }
  }
}

function lanIPs() {
  return Object.values(os.networkInterfaces()).flat().filter(i => i.family === 'IPv4' && !i.internal).map(i => i.address);
}

function listen(server, port, tries = 10) {
  return new Promise((resolve, reject) => {
    const onErr = e => {
      if (e.code === 'EADDRINUSE' && tries > 0) resolve(listen(server, port + 1, tries - 1));
      else reject(e);
    };
    server.once('error', onErr);
    server.listen(port, '0.0.0.0', () => { server.removeListener('error', onErr); resolve(port); });
  });
}

// PIN brute-force protection: 5 wrong PINs from one address = locked out for 60 seconds.
const MAX_FAILS = 5, LOCK_MS = 60000;
const fails = new Map(); // ip -> { n, until }
const isLocked = ip => { const f = fails.get(ip); return !!f && f.until > Date.now(); };
function recordFail(ip) {
  const f = fails.get(ip) || { n: 0, until: 0 };
  f.n++;
  if (f.n >= MAX_FAILS) { f.n = 0; f.until = Date.now() + LOCK_MS; }
  fails.set(ip, f);
}

async function start({ port = 3000, pin = String(crypto.randomInt(1000, 10000)), admin } = {}) {
  // Uses ./public, or this folder if the files were copied flat
  const ROOT = fs.existsSync(path.join(__dirname, 'public', 'index.html')) ? path.join(__dirname, 'public') : __dirname;
  const TYPES = { '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml' };
  const FILES = new Set(['index.html', 'manifest.json', 'icon.svg']);

  const server = http.createServer((req, res) => {
    // PC-only info page (address, PIN, QR). Refused for any other device or website.
    if (req.url.split('?')[0].startsWith('/pc')) {
      const url = req.url.split('?')[0];
      const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress || '');
      const hostOk = /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host || '');
      const o = req.headers.origin;
      if (!admin || !local || !hostOk || (o && o !== 'http://' + req.headers.host)) { res.writeHead(403); return res.end('This page is only available on the PC itself.'); }
      const json = v => Promise.resolve(v).then(d => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(d)); })
        .catch(e => { res.writeHead(500); res.end(String(e && e.message || e)); });
      if (url === '/pc/info') return json(admin.info());
      if (url === '/pc/new-pin' && req.method === 'POST') return json(admin.newPin());
      if (url === '/pc/autostart' && req.method === 'POST') return json(admin.autostart(/[?&]v=1/.test(req.url)));
      return fs.readFile(path.join(__dirname, 'desk', 'index.html'), (err, data) => {
        if (err) { res.writeHead(404); return res.end('Not found'); }
        res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(data);
      });
    }
    // A malformed address like /%E0%A4%A would make decodeURIComponent throw and crash the server
    let name;
    try { name = decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html'; }
    catch { res.writeHead(400); return res.end('Bad request'); }
    if (!FILES.has(name)) name = name === 'favicon.ico' ? 'icon.svg' : 'index.html';
    fs.readFile(path.join(ROOT, name), (err, data) => {
      if (err) { res.writeHead(404); return res.end('Not found'); }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(name)] || 'application/octet-stream' });
      res.end(data);
    });
  });

  const wss = new WebSocketServer({ server });
  let busy = Promise.resolve();
  wss.on('connection', (ws, req) => {
    const ip = req.socket.remoteAddress || '';
    let authed = false;
    ws.on('error', () => {});
    ws.on('message', (raw) => {
      let m; try { m = JSON.parse(raw); } catch { return; }
      if (!authed) {
        if (isLocked(ip)) { ws.send(JSON.stringify({ t: 'bad' })); return ws.close(); }
        if (m.t === 'auth' && typeof m.pin === 'string' && m.pin === pin) { authed = true; fails.delete(ip); ws.send(JSON.stringify({ t: 'ok' })); }
        else { recordFail(ip); ws.send(JSON.stringify({ t: 'bad' })); }
        return;
      }
      busy = busy.then(() => handle(m)).catch(e => console.error(e.message));
    });
  });

  const actualPort = await listen(server, port);
  return {
    port: actualPort,
    getPin: () => pin,
    setPin: (p) => { pin = p; wss.clients.forEach(c => c.close()); }, // disconnect old devices
    close: () => { wss.close(); server.close(); },
  };
}

module.exports = { start, lanIPs };

// ---- command-line mode ----
if (require.main === module) {
  const qrcode = require('qrcode-terminal');
  start({ port: Number(process.env.PORT) || 3000 }).then(s => {
    console.log('\n  Phone Remote is running\n');
    lanIPs().forEach(ip => { const url = `http://${ip}:${s.port}`; console.log(`  Open on your phone: ${url}`); qrcode.generate(url, { small: true }); });
    console.log(`\n  PIN: ${s.getPin()}\n  (Phone and PC must be on the same Wi-Fi)\n`);
  }).catch(e => { console.error('Could not start:', e.message); process.exit(1); });
}
