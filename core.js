/* Rechenkern: Datum, CSV, Zyklen, Schätzung. Ohne Oberfläche, damit er einzeln testbar ist. */
(function (root) {
'use strict';
const COLS = 'datum;zyklus_nr;zyklustag;temperatur_c;messzeit;temperatur_gestoert;stoerfaktor;blutung;ovulationstest;ovulationstest_details;zervixschleim;geschlechtsverkehr;schwangerschaftstest;symptome;medikamente;notiz;unsicher;unsicher_grund;tracking_zyklus_nr;periodenbeginn;samenerguss;samenerguss_vaginal_direkt;heiminsemination;hi_methode;messort;schlaf;alkohol_vortag;alkohol_vortag_details;alkohol_am_tag;alkohol_am_tag_details;sport;koerperbefinden;garmin;quelle;originalwortlaut;temperatur_zweitmessung_c;messzeit_zweitmessung;zweitmessung_details'.split(';');
const EXTRA = ['schleim_typ', 'ovu_anzeige'];           // neue Spalten der App
const CALC = ['datum', 'zyklus_nr', 'zyklustag'];        // werden beim Export neu berechnet
const DAY = 864e5;
const toN = s => Math.round(Date.parse(s + 'T00:00:00Z') / DAY);
const toS = n => new Date(n * DAY).toISOString().slice(0, 10);
const addD = (s, k) => toS(toN(s) + k);
const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + 'T00:00:00Z')) && toS(toN(s)) === s;

/* "36,52" · "36.52" · "3652" → "36.52"; ungültig → null */
function parseTemp(t) {
  t = String(t).trim().replace(',', '.').replace(/\s*°?\s*c?$/i, '');
  if (/^3\d{3}$/.test(t)) t = t.slice(0, 2) + '.' + t.slice(2);
  if (!/^\d{2}(\.\d{1,2})?$/.test(t)) return null;
  const v = +t;
  return v >= 34 && v <= 42 ? v.toFixed(2) : null;
}

/* ---------- CSV ---------- */
function parseCSV(text) {
  text = text.replace(/^\uFEFF/, '');
  const nl = text.indexOf('\n'), head = nl < 0 ? text : text.slice(0, nl);
  const sep = (head.match(/;/g) || []).length >= (head.match(/,/g) || []).length ? ';' : ',';
  const out = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"' && f === '') q = true;
    else if (c === sep) { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); out.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f !== '' || row.length) { row.push(f); out.push(row); }
  if (q) throw Error('Die Datei ist unvollständig (offenes Anführungszeichen).');
  return out.filter(r => r.length > 1 || r[0] !== '');
}
const ENUM = { blutung: ['keine', 'schmier', 'leicht', 'mittel', 'stark'], ovulationstest: ['negativ', 'fast_positiv', 'positiv'], schwangerschaftstest: ['negativ', 'positiv'] };
['temperatur_gestoert', 'geschlechtsverkehr', 'periodenbeginn', 'samenerguss', 'samenerguss_vaginal_direkt', 'heiminsemination', 'alkohol_vortag', 'alkohol_am_tag'].forEach(k => ENUM[k] = ['ja', 'nein']);

/* Liest eine Datei ein. Bricht nur ab, wenn sie gar nicht passt; Einzelprobleme landen in warn. */
function readImport(text) {
  const r = parseCSV(text), warn = [], days = {};
  if (!r.length) throw Error('Die Datei ist leer.');
  const h = r[0].map(x => x.trim());
  if (!h.includes('datum')) throw Error('Keine Spalte „datum“ gefunden. Ist das die richtige Datei?');
  for (let i = 1; i < r.length; i++) {
    if (r[i].length !== h.length) { warn.push(`Zeile ${i + 1}: ${r[i].length} statt ${h.length} Spalten, übersprungen`); continue; }
    const o = {}; h.forEach((k, j) => { const v = r[i][j]; if (k && v.trim() !== '') o[k] = v; });
    const d = o.datum;
    if (!d || !isDate(d)) { warn.push(`Zeile ${i + 1}: ungültiges Datum „${d || ''}“, übersprungen`); continue; }
    if (days[d]) { warn.push(`${d} ist doppelt, die erste Zeile gilt`); continue; }
    CALC.forEach(k => delete o[k]);
    for (const k of ['temperatur_c', 'temperatur_zweitmessung_c']) if (o[k]) {
      const t = parseTemp(o[k]);
      if (t === null) { warn.push(`${d}: Temperatur „${o[k]}“ nicht lesbar, in die Notiz übernommen`); o.notiz = (o.notiz ? o.notiz + ' | ' : '') + k + ': ' + o[k]; delete o[k]; }
      else { o[k] = t; if (+t < 35.5 || +t > 38) warn.push(`${d}: ungewöhnliche Temperatur ${t}`); }
    }
    for (const k in ENUM) if (o[k] && !ENUM[k].includes(o[k])) { warn.push(`${d}: „${o[k]}“ bei ${k} ist unbekannt, in die Notiz übernommen`); o.notiz = (o.notiz ? o.notiz + ' | ' : '') + k + ': ' + o[k]; delete o[k]; }
    days[d] = o;
  }
  for (const d in days) if (!Object.keys(days[d]).length) delete days[d];
  if (!Object.keys(days).length) throw Error('Keine lesbaren Tage gefunden.');
  return { days, warn };
}
const quote = v => /[;"\r\n]/.test(v) || /^\s|\s$/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
function toCSV(days) {
  const ks = Object.keys(days).sort(); if (!ks.length) return '';
  const known = new Set([...COLS, ...EXTRA]), more = [];
  ks.forEach(k => Object.keys(days[k]).forEach(c => { if (!known.has(c)) { known.add(c); more.push(c); } }));
  const cols = [...COLS, ...EXTRA, ...more], cyc = cycles(days), L = [cols.join(';')];
  let ci = -1;
  for (let n = toN(ks[0]); n <= toN(ks[ks.length - 1]); n++) {
    const d = toS(n), o = days[d] || {};
    while (ci + 1 < cyc.length && cyc[ci + 1].n <= n) ci++;
    const calc = { datum: d, zyklus_nr: ci < 0 ? '' : String(ci + 1), zyklustag: ci < 0 ? '' : String(n - cyc[ci].n + 1) };
    L.push(cols.map(c => quote(String(c in calc ? calc[c] : o[c] || ''))).join(';'));
  }
  return '\uFEFF' + L.join('\r\n') + '\r\n';
}

/* ---------- Zyklen ---------- */
function cycles(days) {
  const s = Object.keys(days).filter(d => days[d].periodenbeginn === 'ja').sort();
  return s.map((d, i) => ({ i, nr: i + 1, start: d, n: toN(d), len: i + 1 < s.length ? toN(s[i + 1]) - toN(d) : null }));
}
function cycleOf(cyc, date) { const n = toN(date); let r = null; for (const c of cyc) if (c.n <= n) r = c; return r; }
function stats(cyc) {
  const l = cyc.map(c => c.len).filter(x => x >= 18 && x <= 60).slice(-12);
  if (!l.length) return null;
  const s = [...l].sort((a, b) => a - b), m = s.length >> 1;
  const med = s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
  const pad = l.length < 3 ? 3 : 0;
  return { n: l.length, med, min: s[0] - pad, max: s[s.length - 1] + pad };
}

/* ---------- Zeichen ---------- */
const FERTILE = ['waessrig', 'spinnbar'];
/* Schleimart: eigene Auswahl gilt; sonst vorsichtig aus dem alten Freitext abgeleitet */
function mucus(o) {
  if (o.schleim_typ) return { typ: o.schleim_typ, own: true };
  let t = (o.zervixschleim || '').toLowerCase(); if (!t) return null;
  t = t.replace(/(nicht|kein\w*|nix)\s+(ganz\s+|mehr\s+|ultra\s+)?[\wäöüß-]+/g, ' ').replace(/spinnbarkeit unklar/g, ' ').replace(/vortag[^;,]*/g, ' ');
  const typ = /spinnbar|glasig|durchsichtig|\bklar\b/.test(t) ? 'spinnbar' : /cremig|lotion|milchig|weiß|klumpig|klebrig/.test(t) ? 'cremig' : /wässrig|flüssig/.test(t) ? 'waessrig' : /feucht|nass|rutschig|glitschig/.test(t) ? 'feucht' : /trocken/.test(t) ? 'trocken' : null;
  return { typ, own: false };
}
function lh(o) {
  if (o.ovu_anzeige === 'stehend' || o.ovulationstest === 'positiv') return 'pos';
  if (o.ovu_anzeige === 'blinkend') return 'high';
  if (o.ovu_anzeige === 'kreis' || o.ovulationstest === 'negativ') return 'neg';
  if (o.ovulationstest === 'fast_positiv') return 'high';
  return null;
}
/* Temperatur: 6 niedrigere, dann 3 höhere Werte (dritter mind. 0,2 °C höher, sonst ein vierter) */
function shift(list) {
  const u = list.filter(x => !x.dis);
  for (let i = 6; i + 2 < u.length; i++) {
    const base = Math.max(...u.slice(i - 6, i).map(x => x.v));
    if (u[i].zt - u[i - 6].zt > 10 || u[i + 2].zt - u[i].zt > 4) continue;
    if (!(u[i].v > base && u[i + 1].v > base && u[i + 2].v > base)) continue;
    const four = u[i + 3] && u[i + 3].v > base && u[i + 3].zt - u[i].zt <= 5;
    if (u[i + 2].v >= base + 20 || four) return { ok: true, zt: u[i].zt, base };
  }
  // beginnender Anstieg am Ende der Reihe
  for (const k of [3, 2, 1]) {
    const i = u.length - k; if (i < 6 || u[i].zt - u[i - 6].zt > 10) continue;
    const base = Math.max(...u.slice(i - 6, i).map(x => x.v));
    if (u.slice(i).every(x => x.v > base)) return { ok: false, zt: u[i].zt, base, k };
  }
  return null;
}
const span = (a, b) => a === b ? 'ZT ' + a : 'ZT ' + a + '–' + b;
const cm = c => (c / 100).toFixed(2).replace('.', ',') + ' °C';

/* Schätzung für einen Zyklus. today = ISO-Datum. Alle Angaben in Zyklustagen (ZT). */
function estimate(days, cyc, c, st, today) {
  const tzt = toN(today) - c.n + 1, end = c.len || Math.max(tzt, 1), T = [], M = [], P = [], N = [];
  let preg = false;
  for (let z = 1; z <= end; z++) {
    const o = days[toS(c.n + z - 1)]; if (!o) continue;
    if (o.temperatur_c) T.push({ zt: z, v: Math.round(o.temperatur_c * 100), dis: o.temperatur_gestoert === 'ja' });
    const m = mucus(o); if (m) M.push({ zt: z, ...m });
    const l = lh(o); if (l === 'pos') P.push(z); else if (l === 'neg') N.push(z);
    if (o.schwangerschaftstest === 'positiv') preg = true;
  }
  const S = [], sc = {}, add = (z, w) => { if (z >= 5 && (!c.len || z < c.len)) sc[z] = (sc[z] || 0) + w; };
  const starts = P.filter(z => !P.includes(z - 1));
  // Kalender
  let cal = null;
  if (c.len) cal = c.len >= 18 && c.len <= 60 ? [c.len - 16, c.len - 12] : null;
  else if (st) cal = [st.min - 14, st.max - 13];
  if (cal) {
    let lo = cal[0]; const ln = N.length && !P.length ? N[N.length - 1] : 0;
    if (!c.len && ln >= lo && ln < cal[1]) lo = ln + 1;
    cal = [Math.max(6, lo), Math.max(6, cal[1])];
    for (let z = cal[0]; z <= cal[1]; z++) add(z, 1);
    S.push({ k: 'Kalender', es: cal, t: c.len ? `Rückgerechnet aus ${c.len} Tagen Zykluslänge.` : `Deine Zyklen waren zuletzt ${st.min === st.max ? st.min : st.min + '–' + st.max} Tage lang${ln >= lo - 1 && ln ? ', nach dem letzten negativen Ovu eingegrenzt' : ''}.` });
  }
  // Ovulationstest
  starts.forEach((p, i) => {
    const pre = T.filter(x => !x.dis && x.zt < p).slice(-6), post = T.filter(x => !x.dis && x.zt >= p + 2 && x.zt <= p + 5);
    const flat = pre.length >= 3 && post.length >= 3 && post.every(x => x.v <= Math.max(...pre.map(y => y.v)));
    const weak = flat || i < starts.length - 1;
    add(p, weak ? .5 : 2); add(p + 1, weak ? 1 : 3); add(p + 2, weak ? .5 : 2);
    S.push({ k: 'Ovulationstest', es: [p, p + 2], weak, t: flat ? `Positiv an ZT ${p}, aber die Temperatur blieb danach niedrig. Zählt deshalb nur schwach.` : `Positiv an ZT ${p}. Der Eisprung folgt meist in 1–2 Tagen.` });
  });
  // Zervixschleim
  const lim = c.len ? c.len - 9 : st ? st.max - 9 : 26, fm = M.filter(x => FERTILE.includes(x.typ) && x.zt >= 6 && x.zt <= lim);
  if (fm.length) {
    const pk = fm[fm.length - 1], after = M.some(x => x.zt > pk.zt), src = pk.own ? '' : ' (aus deinem Freitext gelesen)';
    if (after) { add(pk.zt - 1, 1); add(pk.zt, 2); add(pk.zt + 1, 2); add(pk.zt + 2, 1); S.push({ k: 'Zervixschleim', es: [pk.zt, pk.zt + 1], t: `Letzter Tag mit wässrigem oder spinnbarem Schleim: ZT ${pk.zt}${src}.` }); }
    else { add(pk.zt, 1); add(pk.zt + 1, 1.5); add(pk.zt + 2, 1); S.push({ k: 'Zervixschleim', es: [pk.zt, pk.zt + 2], t: `Gerade fruchtbarer Schleim seit spätestens ZT ${pk.zt}${src}.` }); }
  }
  // Temperatur
  const b = shift(T);
  if (b && b.ok) { add(b.zt - 2, 3); add(b.zt - 1, 4); add(b.zt, 3); S.push({ k: 'Temperatur', es: [b.zt - 2, b.zt], t: `Hochlage ab ZT ${b.zt}: mindestens drei Werte über ${cm(b.base)}.` }); }
  else if (b && !c.len) { [b.zt - 2, b.zt - 1, b.zt].forEach(z => add(z, 1)); S.push({ k: 'Temperatur', es: [b.zt - 2, b.zt], t: `Anstieg ab ZT ${b.zt} über ${cm(b.base)}, erst ${b.k} von mindestens 3 Werten. Noch nicht bestätigt.` }); }
  else S.push({ k: 'Temperatur', es: null, t: T.filter(x => !x.dis).length < 9 ? 'Noch zu wenige ungestörte Werte für eine Aussage.' : 'Kein eindeutiger Anstieg erkennbar.' });

  let es = null; const zs = Object.keys(sc).map(Number);
  if (zs.length) {
    const mx = Math.max(...Object.values(sc)), pk = zs.filter(z => sc[z] === mx), ok = z => (sc[z] || 0) >= .65 * mx;
    let lo = pk[pk.length - 1], hi = lo; while (ok(lo - 1)) lo--; while (ok(hi + 1)) hi++;
    if (lo === hi) hi++;
    es = [lo, hi];
  }
  const hit = S.filter(s => s.es && !s.weak && es && s.es[0] <= es[1] && s.es[1] >= es[0]), noncal = hit.filter(s => s.k !== 'Kalender');
  const conf = !es ? 0 : b && b.ok ? 3 : noncal.length >= 2 || (noncal.length && hit.length > 1) ? 2 : noncal.length ? 1 : 0;
  const clash = !!es && S.some(s => s.es && s.k !== 'Kalender' && (s.es[1] < es[0] - 1 || s.es[0] > es[1] + 1));
  // nächste Periode als ZT des neuen Zyklus
  let next = null;
  if (!c.len && !preg) {
    if (b && b.ok) next = { lo: es[0] + 13, mid: Math.round((es[0] + es[1]) / 2) + 15, hi: es[1] + 17 };
    else if (st) next = { lo: st.min + 1, mid: st.med + 1, hi: st.max + 1 };
  }
  const maybe = es && !c.len && conf < 3 && !preg ? Math.max(es[1] + 2, cal ? cal[1] : 0) : null;
  return { es, conf, clash, S, T, base: b && b.ok ? b.base : null, bbt: b, preg, next, maybe, tzt, end,
    fert: es ? [Math.max(1, es[0] - 5), es[1]] : null, best: es ? [Math.max(1, es[0] - 2), es[1]] : null };
}
/* Einordnung eines Zyklustags: best | fert | maybe | '' */
function dayClass(e, z) {
  if (!e.es) return '';
  if (z >= e.best[0] && z <= e.best[1]) return 'best';
  if (z >= e.fert[0] && z <= e.fert[1]) return 'fert';
  if (e.maybe && z > e.es[1] && z <= e.maybe) return 'maybe';
  return '';
}
root.Core = { COLS, EXTRA, CALC, FERTILE, toN, toS, addD, isDate, parseTemp, parseCSV, readImport, toCSV, cycles, cycleOf, stats, mucus, lh, shift, estimate, dayClass, span };
})(typeof window !== 'undefined' ? window : globalThis);
