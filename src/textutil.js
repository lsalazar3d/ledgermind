// Text utilities: bilingual normalisation, local hashed embeddings, hybrid scoring.
// Used only by the offline LocalMeko sandbox. With Meko Cloud, Meko does retrieval itself.

const ES_EN = {
  renta: "rent", alquiler: "rent", hipoteca: "mortgage", carro: "car", coche: "car", auto: "car",
  tarjeta: "card", credito: "credit", deuda: "debt", deudas: "debt", prestamo: "loan", estudiantil: "student",
  guarderia: "daycare", comida: "groceries", supermercado: "groceries", mercado: "groceries", seguro: "insurance",
  telefono: "phone", luz: "utilities", agua: "utilities", servicios: "utilities", sueldo: "salary", salario: "salary",
  ingreso: "income", ingresos: "income", negocio: "business", ahorro: "savings", ahorros: "savings",
  emergencia: "emergency", fondo: "fund", meta: "goal", metas: "goal", casa: "house", enganche: "downpayment",
  vacaciones: "vacation", bebe: "baby", trabajo: "job", mudanza: "move", plan: "plan", interes: "interest",
  pago: "payment", pagos: "payment", mes: "month", mensual: "monthly", gastos: "spending", gasto: "spending",
  recordatorio: "reminder", vence: "due", fecha: "date", limite: "deadline", reembolso: "refund", impuestos: "tax",
  regla: "rule", nunca: "never", retiro: "retirement", jubilacion: "retirement", cuanto: "how", recuerdas: "remember"
};
const EN_SYN = { "down": "downpayment", "401k": "retirement", "mortgage": "rent", "kid": "baby", "child": "baby", "newborn": "baby" };
const STOP = new Set(("a an the and or of to for in on at by is are was were be been it this that with my our we i you me us " +
  "do does did have has had what how much many can could should would will please about from as per " +
  "el la los las un una unos unas y o de del al en por para con mi mis nuestro nuestra nuestros es son fue " +
  "que se lo le les me nos te su sus como mas muy hay tengo tenemos").split(" "));

export function stripAccents(s) { return String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, ""); }

export function tokens(text) {
  const raw = stripAccents(String(text).toLowerCase()).split(/[^a-z0-9%]+/).filter(Boolean);
  const out = [];
  for (let t of raw) {
    if (STOP.has(t)) continue;
    t = ES_EN[t] || EN_SYN[t] || t;
    if (t.length > 4 && t.endsWith("s") && !t.endsWith("ss")) t = t.slice(0, -1);
    out.push(t);
  }
  return out;
}

function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

export const EMBED_DIM = 384;
export function embed(text, dim = EMBED_DIM) {
  const v = new Float32Array(dim);
  const toks = tokens(text);
  const add = (feat, w) => { const h = fnv1a(feat); v[h % dim] += (h & 0x80000000 ? -w : w); };
  for (let i = 0; i < toks.length; i++) {
    add("w:" + toks[i], 1.0);
    if (i + 1 < toks.length) add("b:" + toks[i] + "_" + toks[i + 1], 0.5);
    const t = "#" + toks[i] + "#";
    for (let j = 0; j + 3 <= t.length; j++) add("c:" + t.slice(j, j + 3), 0.25);
  }
  let n = 0; for (const x of v) n += x * x; n = Math.sqrt(n) || 1;
  for (let i = 0; i < dim; i++) v[i] /= n;
  return v;
}

export function cosine(a, b) { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; }

export function keywordScore(q, d) {
  const qs = new Set(tokens(q)); if (!qs.size) return 0;
  const ds = new Set(tokens(d)); let hit = 0; for (const t of qs) if (ds.has(t)) hit++;
  return hit / qs.size;
}

export function entities(text) {
  const s = String(text);
  const caps = s.match(/\b[A-ZÁÉÍÓÚÑ][a-záéíóúñ]{2,}\b/g) || [];
  const money = s.match(/\$\s?[\d,]+(?:\.\d+)?/g) || [];
  return new Set([...caps.map(x => stripAccents(x.toLowerCase())), ...money.map(x => x.replace(/[\s,]/g, ""))]);
}
export function entityScore(q, d) {
  const qe = entities(q); if (!qe.size) return 0; const de = entities(d);
  let hit = 0; for (const e of qe) if (de.has(e)) hit++; return hit / qe.size;
}

/** Hybrid score modelled on Meko's documented retrieval: semantic + keyword + entity boost. */
export function hybridScore(query, doc, qVec, dVec) {
  const sem = Math.max(0, cosine(qVec || embed(query), dVec || embed(doc)));
  const kw = keywordScore(query, doc), ent = entityScore(query, doc);
  return { score: +(0.6 * sem + 0.3 * kw + 0.1 * ent).toFixed(4), raw_similarity_score: +sem.toFixed(4) };
}

/** Rough token estimate (about 4 characters per token). Labelled as an estimate everywhere it is shown. */
export function estimateTokens(s) { return Math.ceil(String(s || "").length / 4); }

const ES_MARKERS = /\b(hola|gracias|nuestro|nuestra|tenemos|quiero|prefiero|subio|subió|renta|al mes|ahorro|ahorros|deuda|bebé|bebe|cómo|como va|qué|que hago|por favor|mes|vence|también)\b/gi;
export function detectLang(text) {
  const m = String(text).match(ES_MARKERS) || [];
  return m.length >= 2 || /[¿¡ñ]/.test(text) ? "es" : "en";
}
