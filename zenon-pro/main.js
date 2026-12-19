/* ============================================================
   Zenón Conection Pro — proceso principal (Electron)
   Backend real: SSH, Telnet, Serie, escaneo IP, ping, WiFi,
   ejecución de comandos del sistema (Ethernet/Firewall).
   ============================================================ */
'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const net = require('net');
const os = require('os');
const { exec, execFile } = require('child_process');

let mainWindow = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#14171b',
    icon: path.join(__dirname, 'assets', 'icon.ico'),
    title: 'Zenón Conection Pro',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });
  mainWindow.removeMenu();
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  // Links externos en el navegador del sistema
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) { shell.openExternal(url); return { action: 'deny' }; }
    return { action: 'allow' };
  });
  // mainWindow.webContents.openDevTools();
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

/* =========================================================
   Utilidades
   ========================================================= */
function send(channel, payload) { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload); }
function run(cmd) {
  return new Promise((resolve) => {
    exec(cmd, { windowsHide: true, maxBuffer: 1024 * 1024 * 8 }, (err, stdout, stderr) => {
      resolve({ ok: !err, out: (stdout || '') + (stderr ? '\n' + stderr : ''), err: err ? err.message : null });
    });
  });
}

/* =========================================================
   SESIONES: SSH / TELNET / SERIAL
   Cada sesión tiene un id; el renderer escucha 'session-data',
   'session-close', 'session-error' con {id,...}.
   ========================================================= */
const sessions = new Map(); // id -> { type, kill(), write(data), resize?(c,r) }

ipcMain.handle('session-open', async (_e, opts) => {
  const id = opts.id;
  try {
    if (opts.type === 'telnet') return openTelnet(id, opts);
    if (opts.type === 'ssh') return await openSSH(id, opts);
    if (opts.type === 'serial') return await openSerial(id, opts);
    return { ok: false, error: 'Tipo desconocido' };
  } catch (e) { return { ok: false, error: e.message }; }
});

ipcMain.on('session-write', (_e, { id, data }) => {
  const s = sessions.get(id);
  if (s && s.write) { try { s.write(data); } catch (e) {} }
});
ipcMain.on('session-resize', (_e, { id, cols, rows }) => {
  const s = sessions.get(id);
  if (s && s.resize) { try { s.resize(cols, rows); } catch (e) {} }
});
ipcMain.on('session-close', (_e, { id }) => {
  const s = sessions.get(id);
  if (s && s.kill) { try { s.kill(); } catch (e) {} }
  sessions.delete(id);
});

/* -------- Telnet (net.Socket) -------- */
function openTelnet(id, { host, port }) {
  const sock = new net.Socket();
  sock.setNoDelay(true);
  sock.connect(port || 23, host, () => send('session-status', { id, status: 'conectado', ok: true }));
  // Negociación Telnet mínima: responder WILL/WONT/DO/DONT (0xFF ...) con rechazo educado
  sock.on('data', (buf) => {
    const clean = stripTelnet(sock, buf);
    if (clean.length) send('session-data', { id, data: clean.toString('binary') });
  });
  sock.on('error', (e) => send('session-error', { id, error: e.message }));
  sock.on('close', () => { send('session-close', { id }); sessions.delete(id); });
  sessions.set(id, { type: 'telnet', write: (d) => sock.write(Buffer.from(d, 'binary')), kill: () => sock.destroy() });
  return { ok: true };
}
const IAC = 255, DONT = 254, DO = 253, WONT = 252, WILL = 251, SB = 250, SE = 240;
function stripTelnet(sock, buf) {
  const out = []; let i = 0;
  while (i < buf.length) {
    if (buf[i] === IAC) {
      const cmd = buf[i + 1];
      if (cmd === DO) { sock.write(Buffer.from([IAC, WONT, buf[i + 2]])); i += 3; continue; }
      if (cmd === WILL) { sock.write(Buffer.from([IAC, DONT, buf[i + 2]])); i += 3; continue; }
      if (cmd === DONT || cmd === WONT) { i += 3; continue; }
      if (cmd === SB) { while (i < buf.length && buf[i] !== SE) i++; i++; continue; }
      i += 2; continue;
    }
    out.push(buf[i]); i++;
  }
  return Buffer.from(out);
}

/* -------- SSH (ssh2) -------- */
function openSSH(id, { host, port, username, password }) {
  return new Promise((resolve) => {
    let Client;
    try { Client = require('ssh2').Client; }
    catch (e) { return resolve({ ok: false, error: 'Módulo ssh2 no instalado (ejecuta npm install)' }); }
    const conn = new Client();
    conn.on('ready', () => {
      send('session-status', { id, status: 'autenticado', ok: true });
      conn.shell({ term: 'xterm-256color' }, (err, stream) => {
        if (err) { send('session-error', { id, error: err.message }); return; }
        stream.on('data', (d) => send('session-data', { id, data: d.toString('binary') }));
        stream.stderr.on('data', (d) => send('session-data', { id, data: d.toString('binary') }));
        stream.on('close', () => { conn.end(); });
        sessions.set(id, {
          type: 'ssh',
          conn,
          sftp: null,
          write: (d) => stream.write(Buffer.from(d, 'binary')),
          resize: (c, r) => { try { stream.setWindow(r, c, 0, 0); } catch (e) {} },
          kill: () => conn.end()
        });
      });
    });
    conn.on('error', (e) => { send('session-error', { id, error: e.message }); resolve({ ok: false, error: e.message }); });
    conn.on('close', () => { send('session-close', { id }); sessions.delete(id); });
    conn.on('keyboard-interactive', (n, i, il, prompts, cb) => cb([password || '']));
    conn.connect({ host, port: port || 22, username, password, tryKeyboard: true, readyTimeout: 20000 });
    setTimeout(() => resolve({ ok: true }), 300);
  });
}

/* -------- Serial (serialport) -------- */
async function openSerial(id, { path: portPath, baudRate }) {
  let SerialPort;
  try { ({ SerialPort } = require('serialport')); }
  catch (e) { return { ok: false, error: 'Módulo serialport no instalado (ejecuta npm install)' }; }
  return await new Promise((resolve) => {
    const sp = new SerialPort({ path: portPath, baudRate: baudRate || 9600 }, (err) => {
      if (err) { resolve({ ok: false, error: err.message }); return; }
      send('session-status', { id, status: 'puerto abierto', ok: true });
      resolve({ ok: true });
    });
    sp.on('data', (d) => send('session-data', { id, data: d.toString('binary') }));
    sp.on('error', (e) => send('session-error', { id, error: e.message }));
    sp.on('close', () => { send('session-close', { id }); sessions.delete(id); });
    sessions.set(id, { type: 'serial', write: (d) => sp.write(Buffer.from(d, 'binary')), kill: () => sp.close(() => {}) });
  });
}

ipcMain.handle('serial-list', async () => {
  try {
    const { SerialPort } = require('serialport');
    const ports = await SerialPort.list();
    return { ok: true, ports: ports.map(p => ({ path: p.path, manufacturer: p.manufacturer || '', pnpId: p.pnpId || '' })) };
  } catch (e) { return { ok: false, error: e.message, ports: [] }; }
});

/* =========================================================
   SFTP (transferencia de archivos sobre una sesión SSH activa)
   Reutiliza la conexión ssh2 de la sesión identificada por 'id'.
   ========================================================= */
function sshSession(id) { const s = sessions.get(id); if (!s || s.type !== 'ssh' || !s.conn) return null; return s; }
function getSftp(id) {
  return new Promise((resolve, reject) => {
    const s = sshSession(id);
    if (!s) return reject(new Error('No hay sesión SSH activa para SFTP'));
    if (s.sftp) return resolve(s.sftp);
    s.conn.sftp((err, sftp) => { if (err) return reject(err); s.sftp = sftp; resolve(sftp); });
  });
}
ipcMain.handle('sftp-list', async (_e, { id, path: p }) => {
  try {
    const sftp = await getSftp(id);
    const dir = p || '.';
    const real = await new Promise((res) => sftp.realpath(dir, (e, rp) => res(e ? dir : rp)));
    const list = await new Promise((res, rej) => sftp.readdir(real, (e, l) => e ? rej(e) : res(l)));
    const entries = list.map((it) => {
      const m = it.attrs.mode;
      return { name: it.filename, size: it.attrs.size, mtime: it.attrs.mtime, dir: (m & 0o170000) === 0o040000, link: (m & 0o170000) === 0o120000 };
    });
    return { ok: true, path: real, entries };
  } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('sftp-download', async (_e, { id, remotePath, filename }) => {
  try {
    const sftp = await getSftp(id);
    const r = await dialog.showSaveDialog(mainWindow, { defaultPath: filename });
    if (r.canceled || !r.filePath) return { ok: false, canceled: true };
    await new Promise((res, rej) => sftp.fastGet(remotePath, r.filePath, (e) => e ? rej(e) : res()));
    return { ok: true, path: r.filePath };
  } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('sftp-upload', async (_e, { id, remoteDir }) => {
  try {
    const sftp = await getSftp(id);
    const r = await dialog.showOpenDialog(mainWindow, { properties: ['openFile', 'multiSelections'] });
    if (r.canceled || !r.filePaths.length) return { ok: false, canceled: true };
    const names = [];
    for (const fp of r.filePaths) {
      const base = path.basename(fp);
      const rp = (remoteDir.endsWith('/') ? remoteDir : remoteDir + '/') + base;
      await new Promise((res, rej) => sftp.fastPut(fp, rp, (e) => e ? rej(e) : res()));
      names.push(base);
    }
    return { ok: true, names };
  } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('sftp-mkdir', async (_e, { id, path: p }) => {
  try { const sftp = await getSftp(id); await new Promise((res, rej) => sftp.mkdir(p, (e) => e ? rej(e) : res())); return { ok: true }; }
  catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('sftp-delete', async (_e, { id, path: p, dir }) => {
  try { const sftp = await getSftp(id); await new Promise((res, rej) => { (dir ? sftp.rmdir : sftp.unlink).call(sftp, p, (e) => e ? rej(e) : res()); }); return { ok: true }; }
  catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('sftp-rename', async (_e, { id, from, to }) => {
  try { const sftp = await getSftp(id); await new Promise((res, rej) => sftp.rename(from, to, (e) => e ? rej(e) : res())); return { ok: true }; }
  catch (e) { return { ok: false, error: e.message }; }
});

/* =========================================================
   RED: escaneo IP, ping, WiFi
   ========================================================= */
ipcMain.handle('net-ping', async (_e, { host, count }) => {
  const c = count || 4;
  const cmd = process.platform === 'win32' ? `ping -n ${c} ${host}` : `ping -c ${c} ${host}`;
  return await run(cmd);
});

ipcMain.handle('net-arp', async () => {
  const cmd = process.platform === 'win32' ? 'arp -a' : 'arp -n';
  return await run(cmd);
});

/* Escaneo de segmento: ping sweep en paralelo + lectura de tabla ARP.
   cidr tipo 192.168.1.0/24 (soporta /24..'/30'). */
ipcMain.handle('net-scan', async (_e, { cidr }) => {
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)\/(\d+)$/.exec(cidr || '');
  if (!m) return { ok: false, error: 'CIDR inválido' };
  const pfx = +m[5];
  if (pfx < 22) return { ok: false, error: 'Rango muy grande (usa /22 o más específico)' };
  const base = (+m[1] << 24) + (+m[2] << 16) + (+m[3] << 8) + (+m[4]);
  const mask = pfx === 0 ? 0 : (0xffffffff << (32 - pfx)) >>> 0;
  const network = (base & mask) >>> 0;
  const bcast = (network | (~mask >>> 0)) >>> 0;
  const toIp = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
  const targets = [];
  for (let a = network + 1; a < bcast; a++) targets.push(toIp(a >>> 0));

  const isWin = process.platform === 'win32';
  const pingOne = (ip) => new Promise((res) => {
    const args = isWin ? ['-n', '1', '-w', '600', ip] : ['-c', '1', '-W', '1', ip];
    execFile('ping', args, { windowsHide: true }, (err, stdout) => {
      const alive = !err && /(ttl=|TTL=|bytes from|bytes=)/i.test(stdout || '');
      res(alive ? ip : null);
    });
  });

  // Concurrencia limitada
  const alive = [];
  let idx = 0; const CONC = 48; let done = 0; const total = targets.length;
  await new Promise((resolve) => {
    const next = () => {
      if (idx >= targets.length) { if (done >= total) resolve(); return; }
      const ip = targets[idx++];
      pingOne(ip).then((r) => {
        done++;
        if (r) { alive.push(r); send('scan-progress', { ip: r, done, total }); }
        else send('scan-progress', { done, total });
        next();
      });
    };
    for (let k = 0; k < Math.min(CONC, targets.length); k++) next();
  });

  // Resolver MAC con ARP
  const arp = await run(isWin ? 'arp -a' : 'arp -n');
  const macOf = {};
  (arp.out || '').split('\n').forEach((line) => {
    const im = /(\d+\.\d+\.\d+\.\d+)/.exec(line);
    const mm = /([0-9a-fA-F]{2}[:-]){5}[0-9a-fA-F]{2}/.exec(line);
    if (im && mm) macOf[im[1]] = mm[0].toUpperCase().replace(/-/g, ':');
  });
  const results = alive.sort((a, b) => ipToInt(a) - ipToInt(b)).map((ip) => ({ ip, mac: macOf[ip] || '—' }));
  return { ok: true, results, scanned: total };
});
function ipToInt(ip) { return ip.split('.').reduce((a, o) => (a << 8) + (+o), 0) >>> 0; }

/* WiFi real (Windows: netsh ; Linux: nmcli) */
ipcMain.handle('wifi-scan', async () => {
  if (process.platform === 'win32') {
    const r = await run('netsh wlan show networks mode=bssid');
    if (!r.ok) return { ok: false, error: r.err, nets: [] };
    return { ok: true, nets: parseNetshWifi(r.out) };
  } else {
    const r = await run('nmcli -t -f SSID,CHAN,SIGNAL,SECURITY dev wifi 2>/dev/null');
    const nets = (r.out || '').split('\n').filter(Boolean).map((l) => {
      const p = l.split(':'); return { ssid: p[0] || '(oculto)', ch: p[1] || '?', sig: p[2] ? -(100 - +p[2]) : -70, sec: p[3] || '?' };
    });
    return { ok: nets.length > 0, nets, error: nets.length ? null : 'nmcli no disponible' };
  }
});
function parseNetshWifi(out) {
  const nets = []; let cur = null;
  out.split('\n').forEach((raw) => {
    const line = raw.trim();
    let mm;
    if ((mm = /^SSID\s+\d+\s*:\s*(.*)$/.exec(line))) { cur = { ssid: mm[1] || '(oculto)', ch: '?', sig: -70, sec: '?' }; nets.push(cur); }
    else if (cur && (mm = /^(Authentication|Autenticación)\s*:\s*(.*)$/.exec(line))) cur.sec = mm[2];
    else if (cur && (mm = /^(Channel|Canal)\s*:\s*(\d+)/.exec(line))) cur.ch = mm[2];
    else if (cur && (mm = /^(Signal|Señal)\s*:\s*(\d+)%/.exec(line))) cur.sig = -(100 - Math.round(+mm[2] / 2)) - 10;
  });
  return nets;
}

/* =========================================================
   SISTEMA: ejecutar comandos (Ethernet, Firewall) con confirmación
   El renderer SIEMPRE confirma antes de invocar esto.
   ========================================================= */
ipcMain.handle('sys-exec', async (_e, { cmd, elevated }) => {
  if (process.platform === 'win32' && elevated) {
    // Elevar con PowerShell Start-Process -Verb RunAs (dispara UAC)
    const b64 = Buffer.from(cmd, 'utf16le').toString('base64');
    const ps = `Start-Process cmd -Verb RunAs -ArgumentList '/c',([System.Text.Encoding]::Unicode.GetString([System.Convert]::FromBase64String("${b64}")))`;
    return await run(`powershell -NoProfile -Command "${ps.replace(/"/g, '\\"')}"`);
  }
  return await run(cmd);
});

ipcMain.handle('sys-info', async () => {
  const ifaces = os.networkInterfaces();
  const nets = [];
  for (const [name, arr] of Object.entries(ifaces)) {
    (arr || []).forEach((a) => { if (!a.internal) nets.push({ name, address: a.address, family: a.family, mac: a.mac }); });
  }
  return { platform: process.platform, hostname: os.hostname(), release: os.release(), nets };
});

ipcMain.handle('file-save', async (_e, { name, content }) => {
  const r = await dialog.showSaveDialog(mainWindow, { defaultPath: name });
  if (r.canceled || !r.filePath) return { ok: false };
  require('fs').writeFileSync(r.filePath, content, 'utf8');
  return { ok: true, path: r.filePath };
});
