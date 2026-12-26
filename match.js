// Regras de comparação entre o que a câmara leu e a lista de matrículas.

// Confusões letra/número. Numa matrícula portuguesa cada posição é letra ou
// número, por isso a posição na matrícula da lista desfaz a ambiguidade.
const CROSS = {
  0: 'ODQ', 1: 'IL', 2: 'Z', 4: 'A', 5: 'S', 6: 'G', 7: 'TZ', 8: 'B',
};
const isDigit = c => c >= '0' && c <= '9';
const crossConfusable = (a, b) =>
  isDigit(a) !== isDigit(b) &&
  (isDigit(a) ? CROSS[a] || '' : CROSS[b] || '').includes(isDigit(a) ? b : a);

const PT_FORMATS = [
  /^[A-Z]{2}\d{4}$/,          // AA-00-00
  /^\d{4}[A-Z]{2}$/,          // 00-00-AA
  /^\d{2}[A-Z]{2}\d{2}$/,     // 00-AA-00
  /^[A-Z]{2}\d{2}[A-Z]{2}$/,  // AA-00-AA
];

export const normalize = s => String(s).toUpperCase().replace(/[^A-Z0-9]/g, '');
export const isValidPT = s => PT_FORMATS.some(f => f.test(s));
export const pretty = s => (s.length === 6 ? s.match(/../g).join('-') : s);

// Acima disto, um caracter diferente é mesmo diferente, não um erro de leitura.
const SURE = 0.9;

function compare(text, probs, target) {
  let cross = 0, errors = 0, sum = 0;
  for (let i = 0; i < target.length; i++) {
    sum += probs[i];
    if (text[i] === target[i]) continue;
    if (crossConfusable(text[i], target[i])) cross++;
    else if (probs[i] < SURE) errors++;
    else return null;
  }
  if (errors > 1 || cross > 2 || (errors && cross > 1)) return null;
  return { level: errors ? 'near' : cross ? 'cross' : 'exact', conf: sum / target.length };
}

const RANK = { exact: 0, cross: 1, near: 2 };

// Desfaz trocas letra/número quando a leitura só assim é uma matrícula portuguesa
// (1GNR00 é 16-NR-00 mal lida, não uma matrícula com "GNR").
const MASKS = ['LLDDDD', 'DDDDLL', 'DDLLDD', 'LLDDLL'];
export function repair(text) {
  if (text.length !== 6 || isValidPT(text)) return text;
  let best = text, fewest = 3;
  for (const mask of MASKS) {
    let out = '', swaps = 0;
    for (let i = 0; i < 6; i++) {
      const c = text[i];
      if (isDigit(c) === (mask[i] === 'D')) { out += c; continue; }
      const fix = isDigit(c) ? CROSS[c]?.[0] : Object.keys(CROSS).find(d => CROSS[d].includes(c));
      if (!fix) { swaps = 9; break; }
      out += fix; swaps++;
    }
    if (swaps < fewest) { fewest = swaps; best = out; }
  }
  return best;
}

// Entradas parciais ("GNR"): um texto tão curto só conta se for lido tal e qual.
function findPartial(text, probs, parts) {
  const fixed = repair(text);
  let best = null;
  for (const plate of parts) {
    for (let o = fixed.indexOf(plate); o >= 0; o = fixed.indexOf(plate, o + 1)) {
      const p = probs.slice(o, o + plate.length);
      const conf = p.reduce((a, b) => a + b, 0) / p.length;
      if (Math.min(...p) < 0.5) continue;
      if (!best || plate.length > best.plate.length || (plate.length === best.plate.length && conf > best.conf))
        best = { level: 'exact', conf, plate, partial: true, read: fixed };
    }
  }
  return best;
}

// Na lista, o que não é uma matrícula portuguesa completa é uma entrada parcial.
export const isPartial = plate => !isValidPT(plate);

export function findMatch(text, probs, list) {
  const full = findFull(text, probs, list.filter(isValidPT));
  if (full && full.level !== 'near') return full;
  return findPartial(text, probs, list.filter(isPartial)) || full;
}

// Procura a melhor correspondência na lista. A leitura pode trazer caracteres a
// mais (o "P" da faixa azul, o ano/mês da faixa amarela), daí a janela deslizante.
function findFull(text, probs, targets) {
  let best = null;
  for (const plate of targets) {
    for (let o = 0; o + plate.length <= text.length; o++) {
      const m = compare(text.slice(o, o + plate.length), probs.slice(o, o + plate.length), plate);
      if (!m) continue;
      if (!best || RANK[m.level] < RANK[best.level] ||
          (m.level === best.level && m.conf > best.conf)) best = { ...m, plate, read: plate };
    }
  }
  return best;
}

function distance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] !== b[j - 1]));
    prev = cur;
  }
  return prev[b.length];
}

// Lista das matrículas que vão sendo lidas. O mesmo carro é lido muitas vezes, e as
// primeiras leituras, ao longe, trazem erros: juntam-se numa só linha, com o texto
// que tiver mais votos.
export class ReadLog {
  constructor({ joinMs = 2500, repeatMs = 60000, max = 200 } = {}) {
    Object.assign(this, { joinMs, repeatMs, max });
    this.entries = []; // da mais antiga para a mais recente
  }

  // `now` tem de ser igual para todas as leituras da mesma imagem.
  // Devolve a entrada se já houver confiança para a mostrar; senão, null.
  add(raw, probs, now, listed = false) {
    const text = repair(raw), valid = isValidPT(text);
    if (text.length < 4 && !listed) return null;
    const conf = probs.reduce((a, b) => a + b, 0) / probs.length;
    let e = this.entries.findLast(x => x.text === text && now - x.last < this.repeatMs) ||
      // Duas matrículas parecidas na mesma imagem são dois carros.
      this.entries.findLast(x => x.last !== now && now - x.last < this.joinMs && distance(x.text, text) <= 2);
    if (!e) {
      this.entries.push(e = { text, votes: new Map(), last: now, shown: false, listed: false });
      if (this.entries.length > this.max) this.entries.shift();
    }
    e.last = now;
    e.listed ||= listed;
    const v = e.votes.get(text) || { n: 0, score: 0 };
    v.n++; v.score += conf * (valid ? 2 : 1);
    e.votes.set(text, v);
    for (const [t, x] of e.votes) if (x.score > e.votes.get(e.text).score) e.text = t;
    // Um texto que não é uma matrícula portuguesa pode ser um letreiro: exige mais leituras.
    e.shown ||= listed || (valid ? v.n >= 2 || conf >= 0.95 : v.n >= 3);
    return e.shown ? e : null;
  }
}

// Junta leituras de imagens sucessivas e decide quando alertar.
export class Tracker {
  constructor({ immediate = true, cooldownMs = 30000, windowMs = 2500 } = {}) {
    Object.assign(this, { immediate, cooldownMs, windowMs });
    this.hits = new Map();
    this.lastAlert = new Map();
  }

  // Devolve 'sure', 'possible' ou null.
  add(match, now) {
    const list = (this.hits.get(match.plate) || []).filter(h => now - h.t < this.windowMs);
    list.push({ t: now, level: match.level });
    this.hits.set(match.plate, list);

    const strong = list.filter(h => h.level !== 'near').length;
    let kind = null;
    if (strong >= 2 || (strong && this.immediate && match.level !== 'near' && match.conf >= 0.8)) kind = 'sure';
    else if (list.length >= 2) kind = 'possible';
    if (!kind) return null;

    // Um alerta certo pode sobrepor-se a um "possível" recente.
    const last = this.lastAlert.get(match.plate);
    if (last && now - last.t < this.cooldownMs && !(kind === 'sure' && last.kind === 'possible')) {
      last.t = now; // continua à vista: não volta a apitar
      return null;
    }
    this.lastAlert.set(match.plate, { t: now, kind });
    return kind;
  }
}
