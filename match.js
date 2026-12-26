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

// Procura a melhor correspondência na lista. A leitura pode trazer caracteres a
// mais (o "P" da faixa azul, o ano/mês da faixa amarela), daí a janela deslizante.
export function findMatch(text, probs, targets) {
  let best = null;
  for (const plate of targets) {
    for (let o = 0; o + plate.length <= text.length; o++) {
      const m = compare(text.slice(o, o + plate.length), probs.slice(o, o + plate.length), plate);
      if (!m) continue;
      if (!best || RANK[m.level] < RANK[best.level] ||
          (m.level === best.level && m.conf > best.conf)) best = { ...m, plate };
    }
  }
  return best;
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
