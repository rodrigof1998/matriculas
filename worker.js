// Deteção + leitura de matrículas, fora da thread da interface.
import * as ort from './vendor/ort.wasm.bundle.min.mjs';

const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_';
const SLOTS = 10, OCR_W = 128, OCR_H = 64;
const MIN_SCORE = 0.3, MIN_PLATE_W = 28;

let detector, ocr, size, tileTurn = 0;
let detCtx, ocrCtx;

const makeCtx = (w, h) => {
  const ctx = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'medium';
  return ctx;
};

async function init({ threads, detSize }) {
  ort.env.wasm.numThreads = threads;
  // Comprimido para caber no limite de envio do GitHub e descarregar mais depressa.
  const gz = await fetch('./vendor/ort-wasm-simd-threaded.wasm.gz');
  if (!gz.ok) throw new Error(`Motor de IA indisponível (${gz.status})`);
  ort.env.wasm.wasmBinary = await new Response(gz.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  size = detSize;
  const opts = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
  detector = await ort.InferenceSession.create(`./models/yolo-v9-t-${size}-license-plates-end2end.onnx`, opts);
  ocr = await ort.InferenceSession.create('./models/cct_s_v2_global.onnx', opts);
  detCtx = makeCtx(size, size);
  ocrCtx = makeCtx(OCR_W, OCR_H);
}

// Zonas da imagem a analisar. Quadrados à altura total mantêm mais detalhe do que
// encolher a imagem inteira, o que dá mais alcance.
function tilesFor(w, h) {
  if (w > h * 1.15) return [[0, 0, h, h], [w - h, 0, h, h]];
  if (h > w * 1.15) return [[0, Math.round((h - w) / 2), w, w]];
  return [[0, 0, w, h]];
}

async function detect(img, [tx, ty, tw, th]) {
  const r = Math.min(size / tw, size / th);
  const dw = (size - tw * r) / 2, dh = (size - th * r) / 2;
  detCtx.fillStyle = 'rgb(114,114,114)';
  detCtx.fillRect(0, 0, size, size);
  detCtx.drawImage(img, tx, ty, tw, th, dw, dh, tw * r, th * r);
  const px = detCtx.getImageData(0, 0, size, size).data;
  const n = size * size, data = new Float32Array(3 * n);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    data[i] = px[j] / 255;
    data[i + n] = px[j + 1] / 255;
    data[i + 2 * n] = px[j + 2] / 255;
  }
  const out = await detector.run({ [detector.inputNames[0]]: new ort.Tensor('float32', data, [1, 3, size, size]) });
  const res = out[detector.outputNames[0]], cols = res.dims.at(-1), boxes = [];
  for (let k = 0; k + cols <= res.data.length; k += cols) {
    const [, x1, y1, x2, y2, , score] = res.data.subarray(k, k + 7);
    if (score < MIN_SCORE) continue;
    const x = Math.max(0, (x1 - dw) / r + tx), y = Math.max(0, (y1 - dh) / r + ty);
    const w = Math.min(img.width, (x2 - dw) / r + tx) - x, h = Math.min(img.height, (y2 - dh) / r + ty) - y;
    if (w >= MIN_PLATE_W && h > 6) boxes.push({ x, y, w, h, score });
  }
  return boxes;
}

async function read(img, b) {
  ocrCtx.drawImage(img, b.x, b.y, b.w, b.h, 0, 0, OCR_W, OCR_H);
  const px = ocrCtx.getImageData(0, 0, OCR_W, OCR_H).data;
  const n = OCR_W * OCR_H, data = new Uint8Array(3 * n);
  for (let i = 0; i < n; i++) {
    data[3 * i] = px[4 * i];
    data[3 * i + 1] = px[4 * i + 1];
    data[3 * i + 2] = px[4 * i + 2];
  }
  const out = await ocr.run({ [ocr.inputNames[0]]: new ort.Tensor('uint8', data, [1, OCR_H, OCR_W, 3]) });
  const p = (out.plate || out[ocr.outputNames[0]]).data, A = ALPHABET.length;
  let text = '';
  const probs = [];
  for (let s = 0; s < SLOTS; s++) {
    let best = 0;
    for (let c = 1; c < A; c++) if (p[s * A + c] > p[s * A + best]) best = c;
    if (ALPHABET[best] === '_') continue;
    text += ALPHABET[best];
    probs.push(p[s * A + best]);
  }
  return { ...b, text, probs };
}

self.onmessage = async ({ data: m }) => {
  try {
    if (m.type === 'init') {
      await init(m);
      self.postMessage({ type: 'ready' });
      return;
    }
    const t0 = performance.now(), img = m.bitmap;
    const tiles = tilesFor(img.width, img.height);
    const todo = m.all ? tiles : [tiles[tileTurn++ % tiles.length]];
    const reads = [];
    for (const t of todo) for (const b of await detect(img, t)) reads.push(await read(img, b));
    const { width, height } = img;
    img.close();
    self.postMessage({ type: 'result', id: m.id, reads, width, height, ms: performance.now() - t0 });
  } catch (e) {
    m.bitmap?.close();
    self.postMessage({ type: 'error', id: m.id, stage: m.type, message: String(e?.message || e) });
  }
};
