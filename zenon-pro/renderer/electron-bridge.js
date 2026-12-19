/* ============================================================
   Zenón Conection Pro — puente del renderer (solo Electron)
   Si window.zenon existe:
     · Gestor de SESIONES con pestañas múltiples y perfiles guardados
     · Terminales xterm.js reales (SSH / Telnet / Serie)
     · Panel SFTP (transferencia de archivos sobre SSH)
     · Escaneo IP, ping y WiFi reales; ejecución de comandos del SO
   Si no existe (navegador), no hace nada: la UI de demostración sigue igual.
   ============================================================ */
(function () {
  if (!window.zenon || !window.zenon.isElectron) return;
  const Z = window.zenon;
  const $ = (id) => document.getElementById(id);
  const mk = (t, c) => { const e = document.createElement(t); if (c) e.className = c; return e; };
  const toBin = (s) => { const b = new TextEncoder().encode(s); let r = ''; for (const x of b) r += String.fromCharCode(x); return r; };
  const toBytes = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
  const human = (n) => { if (n == null) return ''; const u = ['B', 'K', 'M', 'G', 'T']; let i = 0; while (n >= 1024 && i < 4) { n /= 1024; i++; } return (i ? n.toFixed(1) : n) + u[i]; };
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const notify = (m, t) => { try { toast(m, t); } catch (e) {} };
  let seq = 0; const nextId = () => 'S' + (++seq);
  const terms = new Map();   // sessionId -> Term
  const tabs = [];           // {id,title,type,host,el,term,closed,sftpCwd}
  let active = null;

  /* ---------- estilos propios ---------- */
  const st = mk('style');
  st.textContent = `
  #sessWrap{padding:0;overflow:hidden}
  .zcols{display:flex;min-height:560px}
  .zmgr{width:258px;flex:0 0 258px;border-right:1px solid var(--line);background:var(--bg-2);display:flex;flex-direction:column}
  .zmgr .hd{padding:12px 14px;border-bottom:1px solid var(--line);display:flex;align-items:center;gap:8px;font-weight:600;font-size:13px}
  .zmgr .list{flex:1;overflow:auto;padding:8px}
  .zsess{border:1px solid var(--line);border-radius:9px;padding:9px 10px;margin-bottom:7px;cursor:pointer;background:var(--panel);transition:.15s}
  .zsess:hover{border-color:var(--accent);transform:translateX(2px)}
  .zsess .nm{font-weight:600;font-size:12.5px;display:flex;align-items:center;gap:7px}
  .zsess .meta{font-size:10.5px;color:var(--txt-dim);font-family:var(--mono);margin-top:3px}
  .zsess .acts{display:flex;gap:5px;margin-top:7px}
  .zmain{flex:1;min-width:0;display:flex;flex-direction:column}
  .zquick{padding:10px 12px;border-bottom:1px solid var(--line);display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end;background:var(--panel)}
  .zquick label{font-size:10.5px;color:var(--txt-dim);display:flex;flex-direction:column;gap:3px}
  .zquick label span{color:var(--chrome);font-weight:600}
  .zquick input,.zquick select{background:var(--bg-2);border:1px solid var(--line);color:var(--txt);padding:7px 9px;border-radius:7px;font-size:12.5px;font-family:var(--mono)}
  .ztabs{display:flex;gap:2px;background:var(--bg);padding:6px 6px 0;overflow-x:auto;border-bottom:1px solid var(--line)}
  .ztab{display:flex;align-items:center;gap:8px;padding:8px 12px;border-radius:8px 8px 0 0;background:var(--panel-2);border:1px solid var(--line);border-bottom:none;color:var(--txt-dim);font-size:12px;cursor:pointer;white-space:nowrap}
  .ztab.active{background:#0c0e11;color:#fff;border-color:var(--accent)}
  .ztab.closed{opacity:.5;text-decoration:line-through}
  .ztab .x{opacity:.6}.ztab .x:hover{opacity:1;color:var(--bad)}
  .ztabs .np{margin-left:auto;align-self:center;color:var(--txt-dim);font-size:11px;padding:0 8px}
  .zarea{flex:1;position:relative;background:#0c0e11;height:430px}
  .zpane{position:absolute;inset:0;padding:6px}
  .zph{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:var(--txt-dim);font-size:13px;text-align:center;padding:20px}
  .zcmd{display:flex;gap:7px;padding:9px 10px;border-top:1px solid var(--line);background:var(--panel);flex-wrap:wrap}
  .zcmd input{flex:1;min-width:160px;background:var(--bg-2);border:1px solid var(--line);color:var(--txt);padding:8px 10px;border-radius:7px;font-family:var(--mono);font-size:12.5px}
  .zsftp{border-top:2px solid var(--accent);background:var(--bg-2);display:none}
  .zsftp .bar{display:flex;gap:7px;align-items:center;padding:9px 12px;border-bottom:1px solid var(--line);flex-wrap:wrap}
  .zsftp .bar input{flex:1;min-width:160px;background:var(--panel);border:1px solid var(--line);color:var(--txt);padding:7px 9px;border-radius:7px;font-family:var(--mono);font-size:12px}
  .zsftp .files{max-height:240px;overflow:auto}
  .zsftp table{width:100%;border-collapse:collapse;font-size:12px}
  .zsftp td,.zsftp th{padding:7px 10px;border-bottom:1px solid var(--line);text-align:left}
  .zsftp .fn{cursor:pointer;color:var(--accent-2)} .zsftp .fn.dir{color:var(--info);font-weight:600}
  @media(max-width:820px){.zcols{flex-direction:column}.zmgr{width:auto;flex:none;border-right:none;border-bottom:1px solid var(--line);max-height:220px}}
  `;
  document.head.appendChild(st);

  /* ---------- modal propio (Electron no soporta prompt/confirm fiables) ---------- */
  function uiModal({ title, message, input = false, def = '', danger = false, okLabel = 'Aceptar' }) {
    return new Promise((resolve) => {
      const ov = mk('div'); ov.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:2000;display:flex;align-items:center;justify-content:center';
      const box = mk('div'); box.style.cssText = 'background:var(--panel-2);border:1px solid var(--line);border-radius:12px;padding:18px;width:min(440px,92vw);box-shadow:0 20px 60px rgba(0,0,0,.5)';
      box.innerHTML = `<h3 style="margin:0 0 8px;font-size:15px">${esc(title)}</h3>${message ? `<p class="desc" style="margin:0 0 12px;white-space:pre-wrap">${esc(message)}</p>` : ''}${input ? `<input id="__mi" type="text" style="width:100%;background:var(--bg-2);border:1px solid var(--line);color:var(--txt);padding:9px;border-radius:8px;font-family:var(--mono)">` : ''}<div style="display:flex;gap:8px;justify-content:flex-end;margin-top:14px"><button class="btn ghost sm" id="__mc">Cancelar</button><button class="btn ${danger ? '' : 'primary'} sm" id="__mo" ${danger ? 'style="background:var(--bad);color:#fff"' : ''}>${esc(okLabel)}</button></div>`;
      ov.appendChild(box); document.body.appendChild(ov);
      const mi = box.querySelector('#__mi'); if (mi) { mi.value = def; setTimeout(() => mi.focus(), 30); mi.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok(); }); }
      const done = (v) => { ov.remove(); resolve(v); };
      const ok = () => done(input ? mi.value : true);
      box.querySelector('#__mo').onclick = ok; box.querySelector('#__mc').onclick = () => done(null);
      ov.addEventListener('mousedown', (e) => { if (e.target === ov) done(null); });
    });
  }

  /* ---------- terminal (xterm si está disponible) ---------- */
  function makeTerm(container) {
    if (typeof window.Terminal === 'function') {
      const t = new window.Terminal({ fontFamily: 'Consolas,"Roboto Mono",monospace', fontSize: 13, cursorBlink: true, scrollback: 5000, theme: { background: '#0c0e11', foreground: '#c8e6d4', cursor: '#ff8a1e' } });
      let fit = null;
      try { if (window.FitAddon && window.FitAddon.FitAddon) { fit = new window.FitAddon.FitAddon(); t.loadAddon(fit); } } catch (e) {}
      t.open(container);
      try { fit && fit.fit(); } catch (e) {}
      return { write: (b) => t.write(b), onInput: (cb) => t.onData(cb), refit: () => { try { fit && fit.fit(); } catch (e) {} }, cols: () => t.cols, rows: () => t.rows };
    }
    const pre = mk('div'); pre.style.cssText = 'font-family:var(--mono);font-size:12.5px;white-space:pre-wrap;height:100%;overflow:auto;color:#b6f0c8;padding:8px'; container.appendChild(pre);
    let cb = null; container.tabIndex = 0;
    container.addEventListener('keydown', (e) => { if (!cb) return; if (e.key === 'Enter') cb('\r'); else if (e.key.length === 1) cb(e.key); else if (e.key === 'Backspace') cb('\x7f'); });
    return { write: (b) => { const s = typeof b === 'string' ? b : new TextDecoder().decode(b); pre.textContent += s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, ''); pre.scrollTop = 9e9; }, onInput: (fn) => { cb = fn; }, refit: () => {}, cols: () => 80, rows: () => 24 };
  }

  /* ---------- eventos de sesión ---------- */
  Z.onData(({ id, data }) => { const t = terms.get(id); if (t) t.write(toBytes(data)); });
  Z.onStatus(({ id, status }) => { const t = terms.get(id); if (t) t.write('\r\n\x1b[32m[\u2713] ' + status + '\x1b[0m\r\n'); });
  Z.onError(({ id, error }) => { const t = terms.get(id); if (t) t.write('\r\n\x1b[31m[!] ' + error + '\x1b[0m\r\n'); });
  Z.onClose(({ id }) => { const t = terms.get(id); if (t) t.write('\r\n\x1b[90m[conexi\u00f3n cerrada]\x1b[0m\r\n'); const tab = tabs.find((x) => x.id === id); if (tab) { tab.closed = true; renderTabs(); } });

  /* ================= CONSTRUIR UI DE SESIONES ================= */
  function buildSessionUI() {
    const page = $('page-terminal'); if (!page) return;
    // ocultar demo
    page.querySelector('.note.warn') && (page.querySelector('.note.warn').style.display = 'none');
    page.querySelector('.grid.g2') && (page.querySelector('.grid.g2').style.display = 'none');
    [...page.querySelectorAll('.card h3')].forEach((h) => { if (/mini.?proxy/i.test(h.textContent)) h.closest('.card').style.display = 'none'; });
    const realNote = page.querySelector('.note.real');
    if (realNote) realNote.innerHTML = '<b>Modo nativo:</b> SSH, Telnet y Serie reales con terminal completa. Gestiona perfiles a la izquierda, abre varias pesta\u00f1as y transfiere archivos por SFTP.';

    const wrap = mk('div', 'card'); wrap.id = 'sessWrap';
    wrap.innerHTML = `
      <div class="zcols">
        <div class="zmgr">
          <div class="hd">\ud83d\udcd1 Sesiones guardadas <button class="btn sm primary" id="zNew" style="margin-left:auto;padding:4px 9px">+ Nueva</button></div>
          <div class="list" id="zList"></div>
        </div>
        <div class="zmain">
          <div class="zquick">
            <label><span>Tipo</span><select id="qcType"><option value="ssh">SSH</option><option value="telnet">Telnet</option><option value="serial">Serie</option></select></label>
            <label class="qc-net"><span>Host / IP</span><input id="qcHost" placeholder="192.168.1.1" style="width:150px"></label>
            <label class="qc-net"><span>Puerto</span><input id="qcPort" value="22" style="width:70px"></label>
            <label class="qc-ssh"><span>Usuario</span><input id="qcUser" placeholder="admin" style="width:110px"></label>
            <label class="qc-ssh"><span>Contrase\u00f1a</span><input id="qcPass" type="password" placeholder="\u2022\u2022\u2022" style="width:110px"></label>
            <label class="qc-serial"><span>Puerto COM</span><select id="qcCom" style="width:150px"></select></label>
            <label class="qc-serial"><span>Baudios</span><select id="qcBaud"><option>9600</option><option>19200</option><option>38400</option><option>57600</option><option>115200</option></select></label>
            <button class="btn primary sm" id="qcGo">\ud83d\udd17 Conectar</button>
            <button class="btn sm" id="qcSave">\ud83d\udcbe Guardar perfil</button>
            <label class="qc-ssh" style="flex-direction:row;align-items:center;gap:5px"><input type="checkbox" id="qcRemember" style="width:auto"> <span style="font-weight:400">recordar clave</span></label>
          </div>
          <div class="ztabs" id="zTabs"><span class="np">sin sesiones abiertas</span></div>
          <div class="zarea" id="zArea"><div class="zph" id="zPh">Elige o crea una sesi\u00f3n y pulsa Conectar.<br>Puedes abrir varias a la vez en pesta\u00f1as.</div></div>
          <div class="zcmd">
            <input id="zCmd" placeholder="escribe un comando y Enter (se env\u00eda a la pesta\u00f1a activa)">
            <button class="btn sm" id="zCmdGo">Enviar</button>
            <button class="btn sm ghost" onclick="__z.macro('\\r')">Enter</button>
            <button class="btn sm ghost" onclick="__z.macro('\\x03')">Ctrl+C</button>
            <button class="btn sm ghost" onclick="__z.macro('enable\\r')">enable</button>
            <button class="btn sm ghost" onclick="__z.macro('terminal length 0\\r')">term len 0</button>
            <button class="btn sm ghost" id="zSftpBtn" disabled>\ud83d\udcc1 SFTP</button>
          </div>
          <div class="zsftp" id="zSftp">
            <div class="bar">
              <button class="btn sm ghost" id="sfUp">\u2b06 ..</button>
              <input id="sfPath" value="." spellcheck="false">
              <button class="btn sm" id="sfGo">Ir</button>
              <button class="btn sm" id="sfRefresh">\u21bb</button>
              <button class="btn sm" id="sfUpload">\u2b06\ufe0f Subir</button>
              <button class="btn sm" id="sfMkdir">\ud83d\udcc1+ Carpeta</button>
              <button class="btn sm ghost" id="sfClose" style="margin-left:auto">\u2715 Cerrar</button>
            </div>
            <div class="files" id="sfFiles"></div>
          </div>
        </div>
      </div>`;
    realNote ? realNote.after(wrap) : page.appendChild(wrap);

    // eventos
    $('qcType').onchange = syncQuickFields;
    $('qcGo').onclick = quickConnect;
    $('qcSave').onclick = saveCurrentProfile;
    $('zNew').onclick = () => { $('qcType').value = 'ssh'; syncQuickFields(); $('qcHost').focus(); };
    $('zCmdGo').onclick = sendCmd;
    $('zCmd').addEventListener('keydown', (e) => { if (e.key === 'Enter') sendCmd(); });
    $('zSftpBtn').onclick = () => openSftp();
    $('sfClose').onclick = () => { $('zSftp').style.display = 'none'; };
    $('sfRefresh').onclick = () => sftpRefresh();
    $('sfGo').onclick = () => sftpRefresh($('sfPath').value);
    $('sfPath').addEventListener('keydown', (e) => { if (e.key === 'Enter') sftpRefresh($('sfPath').value); });
    $('sfUp').onclick = () => { const t = tabs.find((x) => x.id === active); if (t) sftpRefresh(parentPath(t.sftpCwd || '.')); };
    $('sfUpload').onclick = sftpUpload;
    $('sfMkdir').onclick = sftpMkdir;
    syncQuickFields(); renderSessions(); renderTabs();
  }

  function syncQuickFields() {
    const t = $('qcType').value;
    document.querySelectorAll('.qc-net').forEach((e) => e.style.display = (t === 'serial') ? 'none' : '');
    document.querySelectorAll('.qc-ssh').forEach((e) => e.style.display = (t === 'ssh') ? '' : 'none');
    document.querySelectorAll('.qc-serial').forEach((e) => e.style.display = (t === 'serial') ? '' : 'none');
    if (t === 'ssh') $('qcPort').value = 22; else if (t === 'telnet') $('qcPort').value = 23;
    if (t === 'serial') refreshCom();
  }
  async function refreshCom() {
    const sel = $('qcCom'); if (!sel) return;
    const r = await Z.listSerial();
    sel.innerHTML = (r.ok && r.ports.length) ? r.ports.map((p) => `<option value="${esc(p.path)}">${esc(p.path)}${p.manufacturer ? ' — ' + esc(p.manufacturer) : ''}</option>`).join('') : '<option value="">(sin puertos COM)</option>';
  }

  /* ================= PESTAÑAS / SESIONES ================= */
  async function quickConnect() {
    const type = $('qcType').value;
    const cfg = { type };
    if (type === 'serial') { cfg.path = $('qcCom').value; cfg.baud = +$('qcBaud').value; if (!cfg.path) { notify('Selecciona un puerto COM', 'warn'); return; } cfg.title = cfg.path; }
    else { cfg.host = $('qcHost').value.trim(); cfg.port = +$('qcPort').value; if (!cfg.host) { notify('Indica el host', 'warn'); return; } cfg.title = (type === 'ssh' ? 'SSH ' : 'TN ') + cfg.host; if (type === 'ssh') { cfg.user = $('qcUser').value.trim(); cfg.pass = $('qcPass').value; } }
    openTab(cfg);
  }

  async function openTab(cfg) {
    const id = nextId();
    const pane = mk('div', 'zpane'); pane.dataset.id = id; $('zArea').appendChild(pane);
    const term = makeTerm(pane); terms.set(id, term);
    term.onInput((d) => Z.writeSession(id, toBin(d)));
    const tab = { id, title: cfg.title || cfg.type, type: cfg.type, host: cfg.host, el: pane, term, closed: false, sftpCwd: '.' };
    tabs.push(tab); active = id; renderTabs(); activate(id);
    const opts = { id, type: cfg.type };
    if (cfg.type === 'serial') { opts.path = cfg.path; opts.baudRate = cfg.baud; }
    else { opts.host = cfg.host; opts.port = cfg.port; if (cfg.type === 'ssh') { opts.username = cfg.user; opts.password = cfg.pass || ''; } }
    term.write('\x1b[90m// conectando a ' + (cfg.title || '') + ' ...\x1b[0m\r\n');
    const r = await Z.openSession(opts);
    if (!r.ok) { term.write('\r\n\x1b[31m[!] ' + (r.error || 'fallo') + '\x1b[0m\r\n'); tab.closed = true; renderTabs(); notify('Error: ' + (r.error || ''), 'bad'); }
    else { $('globalDot').classList.add('ok'); $('globalStatus').textContent = cfg.type.toUpperCase() + ' activo'; }
    setTimeout(() => term.refit(), 80);
  }

  function activate(id) {
    active = id;
    tabs.forEach((t) => t.el.style.display = (t.id === id) ? '' : 'none');
    $('zPh') && ($('zPh').style.display = tabs.length ? 'none' : '');
    renderTabs();
    const t = tabs.find((x) => x.id === id);
    $('zSftpBtn').disabled = !(t && t.type === 'ssh' && !t.closed);
    if (t) { setTimeout(() => t.term.refit(), 40); }
    // ocultar SFTP si cambia a una no-SSH
    if (!(t && t.type === 'ssh')) $('zSftp').style.display = 'none';
  }

  function closeTab(id) {
    const i = tabs.findIndex((x) => x.id === id); if (i < 0) return;
    Z.closeSession(id); terms.delete(id);
    tabs[i].el.remove(); tabs.splice(i, 1);
    if (active === id) { const n = tabs[i] || tabs[i - 1]; active = n ? n.id : null; if (n) activate(n.id); else { renderTabs(); $('zPh') && ($('zPh').style.display = ''); $('zSftp').style.display = 'none'; } }
    else renderTabs();
  }

  function renderTabs() {
    const bar = $('zTabs'); if (!bar) return;
    if (!tabs.length) { bar.innerHTML = '<span class="np">sin sesiones abiertas</span>'; return; }
    bar.innerHTML = tabs.map((t) => `<div class="ztab ${t.id === active ? 'active' : ''} ${t.closed ? 'closed' : ''}" data-id="${t.id}"><span class="t">${esc(t.title)}</span> <span class="x" data-x="${t.id}">\u2715</span></div>`).join('');
    bar.querySelectorAll('.ztab').forEach((e) => { e.onclick = (ev) => { if (ev.target.dataset.x) { closeTab(ev.target.dataset.x); } else activate(e.dataset.id); }; });
  }

  function sendCmd() { const v = $('zCmd').value; if (!active) { notify('No hay sesi\u00f3n activa', 'warn'); return; } Z.writeSession(active, toBin(v + '\r')); $('zCmd').value = ''; }

  /* ================= PERFILES (localStorage) ================= */
  const SKEY = 'zcp_profiles';
  function loadProfiles() { try { return JSON.parse(localStorage.getItem(SKEY) || '[]'); } catch (e) { return []; } }
  function saveProfiles(p) { try { localStorage.setItem(SKEY, JSON.stringify(p)); } catch (e) {} }
  async function saveCurrentProfile() {
    const type = $('qcType').value;
    const name = await uiModal({ title: 'Guardar perfil de sesi\u00f3n', message: 'Nombre para identificar esta sesi\u00f3n', input: true, def: (type === 'serial' ? $('qcCom').value : $('qcHost').value) || 'Sesi\u00f3n' });
    if (!name) return;
    const p = loadProfiles();
    const cfg = { pid: 'P' + Date.now(), name, type };
    if (type === 'serial') { cfg.path = $('qcCom').value; cfg.baud = +$('qcBaud').value; }
    else { cfg.host = $('qcHost').value.trim(); cfg.port = +$('qcPort').value; if (type === 'ssh') { cfg.user = $('qcUser').value.trim(); if ($('qcRemember').checked) cfg.pass = $('qcPass').value; } }
    p.push(cfg); saveProfiles(p); renderSessions();
    notify('Perfil guardado' + ($('qcRemember') && $('qcRemember').checked ? ' (clave almacenada localmente)' : ''), 'ok');
  }
  function renderSessions() {
    const list = $('zList'); if (!list) return;
    const p = loadProfiles();
    if (!p.length) { list.innerHTML = '<p class="desc" style="padding:8px">A\u00fan no hay perfiles. Configura arriba y pulsa \u201cGuardar perfil\u201d.</p>'; return; }
    const ic = { ssh: '\ud83d\udd10', telnet: '\ud83c\udf10', serial: '\ud83d\udd0c' };
    list.innerHTML = p.map((s) => `<div class="zsess" data-pid="${s.pid}">
      <div class="nm">${ic[s.type] || '\u2022'} ${esc(s.name)}</div>
      <div class="meta">${s.type === 'serial' ? esc(s.path || '') + ' @' + (s.baud || '') : esc((s.type === 'ssh' ? (s.user ? s.user + '@' : '') : '') + (s.host || '') + ':' + (s.port || ''))}</div>
      <div class="acts"><button class="btn sm primary" data-go="${s.pid}" style="padding:3px 10px">Conectar</button><button class="btn sm ghost" data-ed="${s.pid}" style="padding:3px 8px">\u270e</button><button class="btn sm ghost" data-del="${s.pid}" style="padding:3px 8px">\ud83d\uddd1</button></div>
    </div>`).join('');
    list.querySelectorAll('[data-go]').forEach((b) => b.onclick = () => connectProfile(b.dataset.go));
    list.querySelectorAll('[data-ed]').forEach((b) => b.onclick = () => editProfile(b.dataset.ed));
    list.querySelectorAll('[data-del]').forEach((b) => b.onclick = async () => { if (await uiModal({ title: 'Eliminar perfil', message: '\u00bfSeguro?', danger: true, okLabel: 'Eliminar' })) { saveProfiles(loadProfiles().filter((x) => x.pid !== b.dataset.del)); renderSessions(); } });
  }
  function connectProfile(pid) {
    const s = loadProfiles().find((x) => x.pid === pid); if (!s) return;
    if (s.type === 'ssh' && !s.pass) { editProfile(pid); notify('Introduce la contrase\u00f1a y pulsa Conectar', 'warn'); return; }
    if (s.type === 'serial') openTab({ type: 'serial', path: s.path, baud: s.baud, title: s.name });
    else openTab({ type: s.type, host: s.host, port: s.port, user: s.user, pass: s.pass, title: s.name });
  }
  function editProfile(pid) {
    const s = loadProfiles().find((x) => x.pid === pid); if (!s) return;
    $('qcType').value = s.type; syncQuickFields();
    if (s.type === 'serial') { setTimeout(() => { if ([...$('qcCom').options].some((o) => o.value === s.path)) $('qcCom').value = s.path; }, 300); $('qcBaud').value = s.baud || 9600; }
    else { $('qcHost').value = s.host || ''; $('qcPort').value = s.port || ''; if (s.type === 'ssh') { $('qcUser').value = s.user || ''; $('qcPass').value = s.pass || ''; } }
    $('qcHost').focus && $('qcHost').focus();
  }

  /* ================= SFTP ================= */
  function parentPath(p) { if (!p || p === '/' || p === '.') return p === '.' ? '.' : '/'; const q = p.replace(/\/+$/, ''); const i = q.lastIndexOf('/'); return i <= 0 ? '/' : q.slice(0, i); }
  function joinPath(base, name) { if (base === '/') return '/' + name; return base.replace(/\/+$/, '') + '/' + name; }
  function openSftp() {
    const t = tabs.find((x) => x.id === active); if (!t || t.type !== 'ssh') { notify('SFTP solo en sesiones SSH', 'warn'); return; }
    $('zSftp').style.display = 'block'; sftpRefresh(t.sftpCwd || '.');
  }
  async function sftpRefresh(path) {
    const t = tabs.find((x) => x.id === active); if (!t) return;
    const target = path || t.sftpCwd || '.';
    $('sfFiles').innerHTML = '<p class="desc" style="padding:12px">Cargando ' + esc(target) + ' ...</p>';
    const r = await Z.sftpList(active, target);
    if (!r.ok) { $('sfFiles').innerHTML = '<p class="desc" style="padding:12px;color:var(--bad)">' + esc(r.error) + '</p>'; return; }
    t.sftpCwd = r.path; $('sfPath').value = r.path;
    const ents = r.entries.filter((e) => e.name !== '.').sort((a, b) => (b.dir - a.dir) || a.name.localeCompare(b.name));
    $('sfFiles').innerHTML = `<table><thead><tr><th>Nombre</th><th style="width:90px">Tama\u00f1o</th><th style="width:120px">Acciones</th></tr></thead><tbody>${ents.map((e) => `<tr><td><span class="fn ${e.dir ? 'dir' : ''}" data-dir="${e.dir ? 1 : 0}" data-name="${esc(e.name)}">${e.dir ? '\ud83d\udcc1' : '\ud83d\udcc4'} ${esc(e.name)}</span></td><td style="color:var(--txt-dim);font-family:var(--mono)">${e.dir ? '' : human(e.size)}</td><td>${e.dir ? '' : `<button class="btn sm" data-dl="${esc(e.name)}" style="padding:3px 8px">\u2b07</button> `}<button class="btn sm ghost" data-rm="${esc(e.name)}" data-rmd="${e.dir ? 1 : 0}" style="padding:3px 8px">\ud83d\uddd1</button></td></tr>`).join('')}</tbody></table>`;
    $('sfFiles').querySelectorAll('.fn').forEach((s) => s.onclick = () => { if (s.dataset.dir === '1') sftpRefresh(joinPath(t.sftpCwd, s.dataset.name)); });
    $('sfFiles').querySelectorAll('[data-dl]').forEach((b) => b.onclick = async () => { const r2 = await Z.sftpDownload(active, joinPath(t.sftpCwd, b.dataset.dl), b.dataset.dl); if (r2.ok) notify('Descargado: ' + r2.path, 'ok'); else if (!r2.canceled) notify('Error: ' + r2.error, 'bad'); });
    $('sfFiles').querySelectorAll('[data-rm]').forEach((b) => b.onclick = async () => { if (await uiModal({ title: 'Eliminar', message: '\u00bfEliminar "' + b.dataset.rm + '"?', danger: true, okLabel: 'Eliminar' })) { const r2 = await Z.sftpDelete(active, joinPath(t.sftpCwd, b.dataset.rm), b.dataset.rmd === '1'); if (r2.ok) sftpRefresh(t.sftpCwd); else notify('Error: ' + r2.error, 'bad'); } });
  }
  async function sftpUpload() { const t = tabs.find((x) => x.id === active); if (!t) return; const r = await Z.sftpUpload(active, t.sftpCwd); if (r.ok) { notify('Subido: ' + r.names.join(', '), 'ok'); sftpRefresh(t.sftpCwd); } else if (!r.canceled) notify('Error: ' + r.error, 'bad'); }
  async function sftpMkdir() { const t = tabs.find((x) => x.id === active); if (!t) return; const name = await uiModal({ title: 'Nueva carpeta', input: true, def: 'nueva_carpeta' }); if (!name) return; const r = await Z.sftpMkdir(active, joinPath(t.sftpCwd, name)); if (r.ok) sftpRefresh(t.sftpCwd); else notify('Error: ' + r.error, 'bad'); }

  // API expuesta para los botones inline de macros
  window.__z = { macro: (seqStr) => { if (active) Z.writeSession(active, toBin(seqStr)); else notify('No hay sesi\u00f3n activa', 'warn'); } };

  /* ================= connectIp / builder ================= */
  function overrideHelpers() {
    window.connectIp = (ip) => { document.querySelector('[data-page=terminal]').click(); setTimeout(() => { $('qcType').value = 'telnet'; syncQuickFields(); $('qcHost').value = ip; $('qcPort').value = 23; openTab({ type: 'telnet', host: ip, port: 23, title: 'TN ' + ip }); }, 120); };
    if (typeof builder !== 'undefined' && builder) {
      builder.toSerial = async () => {
        const t = tabs.find((x) => x.type === 'serial' && !x.closed);
        if (!t) { notify('Abre una sesi\u00f3n Serie primero', 'warn'); document.querySelector('[data-page=terminal]').click(); return; }
        const lines = $('builderOut').textContent.split('\n').filter((l) => l && !l.startsWith('!') && !l.startsWith('#'));
        notify('Enviando ' + lines.length + ' l\u00edneas a ' + t.title + '...', 'info');
        for (const ln of lines) { Z.writeSession(t.id, toBin(ln + '\r')); await new Promise((r) => setTimeout(r, 160)); }
        notify('Configuraci\u00f3n enviada', 'ok');
      };
      builder.download = async () => { const name = (builder.val('bHost') || 'router') + '.cfg'; const r = await Z.saveFile(name, $('builderOut').textContent); if (r.ok) notify('Guardado: ' + r.path, 'ok'); };
    }
  }

  /* ================= ESCÁNER / PING / WIFI / EXEC / DIAG ================= */
  function wireScan() {
    const btn = $('scanBtn'); if (!btn) return;
    btn.onclick = async () => {
      const cidr = $('scanCidr').value.trim();
      $('scanInfo').textContent = 'Escaneando ' + cidr + '...'; $('scanInfo').className = 'chip warn';
      $('scanTable').innerHTML = '<tr><td colspan="6" style="text-align:center;padding:20px">\u23f3 Barrido ICMP...</td></tr>';
      const off = Z.onScanProgress(({ done, total }) => { if (done && total) { $('scanInfo').textContent = 'Progreso ' + done + '/' + total; } });
      const r = await Z.scan(cidr); off();
      if (!r.ok) { $('scanInfo').textContent = r.error; $('scanInfo').className = 'chip bad'; $('scanTable').innerHTML = '<tr><td colspan="6" style="text-align:center;color:var(--bad);padding:20px">' + esc(r.error) + '</td></tr>'; return; }
      if (!r.results.length) { $('scanInfo').textContent = 'Sin equipos activos'; $('scanInfo').className = 'chip'; $('scanTable').innerHTML = '<tr><td colspan="6" style="text-align:center;padding:20px;color:var(--txt-dim)">Sin respuesta.</td></tr>'; return; }
      $('scanTable').innerHTML = r.results.map((d) => `<tr><td class="ip-link" onclick="connectIp('${d.ip}')">${d.ip}</td><td>\u2014</td><td style="font-family:var(--mono);font-size:11px">${d.mac}</td><td><span class="chip ok">\u25cf Activo</span></td><td style="color:var(--txt-dim)">\u2014</td><td><button class="btn sm" onclick="connectIp('${d.ip}')">\ud83d\udda5\ufe0f</button> <button class="btn sm ghost" onclick="window.open('http://${d.ip}','_blank')">\ud83c\udf10</button></td></tr>`).join('');
      $('scanInfo').textContent = r.results.length + ' activos (' + r.scanned + ' IP sondeadas)'; $('scanInfo').className = 'chip ok';
      $('kDev') && ($('kDev').textContent = r.results.length);
    };
    [...document.querySelectorAll('#page-scan .card h3')].forEach((h) => { if (/Agente local/i.test(h.textContent)) h.closest('.card').style.display = 'none'; });
    const warn = document.querySelector('#page-scan .note.warn'); if (warn) { warn.className = 'note real'; warn.innerHTML = '<b>Modo nativo:</b> barrido ICMP real del segmento + resoluci\u00f3n de MAC por ARP.'; }
  }
  function wirePing() { if (typeof tools === 'undefined' || !tools) return; tools.ping = async () => { const h = $('pingHost').value.trim() || '8.8.8.8'; $('pingOut').textContent = 'Ping a ' + h + ' ...\n'; const r = await Z.ping(h, 4); $('pingOut').textContent = r.out || r.err || '(sin salida)'; $('pingOut').scrollTop = 9e9; }; }
  function wireWifi() {
    if (typeof wifi === 'undefined' || !wifi) return;
    const warn = document.querySelector('#page-wifi .note.warn'); if (warn) { warn.className = 'note real'; warn.innerHTML = '<b>Modo nativo:</b> escaneo WiFi real v\u00eda <code>' + (Z.platform === 'win32' ? 'netsh wlan' : 'nmcli') + '</code>.'; }
    wifi.rescan = async () => { const r = await Z.wifiScan(); if (!r.ok) { notify('WiFi: ' + (r.error || 'sin datos'), 'warn'); wifi.nets = []; wifi.render(); return; } wifi.nets = r.nets.map((n) => ({ ssid: n.ssid, ch: isNaN(+n.ch) ? 0 : +n.ch, sig: +n.sig || -70, sec: n.sec || '?' })); wifi.render(); notify(r.nets.length + ' redes detectadas', 'ok'); };
  }
  function wireExec() {
    const ethOut = $('ethOut');
    if (ethOut && !$('ethRun')) {
      const b = mk('button'); b.id = 'ethRun'; b.className = 'btn primary sm'; b.style.marginLeft = '8px'; b.textContent = '\u26a1 Ejecutar (admin)';
      const cp = ethOut.parentNode.querySelector('button'); cp && cp.after(b);
      b.onclick = async () => { const lines = ethOut.textContent.split('\n').filter((l) => l && !l.trim().startsWith('#') && !l.trim().startsWith('!')); if (!(await uiModal({ title: 'Ejecutar con permisos de administrador (UAC)', message: lines.join('\n'), okLabel: 'Ejecutar' }))) return; const r = await Z.sysExec(lines.join(' & '), $('ethOs').value === 'win'); notify(r.ok ? 'Lanzado (confirma el UAC)' : 'Error', r.ok ? 'ok' : 'bad'); };
    }
    const fwPre = [...document.querySelectorAll('#page-permisos pre.out')].find((p) => /advfirewall/.test(p.textContent));
    if (fwPre && !$('fwRun')) {
      const b = mk('button'); b.id = 'fwRun'; b.className = 'btn primary sm'; b.style.marginLeft = '8px'; b.textContent = '\u26a1 Aplicar reglas (admin)';
      const cp = fwPre.parentNode.querySelector('button'); cp && cp.after(b);
      b.onclick = async () => { if (!(await uiModal({ title: 'Aplicar reglas de Firewall', message: 'Se ejecutar\u00e1 con permisos de administrador.', okLabel: 'Aplicar' }))) return; const r = await Z.sysExec(fwPre.textContent.split('\n').filter(Boolean).join(' & '), true); notify(r.ok ? 'Lanzado (confirma el UAC)' : 'Error', r.ok ? 'ok' : 'bad'); };
    }
  }
  function wireDiag() {
    if (typeof permisos === 'undefined' || !permisos) return;
    permisos.diag = async () => {
      const info = await Z.sysInfo();
      const rows = [['Modo', 'App nativa (Electron)', 'ok'], ['Plataforma', info.platform, 'info'], ['Host', info.hostname, 'info'], ['SSH', 'ssh2 nativo', 'ok'], ['Telnet', 'socket nativo', 'ok'], ['Serie', 'serialport', 'ok'], ['SFTP', 'disponible en sesiones SSH', 'ok'], ['Escaneo/Ping', 'ICMP real', 'ok'], ['Adaptadores', info.nets.map((n) => n.name + ' ' + n.address).join(' \u00b7 ') || '\u2014', 'info']];
      $('diag').innerHTML = rows.map(([k, v, c]) => `<div style="display:flex;justify-content:space-between;gap:10px;align-items:center;padding:9px 0;border-bottom:1px solid var(--line)"><span>${k}</span><span class="chip ${c}" style="white-space:normal;text-align:right">${esc(v)}</span></div>`).join('');
    };
  }

  /* ================= INIT ================= */
  function init() {
    buildSessionUI();
    overrideHelpers();
    wireScan(); wirePing(); wireWifi(); wireExec(); wireDiag();
    window.addEventListener('resize', () => tabs.forEach((t) => t.term.refit()));
    document.querySelectorAll('#nav button').forEach((b) => b.addEventListener('click', () => setTimeout(() => { const t = tabs.find((x) => x.id === active); t && t.term.refit(); }, 120)));
    if (typeof permisos !== 'undefined' && permisos) permisos.diag();
    if (typeof wifi !== 'undefined' && wifi) wifi.rescan();
    notify('Modo nativo: sesiones, SFTP, escaneo y WiFi reales \ud83c\udfcd\ufe0f', 'ok');
  }
  if (document.readyState === 'complete' || document.readyState === 'interactive') setTimeout(init, 350);
  else window.addEventListener('DOMContentLoaded', () => setTimeout(init, 350));
})();
