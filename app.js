(async function () {
'use strict';
const C = Core, $ = s => document.querySelector(s), view = $('#view');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => { const d = new Date(); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-'); };
const fmt = (d, o) => new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC', ...o }).format(new Date(d + 'T00:00:00Z'));
const short = d => fmt(d, { day: 'numeric', month: 'numeric' }), long = d => fmt(d, { weekday: 'short', day: 'numeric', month: 'long' });
const komma = t => t ? String(t).replace('.', ',') : '';

/* ---------- Speicher (IndexedDB) ---------- */
let db, days = {}, meta = {};
const req = r => new Promise((a, b) => { r.onsuccess = () => a(r.result); r.onerror = () => b(r.error); });
const done = t => new Promise((a, b) => { t.oncomplete = a; t.onerror = t.onabort = () => b(t.error); });
async function open() {
  const r = indexedDB.open('basali', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('days'); r.result.createObjectStore('meta'); };
  db = await req(r);
}
async function load() {
  const t = db.transaction(['days', 'meta']), a = t.objectStore('days'), m = t.objectStore('meta');
  const [k, v, mk, mv] = await Promise.all([req(a.getAllKeys()), req(a.getAll()), req(m.getAllKeys()), req(m.getAll())]);
  days = {}; k.forEach((x, i) => days[x] = v[i]); meta = {}; mk.forEach((x, i) => meta[x] = mv[i]);
}
const fail = e => { console.error(e); toast('Speichern hat nicht geklappt. Bitte Daten exportieren und die App neu öffnen.'); };
function saveDay(d) {
  const o = days[d], t = db.transaction(['days', 'meta'], 'readwrite');
  if (o && Object.keys(o).length) t.objectStore('days').put(o, d); else { delete days[d]; t.objectStore('days').delete(d); }
  meta.changed = Date.now(); t.objectStore('meta').put(meta.changed, 'changed');
  done(t).catch(fail);
}
function setMeta(k, v) { meta[k] = v; const t = db.transaction('meta', 'readwrite'); v === undefined ? t.objectStore('meta').delete(k) : t.objectStore('meta').put(v, k); return done(t).catch(fail); }
async function replaceAll(nd, undo) {
  const t = db.transaction(['days', 'meta'], 'readwrite'), s = t.objectStore('days'), m = t.objectStore('meta');
  s.clear(); for (const d in nd) s.put(nd[d], d);
  if (undo) m.put(undo, 'undo'); else m.delete('undo');
  m.put(Date.now(), 'changed'); await done(t); await load();
}
function set(d, k, v) { const o = days[d] || (days[d] = {}); v === '' || v == null ? delete o[k] : o[k] = v; saveDay(d); }

/* ---------- Zustand ---------- */
let tab = 'heute', date = today(), cycSel = null, chartDay = null, compare = false, month = null, pending = null, tErr = {}, openD = new Set(), tt;
function toast(t) { const e = $('#toast'); e.textContent = t; e.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => e.classList.remove('on'), 4000); }
const ctx = () => { const cyc = C.cycles(days); return { cyc, st: C.stats(cyc) }; };
const est = (x, c) => C.estimate(days, x.cyc, c, x.st, today());
const zd = (c, z) => C.addD(c.start, z - 1);
const range = (c, a, b) => a === b ? short(zd(c, a)) : short(zd(c, a)) + ' bis ' + short(zd(c, b));
const isBlood = o => o && ['leicht', 'mittel', 'stark'].includes(o.blutung);
const cls = (c, e, z) => isBlood(days[zd(c, z)]) || (z === 1) ? 'blood' : C.dayClass(e, z);

/* ---------- Bausteine ---------- */
const chips = (k, opts, d) => `<div class="chips">${opts.map(([v, l, s]) => `<button class="chip" data-act="chip" data-k="${k}" data-v="${v}" aria-pressed="${(days[d] || {})[k] === v}">${l}${s ? `<small>${s}</small>` : ''}</button>`).join('')}</div>`;
const JN = [['ja', 'Ja'], ['nein', 'Nein']];
const field = (l, h) => `<div class="f"><span>${l}</span>${h}</div>`;
const txt = (k, l, d, ph = '', area) => { const v = esc((days[d] || {})[k]); return `<div class="f"><label for="i-${k}">${l}</label>${area ? `<textarea id="i-${k}" data-k="${k}" placeholder="${ph}">${v}</textarea>` : `<input type="text" id="i-${k}" data-k="${k}" value="${v}" placeholder="${ph}" autocomplete="off">`}</div>`; };
const time = (k, l, d) => `<div class="f"><label for="i-${k}">${l}</label><input type="time" id="i-${k}" data-k="${k}" value="${esc((days[d] || {})[k])}"></div>`;
const det = (id, l, h) => `<details class="card" data-id="${id}" ${openD.has(id) ? 'open' : ''}><summary>${l}</summary>${h}</details>`;
const legend = extra => `<div class="legend"><span><i style="background:var(--blood)"></i>Periode</span><span><i style="background:var(--fert)"></i>fruchtbar</span><span><i style="background:var(--best)"></i>sehr fruchtbar</span><span><i style="background:var(--maybe);border:1px solid var(--fert)"></i>vielleicht noch</span>${extra || ''}</div>`;
const CONF = ['Grobe Schätzung nur aus dem Kalender', 'Gestützt auf ein Zeichen', 'Mehrere Hinweise passen zusammen', 'Temperatur-Hochlage erkannt'];

function status(e, c, z) {
  if (e.preg) return ['Positiver Schwangerschaftstest eingetragen', 'Bitte zeitnah in der Frauenarztpraxis melden, besonders bei Vorerkrankungen oder Dauermedikamenten.'];
  if (!e.es) return ['Noch keine Schätzung möglich', 'Dafür braucht es mindestens einen abgeschlossenen Zyklus oder eindeutige Zeichen.'];
  const k = C.dayClass(e, z), r = `Eisprung geschätzt: ${range(c, ...e.es)}. ${CONF[e.conf]}.`;
  if (k === 'best') return ['Sehr fruchtbare Tage', r];
  if (k === 'fert') return ['Fruchtbare Tage', r];
  if (k === 'maybe') return ['Vielleicht noch fruchtbar', r + ' Die Temperatur hat ihn noch nicht bestätigt.'];
  if (z < e.fert[0]) return [`Fruchtbare Tage ab etwa ${short(zd(c, e.fert[0]))}`, r];
  if (!c.len && e.next && z >= e.next.hi) return ['Die Periode ist noch nicht eingetragen', 'Der Zyklus dauert länger als sonst. Ein Schwangerschaftstest ist jetzt aussagekräftig.'];
  return ['Zeit nach dem geschätzten Eisprung', r + (e.next && !c.len ? ` Nächste Periode etwa ${range(c, e.next.lo, e.next.hi)}.` : '')];
}
const why = e => `<ul class="why">${e.S.map(s => `<li><b><span>${s.k}</span><span>${s.es ? C.span(...s.es) : '–'}</span></b>${esc(s.t)}</li>`).join('')}</ul>${e.clash ? '<p class="note" style="margin-top:10px">Die Zeichen widersprechen sich teilweise. Die Schätzung folgt dem Zeitraum, für den am meisten spricht.</p>' : ''}<p class="note" style="margin:10px 0 0">Vereinfachte Schätzung, keine geprüfte NFP-Auswertung und nicht zur Verhütung geeignet.</p>`;

/* ---------- Heute ---------- */
function vHeute() {
  const d = date, o = days[d] || {}, x = ctx(), c = C.cycleOf(x.cyc, d), z = c ? C.toN(d) - c.n + 1 : null, e = c && est(x, c), t = today();
  if (!Object.keys(days).length && !meta.started) return `<h1>Willkommen bei Basali</h1><div class="card"><p>Dein Zyklustagebuch. Alle Einträge bleiben auf diesem Handy.</p><button class="btn" data-act="pick">Bisherige Daten importieren</button><button class="btn sec" data-act="start">Ohne Import starten</button></div><input type="file" id="file" hidden>`;
  let h = `<div class="datebar"><button data-act="day" data-v="-1" aria-label="Tag zurück">‹</button><label>${d === t ? 'Heute, ' : ''}${long(d)}<input type="date" id="dp" value="${d}" max="${t}" aria-label="Datum wählen"></label><button data-act="day" data-v="1" aria-label="Tag vor" ${d >= t ? 'disabled' : ''}>›</button></div>`;
  if (c) {
    const [a, b] = status(e, c, z), n = c.len || Math.max(e.tzt, x.st ? x.st.med : 28);
    h += `<div class="hero"><div class="zt"><b>${z}</b><span>Zyklustag</span></div><div><strong>${a}</strong><p>${b}</p></div></div><div class="band">${Array.from({ length: n }, (_, i) => `<button data-act="go" data-v="${zd(c, i + 1)}" ${zd(c, i + 1) > t ? 'disabled' : ''} class="${cls(c, e, i + 1)} ${i + 1 === z ? 'sel' : ''}" aria-label="Zyklustag ${i + 1}"></button>`).join('')}</div>${legend()}`;
  } else h += `<div class="hint">Trage den ersten Tag deiner letzten Periode ein. Danach zählt die App die Zyklustage.</div>`;
  const last = meta.exported || 0;
  if (d === t && Object.keys(days).length && (meta.changed || 0) > last && Date.now() - (last || meta.first || Date.now()) > 7 * 864e5) h += `<div class="hint">Deine letzte Sicherung ist über eine Woche her. <button data-act="tab" data-v="daten">Jetzt sichern</button></div>`;

  h += `<section class="card"><h2>Basaltemperatur</h2><div class="temp"><div class="f"><label for="i-t">Wert in °C</label><input type="text" inputmode="decimal" id="i-t" data-temp="temperatur_c" value="${esc(tErr.temperatur_c ?? komma(o.temperatur_c))}" placeholder="36,50" autocomplete="off"></div>${time('messzeit', 'Uhrzeit', d)}</div><div id="e-temperatur_c">${tMsg('temperatur_c', o)}</div>
  ${field('Gemessen', chips('messort', [['oral', 'Oral'], ['vaginal', 'Vaginal'], ['rektal', 'Rektal']], d))}${o.messort && !['oral', 'vaginal', 'rektal'].includes(o.messort) ? `<p class="note">Bisher notiert: ${esc(o.messort)}</p>` : ''}
  ${field('War die Messung gestört?', chips('temperatur_gestoert', [['ja', 'Ja, nicht mitzählen'], ['nein', 'Nein']], d))}
  ${txt('stoerfaktor', 'Was war anders?', d, 'z. B. um 4 Uhr wach, Glühwein')}${txt('schlaf', 'Schlaf', d, 'z. B. tief geschlafen')}
  ${field('Alkohol am Vortag', chips('alkohol_vortag', JN, d))}${o.alkohol_vortag === 'ja' ? txt('alkohol_vortag_details', 'Was und wie viel?', d) : ''}</section>`;
  h += `<section class="card"><h2>Zervixschleim</h2>${field('Fruchtbarste Beobachtung des Tages', chips('schleim_typ', [['trocken', 'Trocken'], ['feucht', 'Feucht'], ['cremig', 'Cremig', 'weißlich, wie Lotion'], ['waessrig', 'Wässrig', 'flüssig, rutschig'], ['spinnbar', 'Spinnbar', 'klar, dehnbar']], d))}${txt('zervixschleim', 'In deinen Worten', d)}</section>`;
  const cb = (v, l, s) => `<button class="chip" data-act="ovu" data-v="${v}" aria-pressed="${o.ovu_anzeige === v || (!o.ovu_anzeige && ({ kreis: 'negativ', stehend: 'positiv' })[v] === o.ovulationstest && !!o.ovulationstest)}">${l}<small>${s}</small></button>`;
  h += `<section class="card"><h2>Ovulationstest</h2>${field('Anzeige auf dem Clearblue', `<div class="chips">${cb('kreis', 'Leerer Kreis', 'geringe Fruchtbarkeit')}${cb('blinkend', 'Smiley blinkt', 'hohe Fruchtbarkeit')}${cb('stehend', 'Smiley steht', 'maximale Fruchtbarkeit')}${cb('fehler', 'Fehler', 'zählt nicht als Test')}</div>`)}<p class="note">Der stehende Smiley bleibt 48 Stunden sichtbar. Trag ihn nur am Testtag ein.</p>${txt('ovulationstest_details', 'Uhrzeit, weitere Tests', d)}</section>`;
  const sug = isBlood(o) && o.periodenbeginn !== 'ja' && (!c || z > 18);
  h += `<section class="card"><h2>Blutung</h2>${field('Stärke', chips('blutung', [['keine', 'Keine'], ['schmier', 'Schmierblutung'], ['leicht', 'Leicht'], ['mittel', 'Mittel'], ['stark', 'Stark']], d))}${sug ? '<div class="hint">Ist heute der erste Tag deiner Periode? Dann unten antippen.</div>' : ''}<button class="chip" data-act="start1" aria-pressed="${o.periodenbeginn === 'ja'}">Erster Tag der Periode<small>startet einen neuen Zyklus</small></button></section>`;
  h += `<section class="card"><h2>Herzchen-Date</h2>${field('Sex oder Versuch', chips('geschlechtsverkehr', JN, d))}${o.geschlechtsverkehr === 'ja' || o.samenerguss ? field('Samenerguss', chips('samenerguss', JN, d)) : ''}${o.samenerguss === 'ja' || o.samenerguss_vaginal_direkt ? field('Direkt vaginal', chips('samenerguss_vaginal_direkt', JN, d)) : ''}${field('Heiminsemination', chips('heiminsemination', JN, d))}${o.heiminsemination === 'ja' ? txt('hi_methode', 'Wie und wann?', d) : ''}</section>`;
  const sy = ['Unterleibsziehen', 'Mittelschmerz', 'Brüste empfindlich', 'Blähbauch', 'Krämpfe', 'Kopfschmerzen', 'Müde', 'Gestresst'], has = (o.symptome || '').split(';').map(s => s.trim());
  h += `<section class="card"><h2>Körper und Notizen</h2><div class="f"><div class="chips">${sy.map(s => `<button class="chip" data-act="sym" data-v="${s}" aria-pressed="${has.includes(s)}">${s}</button>`).join('')}</div></div>${txt('symptome', 'Symptome', d, '', 1)}${txt('notiz', 'Notiz', d, '', 1)}</section>`;
  h += det('mehr', 'Weitere Angaben', `${field('Schwangerschaftstest', chips('schwangerschaftstest', [['negativ', 'Negativ'], ['positiv', 'Positiv']], d))}${field('Alkohol an diesem Tag', chips('alkohol_am_tag', JN, d))}${txt('alkohol_am_tag_details', 'Was und wie viel?', d)}${txt('medikamente', 'Medikamente', d)}${txt('sport', 'Sport, Sauna', d)}${txt('koerperbefinden', 'Allgemeines Befinden', d)}${txt('garmin', 'Garmin', d)}<div class="temp"><div class="f"><label for="i-t2">Zweite Messung</label><input type="text" inputmode="decimal" id="i-t2" data-temp="temperatur_zweitmessung_c" value="${esc(tErr.temperatur_zweitmessung_c ?? komma(o.temperatur_zweitmessung_c))}" autocomplete="off"></div>${time('messzeit_zweitmessung', 'Uhrzeit', d)}</div><div id="e-temperatur_zweitmessung_c">${tMsg('temperatur_zweitmessung_c', o)}</div>${txt('zweitmessung_details', 'Grund der zweiten Messung', d)}`);
  if (o.originalwortlaut || o.unsicher_grund) h += det('orig', 'Aus dem ChatGPT-Verlauf', `${o.originalwortlaut ? `<p>${esc(o.originalwortlaut)}</p>` : ''}${o.unsicher === 'ja' && o.unsicher_grund ? `<p class="note">Unsicher: ${esc(o.unsicher_grund)}</p>` : ''}`);
  if (e) h += det('why', 'So kommt die Schätzung zustande', why(e));
  if (o.temperatur_c) { const m = [['messzeit', 'Messzeit'], ['schlaf', 'Schlaf'], ['schleim_typ', 'Zervixschleim']].filter(([k]) => !o[k]).map(a => a[1]); if (m.length) h += `<p class="note">Noch offen, wenn du magst: ${m.join(', ')}.</p>`; }
  return h;
}
function tMsg(k, o) {
  if (tErr[k] != null) return '<p class="err">Noch nicht gespeichert. Bitte im Format 36,52 eingeben.</p>';
  return o[k] && (+o[k] < 35.5 || +o[k] > 38) ? '<p class="err">Ungewöhnlicher Wert. Stimmt er?</p>' : '';
}

/* ---------- Kurve ---------- */
const SW = 22, TOP = 14, PH = 210;
function vKurve() {
  const x = ctx(); if (!x.cyc.length) return '<h1>Kurve</h1><div class="card"><p>Sobald ein Zyklusbeginn eingetragen ist, siehst du hier deine Temperaturkurve.</p></div>';
  if (cycSel === null || cycSel >= x.cyc.length) cycSel = x.cyc.length - 1;
  const c = x.cyc[cycSel], e = est(x, c), prev = compare && cycSel ? est(x, x.cyc[cycSel - 1]) : null, N = c.len || Math.max(e.tzt, x.st ? x.st.med : 28);
  const all = [...e.T, ...(prev ? prev.T : [])].map(t => t.v), lo = Math.min(3610, ...all) - 5, hi = Math.max(3690, ...all) + 5;
  const X = z => (z - .5) * SW, Y = v => TOP + (hi - v) / (hi - lo) * PH, W = N * SW, B = TOP + PH, H = B + 100;
  let g = '';
  for (let z = 1; z <= N; z++) { const k = C.dayClass(e, z); if (k) g += `<rect x="${(z - 1) * SW}" y="${TOP}" width="${SW}" height="${PH}" fill="var(--${k})" opacity="${k === 'best' ? .28 : .4}"/>`; }
  let ax = ''; for (let v = Math.ceil(lo / 20) * 20; v <= hi; v += 20) { g += `<line x1="0" x2="${W}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"/>`; ax += `<text x="36" y="${Y(v) + 4}" text-anchor="end">${(v / 100).toFixed(1).replace('.', ',')}</text>`; }
  if (e.base) g += `<line x1="0" x2="${W}" y1="${Y(e.base)}" y2="${Y(e.base)}" stroke="var(--acc)" stroke-dasharray="5 4"/>`;
  const line = (T, col, w) => T.map((t, i) => { const n = T[i + 1]; return n && n.zt === t.zt + 1 && n.zt <= N ? `<line x1="${X(t.zt)}" y1="${Y(t.v)}" x2="${X(n.zt)}" y2="${Y(n.v)}" stroke="${col}" stroke-width="${w}" ${t.dis || n.dis ? 'stroke-dasharray="3 4" opacity=".6"' : ''}/>` : ''; }).join('');
  if (prev) g += `<g opacity=".55">${line(prev.T, 'var(--mut)', 2)}${prev.T.filter(t => t.zt <= N).map(t => `<circle cx="${X(t.zt)}" cy="${Y(t.v)}" r="2.5" fill="var(--mut)"/>`).join('')}</g>`;
  g += line(e.T, 'var(--ink)', 2) + e.T.map(t => `<circle cx="${X(t.zt)}" cy="${Y(t.v)}" r="4.5" fill="${t.dis ? 'var(--card)' : 'var(--ink)'}" stroke="var(--ink)" stroke-width="2"/>`).join('');
  const MH = { trocken: 3, feucht: 6, cremig: 9, waessrig: 14, spinnbar: 18 };
  for (let z = 1; z <= N; z++) {
    const o = days[zd(c, z)] || {}, m = C.mucus(o), l = C.lh(o), bh = { schmier: 4, leicht: 8, mittel: 13, stark: 18 }[o.blutung];
    if (bh) g += `<rect x="${X(z) - 6}" y="${B + 38 - bh}" width="12" height="${bh}" rx="2" fill="var(--blood)"/>`;
    if (m && m.typ) g += `<rect x="${X(z) - 6}" y="${B + 58 - MH[m.typ]}" width="12" height="${MH[m.typ]}" rx="2" fill="var(--${C.FERTILE.includes(m.typ) ? 'best' : 'fert'})"/>`;
    if (l) g += `<circle cx="${X(z)}" cy="${B + 69}" r="5" fill="${l === 'pos' ? 'var(--ovu)' : 'none'}" stroke="var(--ovu)" stroke-width="1.8" ${l === 'high' ? 'stroke-dasharray="2 2"' : ''}/>`;
    if (o.geschlechtsverkehr === 'ja' || o.heiminsemination === 'ja') g += `<text x="${X(z)}" y="${B + 91}" text-anchor="middle" style="font-size:13px;fill:var(--blood)">${o.heiminsemination === 'ja' ? '♥' : '♡'}</text>`;
    if (chartDay === zd(c, z)) g += `<rect x="${(z - 1) * SW + 1}" y="1" width="${SW - 2}" height="${H - 2}" fill="none" stroke="var(--acc)" stroke-width="2" rx="5"/>`;
    g += `<text x="${X(z)}" y="${B + 15}" text-anchor="middle" ${z === e.tzt && !c.len ? 'style="font-weight:700;fill:var(--ink)"' : ''}>${z}</text>`;
    if (zd(c, z) <= today()) g += `<rect data-act="cday" data-v="${zd(c, z)}" x="${(z - 1) * SW}" y="0" width="${SW}" height="${H}" fill="transparent"/>`;
  }
  const o = chartDay && days[chartDay];
  let h = `<div class="row"><button data-act="cyc" data-v="-1" aria-label="Voriger Zyklus" ${cycSel ? '' : 'disabled'}>‹</button><h1 style="text-align:center;margin:0">Zyklus ab ${fmt(c.start, { day: 'numeric', month: 'short' })}<br><span class="note">${c.len ? c.len + ' Tage' : 'läuft, Tag ' + e.tzt}</span></h1><button data-act="cyc" data-v="1" aria-label="Nächster Zyklus" ${cycSel < x.cyc.length - 1 ? '' : 'disabled'}>›</button></div>
  <section class="card" style="margin-top:10px"><div class="chart"><svg width="58" height="${H}" aria-hidden="true">${ax}<text x="2" y="${B + 35}">Blutung</text><text x="2" y="${B + 55}">Schleim</text><text x="2" y="${B + 73}">Ovu</text><text x="2" y="${B + 91}">Date</text></svg><div class="sc" id="sc"><svg width="${W}" height="${H}" role="img" aria-label="Temperaturkurve mit ${e.T.length} Werten">${g}</svg></div></div>
  <div class="legend" style="margin-bottom:0"><span>● Messwert</span><span>○ gestört, zählt nicht</span><span>♥ mit HI</span><span>♡ ohne HI</span>${e.base ? '<span>┄ Hilfslinie</span>' : ''}</div></section>`;
  if (chartDay && C.cycleOf(x.cyc, chartDay) === c) h += `<section class="card"><h2>${long(chartDay)}</h2><p>${o ? [o.temperatur_c && komma(o.temperatur_c) + ' °C' + (o.messzeit ? ' um ' + esc(o.messzeit) : ''), o.stoerfaktor && esc(o.stoerfaktor), o.zervixschleim && 'Schleim: ' + esc(o.zervixschleim), o.symptome && esc(o.symptome)].filter(Boolean).join('<br>') || 'Eintrag ohne Messwert' : 'Kein Eintrag'}</p><button class="btn sec" data-act="go" data-v="${chartDay}">Tag öffnen</button></section>`;
  const u = e.T.filter(t => !t.dis).map(t => t.v).sort((a, b) => a - b), med = u[u.length >> 1];
  const odd = e.T.filter(t => !t.dis && t.zt > 5 && t.v >= med + 15 && (!e.bbt || t.zt < e.bbt.zt) && (days[zd(c, t.zt)].stoerfaktor) && days[zd(c, t.zt)].temperatur_gestoert !== 'nein');
  if (u.length > 5) odd.forEach(t => { const d = zd(c, t.zt); h += `<div class="hint"><b>${komma((t.v / 100).toFixed(2))} °C am ${short(d)}</b> liegt über deinen übrigen Werten, notiert ist: ${esc(days[d].stoerfaktor)}. Der Wert zählt mit und kann einen Anstieg verdecken.<br><button data-act="dis" data-d="${d}" data-v="ja">Als gestört markieren</button> &nbsp; <button data-act="dis" data-d="${d}" data-v="nein">Wert ist in Ordnung</button></div>`; });
  if (cycSel) h += `<button class="btn sec" data-act="cmp" aria-pressed="${compare}">${compare ? 'Vergleich ausblenden' : 'Mit vorigem Zyklus vergleichen'}</button>`;
  h += `<section class="card"><h2>${e.es ? 'Eisprung geschätzt: ' + range(c, ...e.es) : 'Eisprung nicht bestimmbar'}</h2>${e.es ? `<p class="note">${C.span(...e.es)}. ${CONF[e.conf]}.</p>` : ''}${why(e)}</section>`;
  return h;
}

/* ---------- Kalender ---------- */
function vKalender() {
  const x = ctx(), t = today(); month = month || t.slice(0, 7);
  const f = month + '-01', n0 = C.toN(f), wd = (new Date(f + 'T00:00:00Z').getUTCDay() + 6) % 7, [y, m] = month.split('-').map(Number), len = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const E = x.cyc.map(c => est(x, c)), L = x.cyc[x.cyc.length - 1], el = E[E.length - 1], fc = {};
  if (L && el.next && x.st) { let s = L.n + el.next.mid - 1; for (let i = 0; i < 6; i++, s += x.st.med) { for (let k = 0; k < 5; k++) fc[s + k] = 'pblood'; const a = x.st.min - 14, b = x.st.max - 13; for (let z = Math.max(6, a - 5); z <= b; z++) fc[s + z - 1] = (z >= a - 2 ? 'best' : 'fert') + ' plan'; } }
  let g = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map(s => `<span>${s}</span>`).join('') + '<i></i>'.repeat(wd);
  for (let i = 0; i < len; i++) {
    const d = C.toS(n0 + i), c = C.cycleOf(x.cyc, d), o = days[d] || {}; let k = '';
    if (c) { const z = n0 + i - c.n + 1; k = cls(c, E[c.i], z); if (c === L && fc[n0 + i] && d > t) k = fc[n0 + i]; }
    const mk = (o.geschlechtsverkehr === 'ja' || o.heiminsemination === 'ja' ? (o.heiminsemination === 'ja' ? '♥' : '♡') : '') + (C.lh(o) === 'pos' ? '☺' : '');
    g += `<button class="${k} ${d === t ? 'today' : ''} ${d > t ? 'off' : ''}" ${d > t ? 'disabled' : `data-act="go" data-v="${d}"`} aria-label="${long(d)}">${i + 1}<em>${mk}</em></button>`;
  }
  let h = `<div class="row"><button data-act="mon" data-v="-1" aria-label="Voriger Monat">‹</button><h1 style="margin:0">${fmt(f, { month: 'long', year: 'numeric' })}</h1><button data-act="mon" data-v="1" aria-label="Nächster Monat">›</button></div><section class="card" style="margin-top:10px"><div class="cal">${g}</div>${legend('<span>┄ Vorhersage</span><span>☺ Ovu positiv</span>')}`;
  if (el && el.next) h += `<p class="note" style="margin:0">Nächste Periode etwa ${range(L, el.next.lo, el.next.hi)}. Schwangerschaftstest sinnvoll ab etwa ${short(zd(L, Math.max(el.next.mid, el.es ? el.es[1] + 14 : 0)))}.</p>`;
  h += '</section>';
  if (x.cyc.length) h += `<section class="card"><h2>Alle Zyklen</h2><table><thead><tr><th>Beginn</th><th>Länge</th><th>Eisprung*</th><th>Dates</th><th>HI</th></tr></thead><tbody>${x.cyc.map((c, i) => { const e = E[i]; let s = 0, hi = 0; for (let z = 1; z <= e.end; z++) { const o = days[zd(c, z)] || {}; if (o.geschlechtsverkehr === 'ja') s++; if (o.heiminsemination === 'ja') hi++; } return `<tr><td><button data-act="showc" data-v="${i}">${fmt(c.start, { day: 'numeric', month: 'short', year: '2-digit' })}</button></td><td>${c.len || 'läuft'}</td><td>${e.es ? C.span(...e.es) : '–'}</td><td>${s || '–'}</td><td>${hi || '–'}</td></tr>`; }).reverse().join('')}</tbody></table><p class="note" style="margin:10px 0 0">* Schätzung. Ohne Messwerte nur aus der Zykluslänge zurückgerechnet.${x.st ? ` Im Mittel ${x.st.med} Tage, ${x.st.min} bis ${x.st.max}.` : ''}</p></section>`;
  return h;
}

/* ---------- Daten ---------- */
function vDaten() {
  const n = Object.keys(days).length, w = v => v ? new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'short' }).format(v) : 'noch nie';
  let h = '<h1>Daten</h1><input type="file" id="file" hidden>';
  if (pending) {
    const k = Object.keys(pending.days).sort(), neu = k.filter(d => !days[d]).length, both = k.filter(d => days[d]), diff = both.filter(d => JSON.stringify(sorted(days[d])) !== JSON.stringify(sorted(pending.days[d]))).length;
    h += `<section class="card"><h2>Import prüfen</h2><p>${k.length} Tage mit Einträgen, ${fmt(k[0], { dateStyle: 'medium' })} bis ${fmt(k[k.length - 1], { dateStyle: 'medium' })}.<br>${neu} neue Tage, ${diff} abweichende Tage.</p>${pending.warn.length ? `<div class="hint">${pending.warn.slice(0, 20).map(esc).join('<br>')}${pending.warn.length > 20 ? `<br>und ${pending.warn.length - 20} weitere` : ''}</div>` : ''}
    ${n ? `<button class="btn" data-act="imp" data-v="merge">Zusammenführen</button><p class="note">Bei Abweichungen gilt der Wert aus der Datei. Alles andere bleibt.</p><button class="btn sec" data-act="imp" data-v="replace">Alles ersetzen</button><p class="note">Danach sind nur noch die Daten aus der Datei da.</p>` : '<button class="btn" data-act="imp" data-v="replace">Importieren</button>'}<button class="btn sec" data-act="impx">Abbrechen</button></section>`;
    return h;
  }
  const file = typeof File === 'function' && navigator.canShare && navigator.canShare({ files: [new File(['x'], 'x.csv', { type: 'text/csv' })] });
  h += `<section class="card"><h2>Sichern</h2><p>${n} Tage mit Einträgen. Letzter Export: ${w(meta.exported)}.</p>${file ? '<button class="btn" data-act="share">Teilen oder in Drive ablegen</button>' : ''}<button class="btn ${file ? 'sec' : ''}" data-act="export">Datei herunterladen</button><p class="note" style="margin:0">Die CSV-Datei enthält alles, unverschlüsselt. Löschst du die Browserdaten oder verlierst das Handy, ist sie deine einzige Kopie.</p></section>
  <section class="card"><h2>Importieren</h2><button class="btn sec" data-act="pick">Datei auswählen</button>${meta.undo ? '<button class="btn sec" data-act="undo">Letzten Import rückgängig machen</button><p class="note">Setzt alles auf den Stand vor dem Import zurück, auch spätere Einträge.</p>' : ''}</section>
  ${det('move', 'Neues Handy einrichten', '<ol style="padding-left:20px;margin:0"><li>Auf dem alten Handy die Datei teilen oder herunterladen.</li><li>Auf dem neuen Handy die Webadresse der App in Chrome öffnen und installieren.</li><li>Dort unter Daten die Datei importieren.</li><li>Kurz prüfen, ob die Anzahl der Tage gleich ist. Erst dann das alte Handy zurücksetzen.</li></ol>')}
  ${det('info', 'Wie die App schätzt', '<p>Vier Hinweise werden gewichtet: Temperatur am stärksten, dann Ovulationstest, Zervixschleim und Kalender. Angezeigt wird der Zeitraum, für den am meisten spricht.</p><p>Temperatur: Ein Anstieg gilt als erkannt, wenn drei Werte über den sechs vorherigen liegen und der dritte mindestens 0,2 °C höher ist, oder wenn ein vierter Wert folgt. Gestörte Werte zählen nicht.</p><p>Fruchtbar sind die fünf Tage vor dem geschätzten Eisprung und dieser selbst.</p><p style="margin:0">Das ist keine Diagnose, keine geprüfte NFP-Auswertung und kein Verhütungsmittel.</p>')}
  <section class="card"><h2>Speicher auf diesem Handy</h2><p>${meta.persist ? 'Dauerhaft geschützt: Der Browser räumt die Daten nicht von selbst weg.' : 'Der Browser hat dauerhaften Speicher noch nicht zugesagt. Installiere die App auf dem Startbildschirm und sichere regelmäßig.'}</p><button class="btn danger" data-act="wipe" style="margin:0">Alle Daten löschen</button></section>`;
  return h;
}
const sorted = o => Object.keys(o).sort().map(k => [k, o[k]]);
const fname = () => `basali_${today()}.csv`;
async function exported() { await setMeta('exported', Date.now()); render(); }
async function doImport(mode) {
  const old = structuredClone(days), nd = mode === 'merge' ? structuredClone(days) : {};
  for (const d in pending.days) nd[d] = { ...(nd[d] || {}), ...pending.days[d] };
  await replaceAll(nd, Object.keys(old).length ? old : null); if (!meta.first) await setMeta('first', Date.now());
  pending = null; tab = 'heute'; date = today(); cycSel = null; month = null; persist(); render(); toast(`${Object.keys(days).length} Tage gespeichert.`);
}
async function persist() { try { const p = navigator.storage && (await navigator.storage.persisted() || await navigator.storage.persist()); if (!!p !== !!meta.persist) await setMeta('persist', !!p); } catch (e) { } }

/* ---------- Anzeige und Ereignisse ---------- */
const ICON = { heute: '<path d="M5 4h14v16H5zM8.500 12l2.500 2.500 4.500-5"/>', kurve: '<path d="M3 16l4-3 3 2 4-8 3 2 4-4M3 21h18"/>', kalender: '<path d="M4 6h16v14H4zM4 10.500h16M8 3.500v4M16 3.500v4"/>', daten: '<path d="M12 3v11M8 10.500l4 4 4-4M4 17v3.500h16V17"/>' };
function render(top) {
  view.innerHTML = ({ heute: vHeute, kurve: vKurve, kalender: vKalender, daten: vDaten })[tab]().replace(/(\d\.)\.(?!\d)/g, '$1');
  $('#nav').innerHTML = [['heute', 'Eintragen'], ['kurve', 'Kurve'], ['kalender', 'Kalender'], ['daten', 'Daten']].map(([k, l]) => `<button data-act="tab" data-v="${k}" ${tab === k ? 'aria-current="page"' : ''}><svg viewBox="0 0 24 24" aria-hidden="true">${ICON[k]}</svg>${l}</button>`).join('');
  if (top) scrollTo(0, 0);
}
function scrollChart() { const s = $('#sc'), x = ctx(), c = x.cyc[cycSel]; if (s && c && !c.len) s.scrollLeft = (C.toN(today()) - c.n + 3) * SW - s.clientWidth; }
const goDay = d => { date = d > today() ? today() : d; tErr = {}; tab = 'heute'; render(1); };
const A = {
  tab: v => { tab = v; tErr = {}; if (v === 'heute') date = today(); if (v === 'kurve') { cycSel = null; chartDay = null; } if (v === 'kalender') month = null; pending = null; render(1); scrollChart(); },
  day: v => goDay(C.addD(date, +v)), go: goDay,
  chip: (v, b) => { const k = b.dataset.k, was = (days[date] || {})[k] === v; set(date, k, was ? '' : v); render(); },
  ovu: v => { const o = days[date] || {}, was = o.ovu_anzeige === v || (!o.ovu_anzeige && o.ovulationstest === { kreis: 'negativ', stehend: 'positiv' }[v] && o.ovulationstest); set(date, 'ovu_anzeige', was ? '' : v); set(date, 'ovulationstest', was ? '' : { kreis: 'negativ', stehend: 'positiv' }[v] || ''); render(); },
  sym: v => { const l = ((days[date] || {}).symptome || '').split(';').map(s => s.trim()).filter(Boolean), i = l.indexOf(v); i < 0 ? l.push(v) : l.splice(i, 1); set(date, 'symptome', l.join('; ')); render(); },
  start1: () => {
    if ((days[date] || {}).periodenbeginn === 'ja') { if (!confirm('Zyklusbeginn an diesem Tag entfernen?')) return; set(date, 'periodenbeginn', ''); return render(); }
    const s = C.cycles(days).find(c => Math.abs(c.n - C.toN(date)) < 18);
    if (s && !confirm(`Am ${short(s.start)} beginnt schon ein Zyklus. Trotzdem hier einen weiteren Beginn eintragen?`)) return;
    set(date, 'periodenbeginn', 'ja'); if (!meta.first) setMeta('first', Date.now()); render();
  },
  cyc: v => { cycSel += +v; chartDay = null; render(); scrollChart(); }, showc: v => { tab = 'kurve'; cycSel = +v; chartDay = null; render(1); scrollChart(); },
  cday: v => { chartDay = v; keep(render); }, cmp: () => { compare = !compare; keep(render); }, dis: (v, b) => { set(b.dataset.d, 'temperatur_gestoert', v); keep(render); },
  mon: v => { const [y, m] = month.split('-').map(Number); month = new Date(Date.UTC(y, m - 1 + +v, 1)).toISOString().slice(0, 7); render(); },
  start: async () => { await setMeta('started', 1); await setMeta('first', Date.now()); persist(); render(1); },
  pick: () => $('#file').click(), imp: v => { if (v === 'replace' && Object.keys(days).length && !confirm('Alle Einträge auf diesem Handy durch die Datei ersetzen?')) return; doImport(v).catch(fail); }, impx: () => { pending = null; render(1); },
  export: () => { if (!Object.keys(days).length) return toast('Es gibt noch nichts zu exportieren.'); const a = document.createElement('a'), u = URL.createObjectURL(new Blob([C.toCSV(days)], { type: 'text/csv;charset=utf-8' })); a.href = u; a.download = fname(); a.click(); setTimeout(() => URL.revokeObjectURL(u), 6e4); toast('Datei erstellt. Sie liegt unter Downloads.'); exported(); },
  share: async () => { if (!Object.keys(days).length) return toast('Es gibt noch nichts zu exportieren.'); try { await navigator.share({ files: [new File([C.toCSV(days)], fname(), { type: 'text/csv' })] }); exported(); } catch (e) { if (e.name !== 'AbortError') toast('Teilen hat nicht geklappt. Lade die Datei stattdessen herunter.'); } },
  undo: async () => { if (!confirm('Auf den Stand vor dem letzten Import zurücksetzen?')) return; await replaceAll(meta.undo).catch(fail); render(1); toast('Import rückgängig gemacht.'); },
  wipe: async () => { if (!confirm('Wirklich alle Einträge auf diesem Handy löschen? Das lässt sich nicht rückgängig machen.')) return; const t = db.transaction(['days', 'meta'], 'readwrite'); t.objectStore('days').clear(); t.objectStore('meta').clear(); await done(t).catch(fail); await load(); tab = 'heute'; render(1); }
};
function keep(f) { const s = $('#sc'), l = s ? s.scrollLeft : 0; f(); if ($('#sc')) $('#sc').scrollLeft = l; }
document.addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (b && !b.disabled) A[b.dataset.act](b.dataset.v, b); });
document.addEventListener('input', e => {
  const i = e.target, k = i.dataset.k, tk = i.dataset.temp;
  if (k) { set(date, k, i.value.trim() === '' ? '' : i.value); if (k === 'symptome') document.querySelectorAll('[data-act=sym]').forEach(b => b.setAttribute('aria-pressed', i.value.split(';').map(s => s.trim()).includes(b.dataset.v))); }
  else if (tk) { const t = i.value.trim(), v = t ? C.parseTemp(t) : ''; if (v !== null && (t === '' || /^\d{2}[.,]\d{2}|^\d{4}/.test(t))) { delete tErr[tk]; set(date, tk, v); $('#e-' + tk).innerHTML = tMsg(tk, days[date] || {}); } }
});
document.addEventListener('change', async e => {
  const i = e.target, tk = i.dataset.temp;
  if (i.id === 'dp') return i.value && goDay(i.value);
  if (tk) { const t = i.value.trim(), v = t ? C.parseTemp(t) : ''; if (v === null) tErr[tk] = i.value; else { delete tErr[tk]; set(date, tk, v); i.value = komma(v); } $('#e-' + tk).innerHTML = tMsg(tk, days[date] || {}); }
  if (i.id === 'file' && i.files[0]) { try { if (i.files[0].size > 2e7) throw Error('Die Datei ist zu groß.'); pending = C.readImport(await i.files[0].text()); tab = 'daten'; render(1); } catch (x) { toast(x.message); } i.value = ''; }
});
document.addEventListener('toggle', e => { const id = e.target.dataset && e.target.dataset.id; if (id) e.target.open ? openD.add(id) : openD.delete(id); }, true);
let seen = today();
document.addEventListener('visibilitychange', () => { if (document.hidden) return; const t = today(); if (t !== seen) { if (date === seen) date = t; seen = t; tErr = {}; render(); } });

try { await open(); await load(); } catch (e) { console.error(e); view.innerHTML = '<div class="card"><h2>Speicher nicht verfügbar</h2><p>Bitte öffne die App über ihre Webadresse in Chrome und nicht im Inkognito-Modus.</p></div>'; return; }
render(); persist();
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(console.error);
})();
