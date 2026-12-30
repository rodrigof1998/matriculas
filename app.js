import { normalize, isValidPT, isPartial, pretty, findMatch, Tracker, ReadLog } from './match.js';

const label = plate => (isPartial(plate) ? `Contém ${plate}` : pretty(plate));

const $ = id => document.getElementById(id);
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));

let plates = load('plates', []);       // [{ plate, note }]
let history = load('history', []);     // [{ plate, kind, at }]
const cfg = { mode: 'far', res: '1080', camera: '', zoom: null, cooldown: '30', immediate: true, speak: true, ...load('cfg', {}) };

// ---------- Service worker (offline e vários núcleos) ----------
const swReady = (async () => {
  if (!('serviceWorker' in navigator)) return;
  try {
    await navigator.serviceWorker.register('sw.js');
    await navigator.serviceWorker.ready;
    // Só uma página carregada através do service worker fica isolada.
    if (!crossOriginIsolated && !sessionStorage.getItem('reloaded')) {
      sessionStorage.setItem('reloaded', '1');
      location.reload();
    }
  } catch (e) { console.warn('Service worker indisponível', e); }
})();

// ---------- Navegação ----------
document.querySelectorAll('nav button').forEach(b => b.onclick = () => {
  for (const p of ['cam', 'list', 'settings']) $(p).hidden = p !== b.dataset.page;
  document.querySelectorAll('nav button').forEach(x => x.toggleAttribute('aria-current', false));
  b.setAttribute('aria-current', 'page');
  scrollReads();
});

// ---------- Lista ----------
function addPlates(rows) {
  let added = 0, repeated = 0;
  const bad = [];
  for (const [raw, note = ''] of rows) {
    const partial = raw.trim().endsWith('*'); // "GNR*" = qualquer matrícula com GNR
    const plate = normalize(raw);
    if (!plate) continue;
    if (!isValidPT(plate) && !(partial && plate.length >= 2 && plate.length <= 9)) bad.push(raw.trim());
    else if (plates.some(p => p.plate === plate)) repeated++;
    else { plates.push({ plate, note: note.trim() }); added++; }
  }
  save('plates', plates);
  render();
  $('msg').textContent = [
    added && `${added} adicionada${added > 1 ? 's' : ''}.`,
    repeated && `${repeated} já na lista.`,
    bad.length && `Formato não reconhecido: ${bad.slice(0, 5).join(', ')}${bad.length > 5 ? '…' : ''}\nSe é só parte da matrícula, marca a opção "É só uma parte" ou escreve * no fim (GNR*). Mínimo de 2 caracteres.`,
  ].filter(Boolean).join('\n');
  return added;
}
const parseRows = text => text.split(/\r?\n/).filter(l => l.trim())
  .map(l => l.split(/[;\t,]/).map(c => c.trim().replace(/^"|"$/g, '')))
  .filter((r, i) => !(i === 0 && /^matr[ií]cula/i.test(r[0])));

function row(plate, detail, onRemove) {
  const li = document.createElement('li'), div = document.createElement('div'), p = document.createElement('span');
  p.className = 'plate'; p.textContent = label(plate);
  const d = document.createElement('div'); d.className = 'dim'; d.textContent = detail;
  div.append(p, d); li.append(div);
  if (onRemove) {
    const b = document.createElement('button');
    b.textContent = 'Remover'; b.setAttribute('aria-label', `Remover ${pretty(plate)}`); b.onclick = onRemove;
    li.append(b);
  }
  return li;
}
function render() {
  $('items').replaceChildren(...plates.map(p => row(p.plate, p.note, () => {
    plates = plates.filter(x => x !== p); save('plates', plates); render();
    $('msg').textContent = `${label(p.plate)}: removida.`;
  })));
  $('history').replaceChildren(...history.slice(-50).reverse().map(h =>
    row(h.plate, `${new Date(h.at).toLocaleString('pt-PT')}${h.kind === 'possible' ? ' · possível' : ''}`)));
  $('exportHist').disabled = $('clearHist').disabled = !history.length;
  $('exportList').disabled = !plates.length;
  $('count').textContent = plates.length
    ? `${plates.length} ${plates.length > 1 ? 'entradas' : 'entrada'} na lista.`
    : 'A lista está vazia. Adiciona matrículas no separador Lista.';
}
$('add').onsubmit = e => {
  e.preventDefault();
  const text = $('plate').value + ($('partial').checked ? '*' : '');
  if (addPlates([[text, $('note').value]])) { $('plate').value = $('note').value = ''; $('partial').checked = false; $('plate').focus(); }
};
$('bulkAdd').onclick = () => { if (addPlates(parseRows($('bulk').value))) $('bulk').value = ''; };
$('csvBtn').onclick = () => $('csv').click();
$('csv').onchange = async e => { const f = e.target.files[0]; if (f) addPlates(parseRows(await f.text())); e.target.value = ''; };

function download(name, rows) {
  // Aspas, e apóstrofo antes de fórmulas, para o Excel não executar nada.
  const cell = v => `"${String(v).replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"`;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\ufeff' + rows.map(r => r.map(cell).join(';')).join('\r\n')], { type: 'text/csv' }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
$('exportList').onclick = () => download('matriculas.csv', [['Matrícula', 'Nota'], ...plates.map(p => [isPartial(p.plate) ? p.plate + '*' : pretty(p.plate), p.note])]);
$('exportHist').onclick = () => download('alertas.csv', [['Matrícula', 'Data', 'Tipo'],
  ...history.map(h => [label(h.plate), new Date(h.at).toLocaleString('pt-PT'), h.kind === 'possible' ? 'possível' : 'certo'])]);
$('clearHist').onclick = () => { if (confirm('Apagar o registo de alertas?')) { history = []; save('history', history); render(); } };

// ---------- Som e alerta ----------
let audio;
function unlockAudio() {
  // Sem isto, o botão de silêncio do iPhone cala o alerta.
  if (navigator.audioSession) navigator.audioSession.type = 'playback';
  audio ||= new (window.AudioContext || window.webkitAudioContext)();
  audio.resume();
}
function beep(kind) {
  if (!audio) return;
  audio.resume();
  const notes = kind === 'sure' ? [1200, 1600, 1200, 1600, 1200, 1600] : [800, 800];
  notes.forEach((f, i) => {
    const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + i * 0.17;
    o.type = 'square'; o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.7, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.15);
    o.connect(g).connect(audio.destination);
    o.start(t); o.stop(t + 0.16);
  });
}
let alertTimer;
function showAlert(plate, kind, note, read = plate) {
  const el = $('alert');
  el.className = kind;
  el.querySelector('.kind').textContent = isPartial(plate) ? label(plate) : kind === 'sure' ? 'Matrícula da lista' : 'Possível matrícula da lista';
  const big = el.querySelector('.plate');
  big.textContent = pretty(read);
  big.style.fontSize = `min(${Math.min(17, 136 / big.textContent.length)}vw, 30vh)`;
  el.querySelector('.note').textContent = note || '';
  el.hidden = false;
  clearTimeout(alertTimer);
  alertTimer = setTimeout(() => { el.hidden = true; }, 6000);
  beep(kind);
  navigator.vibrate?.([300, 100, 300]);
  if (cfg.speak && 'speechSynthesis' in window) {
    const u = new SpeechSynthesisUtterance(`${kind === 'sure' ? '' : 'Possível. '}${[...plate].join(' ')}`);
    u.lang = 'pt-PT';
    setTimeout(() => speechSynthesis.speak(u), 1100);
  }
}
$('alert').onclick = () => { $('alert').hidden = true; };
$('testSound').onclick = () => { unlockAudio(); showAlert(plates[0]?.plate || 'AA00AA', 'sure', 'Isto é um teste'); };

// ---------- Motor de leitura ----------
let engine = null; // { key, worker, pending }
const detSize = () => (cfg.mode === 'far' ? 512 : 384);

function boot(threads) {
  return new Promise((resolve, reject) => {
    const worker = new Worker('worker.js', { type: 'module' }), pending = new Map();
    const fail = e => { clearTimeout(timer); worker.terminate(); reject(e); };
    const timer = setTimeout(() => fail(new Error('O motor demorou demasiado a arrancar')), 90000);
    worker.onerror = e => fail(new Error(e.message || 'Falha ao carregar o motor'));
    worker.onmessage = ({ data: m }) => {
      if (m.type === 'ready') { clearTimeout(timer); resolve({ worker, pending, threads }); return; }
      if (m.type === 'error' && m.stage === 'init') { fail(new Error(m.message)); return; }
      const p = pending.get(m.id);
      pending.delete(m.id);
      if (m.type === 'error') p?.reject(new Error(m.message)); else p?.resolve(m);
    };
    worker.postMessage({ type: 'init', threads, detSize: detSize() });
  });
}
// Descarrega tudo antes de arrancar o motor: assim há progresso, e o limite de
// tempo do arranque não depende da rede. Cada ficheiro completo fica guardado, por
// isso uma nova tentativa continua do ficheiro em que a rede falhou.
async function preload(size, onProgress) {
  const files = [ // [endereço, MB]
    ['vendor/ort.wasm.bundle.min.mjs', 0.05], ['vendor/ort-wasm-simd-threaded.mjs', 0.02],
    ['vendor/ort-wasm-simd-threaded.wasm.gz', 2.75], ['models/cct_s_v2_global.onnx', 5.02],
    [`models/yolo-v9-t-${size}-license-plates-end2end.onnx`, 7.44],
  ];
  const total = files.reduce((s, f) => s + f[1], 0);
  let before = 0;
  for (const [url, mb] of files) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const reader = res.body.getReader();
      for (let got = 0; ;) {
        const { done, value } = await reader.read();
        if (done) break;
        got += value.length / 1048576;
        onProgress(Math.min(99, Math.round((before + Math.min(got, mb)) / total * 100)));
      }
    } catch (e) {
      console.error(url, e);
      throw new Error('o download falhou. Verifica a internet e tenta outra vez.');
    }
    before += mb;
  }
}
async function getEngine(onProgress = () => {}) {
  await swReady;
  const key = detSize();
  if (engine?.key === key) return engine;
  await preload(key, onProgress);
  engine?.worker.terminate();
  engine = null;
  const cores = crossOriginIsolated ? Math.min(4, Math.max(1, Math.floor((navigator.hardwareConcurrency || 2) / 2))) : 1;
  let e;
  try { e = await boot(cores); }
  catch (err) { if (cores === 1) throw err; e = await boot(1); }
  return engine = { ...e, key };
}
let nextId = 1;
function analyse(e, bitmap, all) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    e.pending.set(id, { resolve, reject });
    e.worker.postMessage({ type: 'frame', id, bitmap, all }, [bitmap]);
  });
}

// ---------- Câmara ----------
const video = $('video');
let stream, running = false, session = 0, wakeLock, tracker;

async function openCamera() {
  stream?.getTracks().forEach(t => t.stop());
  const h = Number(cfg.res);
  const want = { width: { ideal: Math.round(h * 16 / 9) }, height: { ideal: h }, frameRate: { ideal: 30 } };
  const get = v => navigator.mediaDevices.getUserMedia({ audio: false, video: { ...want, ...v } });
  try { stream = await get(cfg.camera ? { deviceId: { exact: cfg.camera } } : { facingMode: { ideal: 'environment' } }); }
  catch (e) {
    if (!cfg.camera || e.name === 'NotAllowedError') throw e;
    cfg.camera = ''; save('cfg', cfg);
    stream = await get({ facingMode: { ideal: 'environment' } });
  }
  video.srcObject = stream;
  await video.play();
  await listCameras();
  setupZoom();
}
async function listCameras() {
  const cams = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput' && d.deviceId);
  $('camera').replaceChildren(new Option('Traseira (automática)', ''), ...cams.map((c, i) => new Option(c.label || `Câmara ${i + 1}`, c.deviceId)));
  $('camera').value = cfg.camera;
}
function setupZoom() {
  const track = stream.getVideoTracks()[0], z = track.getCapabilities?.().zoom;
  $('zoomBox').hidden = !z;
  if (!z) return;
  const max = Math.min(z.max, 5), el = $('zoom');
  Object.assign(el, { min: z.min, max, step: 0.1 });
  const apply = v => {
    $('zoomOut').textContent = `${Number(v).toFixed(1)}×`;
    return track.applyConstraints({ advanced: [{ zoom: Number(v) }] }).catch(() => {});
  };
  el.value = cfg.zoom ?? track.getSettings().zoom ?? z.min;
  if (cfg.zoom != null) apply(el.value); else $('zoomOut').textContent = `${Number(el.value).toFixed(1)}×`;
  el.oninput = () => { cfg.zoom = Number(el.value); save('cfg', cfg); apply(el.value); };
}
async function keepAwake() {
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* bateria fraca, etc. */ }
}

const camError = e => ({
  NotAllowedError: 'Sem acesso à câmara. Autoriza-a nas definições do Safari para este site e tenta outra vez.',
  NotFoundError: 'Não encontrei nenhuma câmara neste aparelho.',
  NotReadableError: 'A câmara está a ser usada por outra app. Fecha-a e tenta outra vez.',
}[e.name] || `Não foi possível iniciar: ${e.message}`);

async function start() {
  unlockAudio(); // tem de acontecer dentro do toque
  $('go').disabled = true;
  $('status').textContent = 'A preparar. Na primeira vez descarrega cerca de 15 MB.';
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('este browser não dá acesso à câmara (é preciso HTTPS).');
    await openCamera();
    await getEngine(p => { $('status').textContent = `A preparar os modelos: ${p}%`; });
    await keepAwake();
    running = true;
    tracker = new Tracker({ immediate: cfg.immediate, cooldownMs: cfg.cooldown * 1000 });
    $('start').hidden = true; $('hud').hidden = $('reads').hidden = false;
    loop(++session);
  } catch (e) {
    console.error(e);
    stop();
    $('status').textContent = camError(e);
  }
  $('go').disabled = false;
}
function stop() {
  running = false; session++;
  stream?.getTracks().forEach(t => t.stop());
  stream = null; video.srcObject = null;
  wakeLock?.release(); wakeLock = null;
  $('start').hidden = false; $('hud').hidden = $('dark').hidden = true; $('reads').hidden = !rows.size;
  $('status').textContent = 'Parado.';
}
$('go').onclick = start;
$('stop').onclick = stop;
// Ecrã preto por cima da câmara (o iOS desliga-a se o telemóvel for bloqueado). O
// alerta aparece por cima, e se a leitura parar o ecrã volta ao normal.
$('darkBtn').onclick = () => { $('dark').hidden = false; };
$('dark').onclick = () => { $('dark').hidden = true; scrollReads(); };

const pause = ms => new Promise(r => setTimeout(r, ms));
async function loop(mine) {
  let failures = 0, avg = 0;
  while (running && mine === session) {
    if (document.hidden || video.readyState < 2) { await pause(200); continue; }
    try {
      const e = await getEngine();
      const res = await analyse(e, await createImageBitmap(video), false);
      if (!running || mine !== session) return;
      failures = 0;
      avg = avg ? avg * 0.9 + res.ms * 0.1 : res.ms;
      handleReads(res.reads);
      if ($('dark').hidden) draw(res);
      $('stats').textContent = `${(1000 / avg).toFixed(1)} análises/s · ${res.width}×${res.height}`;
    } catch (err) {
      console.error(err);
      if (++failures > 10) { stop(); $('status').textContent = `A leitura parou: ${err.message}`; return; }
      await pause(200);
    }
    await pause(0);
  }
}

// ---------- Matrículas lidas (só em memória: desaparecem ao fechar a app) ----------
const log = new ReadLog(), rows = new Map(); // entrada -> linha no ecrã
let touchedAt = -Infinity;
for (const ev of ['pointerdown', 'touchmove', 'wheel', 'keydown'])
  $('reads').addEventListener(ev, () => { touchedAt = performance.now(); }, { passive: true });
function scrollReads() {
  // Quem está a ver as anteriores não é arrastado para o fim.
  if (performance.now() - touchedAt > 8000) $('reads').scrollTop = $('reads').scrollHeight;
}
function showRead(entry) {
  const li = rows.get(entry) || document.createElement('li'), text = pretty(entry.text);
  if (li.textContent !== text) li.textContent = text;
  li.classList.toggle('listed', entry.listed);
  if (rows.has(entry)) return;
  rows.set(entry, li);
  $('reads').append(li);
  for (const [e, old] of rows) if (!log.entries.includes(e)) { old.remove(); rows.delete(e); }
  scrollReads();
}

function handleReads(reads) {
  const targets = plates.map(p => p.plate), now = performance.now();
  for (const r of reads) {
    r.match = findMatch(r.text, r.probs, targets);
    const kind = r.match && tracker.add(r.match, now);
    const entry = log.add(r.text, r.probs, now, !!r.match && (!!kind || r.match.level !== 'near'));
    if (entry) showRead(entry);
    if (!kind) continue;
    const { plate } = r.match;
    showAlert(plate, kind, plates.find(p => p.plate === plate)?.note, r.match.read);
    history.push({ plate, kind, at: Date.now() });
    history = history.slice(-500);
    save('history', history);
    render();
  }
}
function paint(ctx, reads, scale, ox, oy) {
  ctx.lineWidth = 3; ctx.font = '700 18px system-ui'; ctx.textBaseline = 'bottom';
  for (const r of reads) {
    const x = ox + r.x * scale, y = oy + r.y * scale;
    ctx.strokeStyle = ctx.fillStyle = r.match ? '#ff4d52' : '#3ecf8e';
    ctx.strokeRect(x, y, r.w * scale, r.h * scale);
    ctx.fillText(r.text, x, y - 4);
  }
}
function draw(res) {
  const c = $('overlay'), dpr = devicePixelRatio, w = c.clientWidth, h = c.clientHeight;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
  const ctx = c.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const s = Math.min(w / res.width, h / res.height);
  paint(ctx, res.reads, s, (w - res.width * s) / 2, (h - res.height * s) / 2);
}

// O iOS desliga a câmara e o bloqueio de ecrã quando a app vai para segundo plano.
document.addEventListener('visibilitychange', async () => {
  if (document.hidden || !running) return;
  await keepAwake();
  audio?.resume();
  const t = stream?.getVideoTracks()[0];
  if (!t || t.readyState === 'ended' || t.muted) {
    try { await openCamera(); } catch (e) { stop(); $('status').textContent = camError(e); }
  } else video.play().catch(() => {});
});

// ---------- Definições ----------
for (const k of ['mode', 'res', 'camera', 'cooldown', 'immediate', 'speak']) {
  const el = $(k), prop = el.type === 'checkbox' ? 'checked' : 'value';
  el[prop] = cfg[k];
  el.onchange = async () => {
    cfg[k] = el[prop];
    if (k === 'camera') cfg.zoom = null;
    save('cfg', cfg);
    if (tracker) { tracker.immediate = cfg.immediate; tracker.cooldownMs = cfg.cooldown * 1000; }
    if (running && (k === 'res' || k === 'camera')) {
      try { await openCamera(); } catch (e) { stop(); $('status').textContent = camError(e); }
    }
  };
}

// ---------- Teste com foto ----------
$('photoBtn').onclick = () => { unlockAudio(); $('file').click(); };
$('file').onchange = async e => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  $('photoOut').textContent = 'A analisar…';
  try {
    const bmp = await createImageBitmap(f), c = $('photo');
    const k = Math.min(1, 1200 / bmp.width);
    c.width = bmp.width * k; c.height = bmp.height * k; c.hidden = false;
    const ctx = c.getContext('2d');
    ctx.drawImage(bmp, 0, 0, c.width, c.height);
    const res = await analyse(await getEngine(p => { $('photoOut').textContent = `A preparar os modelos: ${p}%`; }), bmp, true);
    const targets = plates.map(p => p.plate);
    for (const r of res.reads) r.match = findMatch(r.text, r.probs, targets);
    paint(ctx, res.reads, k, 0, 0);
    $('photoOut').textContent = res.reads.length
      ? `Lido: ${[...new Set(res.reads.map(r => r.text + (r.match ? ` (na lista: ${label(r.match.plate)})` : '')))].join(', ')} · ${Math.round(res.ms)} ms`
      : 'Não encontrei nenhuma matrícula nesta foto.';
    const hit = res.reads.find(r => r.match)?.match;
    if (hit) showAlert(hit.plate, hit.level === 'near' ? 'possible' : 'sure', plates.find(p => p.plate === hit.plate)?.note, hit.read);
  } catch (err) {
    console.error(err);
    $('photoOut').textContent = `Não consegui analisar a foto: ${err.message}`;
  }
};

navigator.storage?.persist?.();
render();
