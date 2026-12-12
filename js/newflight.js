/* NextFlight 4.4 — "Where are we flying?": new-flight flow in the ride-hailing style.
   Route screen → flight details → route preview on the home map → "Confirming your flight…" → the app opens on the ticket.
   The flight is saved by the app's own form (NextPAX or NextFreight), run in a hidden frame: same checks, same data as before. */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const pad = (n) => String(n).padStart(2, '0');
  const MOD = { pax: 'pax', cargo: 'freight' };
  const PLANE = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M21 16v-2l-8-5V3.5c0-.83-.67-1.5-1.5-1.5S10 2.67 10 3.5V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5z"/></svg>';
  const BOX = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M3 7.5 12 3l9 4.5v9L12 21l-9-4.5z"/><path d="M3 7.5 12 12l9-4.5M12 12v9"/></svg>';
  const X = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  const BACK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>';
  const SWAP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 4v16M3 8l4-4 4 4M17 20V4M13 16l4 4 4-4"/></svg>';
  const PIN = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a7 7 0 0 0-7 7c0 5 7 13 7 13s7-8 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6a2.5 2.5 0 0 1 0 5.5z"/></svg>';
  const CLOCK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';

  /* ---------- data read from the apps themselves ---------- */
  let APS = null;
  function airports() {
    if (APS) return APS; APS = [];
    try { const m = /const APT_RAW = (\[[\s\S]*?\]);\n/.exec(MODS.pax) || /const APT_RAW = (\[[\s\S]*?\]);\n/.exec(MODS.freight); if (m) APS = JSON.parse(m[1]).map((a) => ({ iata: a[0] || '', icao: a[1] || '', name: String(a[2] || ''), cc: a[3] || '', city: String(a[2] || '').split(/[,(]/)[0].trim() })); } catch (e) {}
    return APS;
  }
  const byCode = (c) => { c = String(c || '').toUpperCase(); return c ? airports().find((a) => a.iata === c || a.icao === c) : null; };
  const AL = {};
  function airlines(kind) {
    if (AL[kind]) return AL[kind]; const src = MODS[MOD[kind]], o = { groups: [], by: {}, def: kind === 'cargo' ? 'SkyFreight' : 'SkyExpress' };
    try { const m = /const AIRLINES = (\[[\s\S]*?\]);\s*\n(?=[\s\S]{0,40}const CO_BY)/.exec(src); if (m) o.groups = new Function('return ' + m[1])(); } catch (e) {}
    o.groups.forEach((g) => g[1].forEach((a) => { o.by[a[0]] = { id: a[0], name: a[1], c1: a[2], c2: a[3] }; }));
    const d = /const CO_DEFAULT = '([^']*)'/.exec(src); if (d) o.def = d[1];
    return (AL[kind] = o);
  }
  let CARGO = null;
  function cargoTypes() {
    if (CARGO) return CARGO; CARGO = [];
    const m = /<select id="fCargo">([\s\S]*?)<\/select>/.exec(MODS.freight || ''); if (m) CARGO = [...m[1].matchAll(/<option[^>]*>([^<]*)<\/option>/g)].map((x) => x[1]).filter((t) => t && t !== '—');
    return CARGO;
  }
  function recentAirports() {
    const seen = new Set(), out = [];
    const fl = (store().flights || []).slice().sort((a, b) => String(b.depAt).localeCompare(String(a.depAt)));
    fl.forEach((f) => [[f.to, f.toCity], [f.from, f.fromCity]].forEach(([c, city]) => { c = String(c || '').toUpperCase(); if (c && !seen.has(c)) { seen.add(c); const a = byCode(c); out.push({ code: c, city: city || (a ? a.city : ''), sub: a ? a.name : '' }); } }));
    return out.slice(0, 6);
  }

  /* ---------- state ---------- */
  let S = null;
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  function fresh(kind) {
    return { kind: kind === 'cargo' ? 'cargo' : 'pax', from: '', fromCity: '', to: '', toCity: '', no: '', co: '', coName: '', coTouched: false, date: today(), dep: '', arr: '', arrAuto: true,
      ac: '', reg: '', gate: '', term: '', board: '', pax: '', seat: '', cabin: '', group: '', cargo: '', notes: '', active: 'from', more: false };
  }
  const dist = () => (S.from && S.to ? Math.round(distNm(S.from, S.to)) : 0);
  const estMin = () => { const d = dist(); return d ? Math.round(d / 7.5 + 30) : 0; };
  const toMin = (t) => { const m = /^(\d{1,2}):(\d{2})$/.exec(t || ''); return m ? +m[1] * 60 + +m[2] : null; };
  const fromMin = (m) => { m = ((m % 1440) + 1440) % 1440; return pad(Math.floor(m / 60)) + ':' + pad(m % 60); };
  const dur = (m) => (m >= 60 ? Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + pad(m % 60) : '') : m + ' min');
  function blockMin() { const a = toMin(S.dep), b = toMin(S.arr); if (a == null || b == null) return estMin(); return ((b - a) % 1440 + 1440) % 1440; }
  function autoArr() { if (!S.arrAuto) return; const a = toMin(S.dep), e = estMin(); S.arr = a != null && e ? fromMin(Math.round((a + e) / 5) * 5) : (S.arr && !e ? S.arr : ''); }
  function autoCo() { if (S.coTouched) return; const m = /^\s*([A-Z0-9]{2})\s*\d/i.exec(S.no), id = m ? m[1].toUpperCase() : ''; S.co = airlines(S.kind).by[id] ? id : ''; }
  function coInfo() {
    const A = airlines(S.kind);
    if (S.co === 'custom') return { name: S.coName || 'Airline', c1: '#374151', c2: '#9ca3af' };
    const a = A.by[S.co]; if (a) { const o = ((store().settings || {}).coColors || {})[S.co]; return { name: a.name, c1: o ? o[0] : a.c1, c2: o ? o[1] : a.c2 }; }
    return S.kind === 'cargo' ? { name: A.def, c1: '#262c38', c2: '#ff8a3d' } : { name: A.def, c1: '#1d2c47', c2: '#7fb5e6' };
  }
  const niceDate = (v) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || ''); return m ? new Date(+m[1], m[2] - 1, +m[3]).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }) : 'Date TBD'; };
  const ready = () => !!(S.no.trim() && S.from && S.to && S.dep && S.arr);

  /* ---------- overlay ---------- */
  let ov = null, origin = null;
  function build() {
    ov = document.createElement('div'); ov.id = 'nfn'; ov.hidden = true;
    ov.innerHTML = '<section class="nfn-scr" data-s="route"></section><section class="nfn-scr" data-s="details"></section>';
    document.body.append(ov);
    const back = document.createElement('div'); back.className = 'nfn-back'; const sh = document.createElement('div'); sh.className = 'nfn-sheet';
    document.body.append(back, sh); back.addEventListener('click', closeSheet);
  }
  function show(screen, dir) {
    ov.hidden = false; document.documentElement.classList.add('nfn-on');
    ov.querySelectorAll('.nfn-scr').forEach((s) => { const on = s.dataset.s === screen; s.classList.toggle('on', on); s.classList.remove('in-r', 'in-l'); if (on && dir) { void s.offsetWidth; s.classList.add(dir === 'fwd' ? 'in-r' : 'in-l'); } });
  }
  function hide(then) {
    if (ov.hidden) { if (then) then(); return; }
    ov.classList.add('out');
    setTimeout(() => { ov.hidden = true; ov.classList.remove('out'); document.documentElement.classList.remove('nfn-on'); if (then) then(); }, 300);
  }
  window.NF_newFlight = function (kind) {
    if (!ov) build();
    origin = $('stage') && !$('stage').hidden ? 'mod' : 'home';
    S = fresh(kind); clearPreview(false);
    renderRoute(); show('route');
    ov.classList.remove('rise'); void ov.offsetWidth; ov.classList.add('rise');
    setTimeout(() => { const i = $('nfnFrom'); if (i) i.focus(); }, 380);
  };

  /* ---------- screen 1: where are we flying? ---------- */
  function renderRoute() {
    const s = ov.querySelector('[data-s="route"]');
    s.innerHTML = '<div class="nfn-head"><button type="button" class="nfn-ib" data-x="close" aria-label="Close">' + X + '</button><h2>Plan your flight</h2><button type="button" class="nfn-link" data-x="sb">SimBrief</button></div>'
      + '<div class="nfn-body">'
      + '<div class="nfn-sb" hidden><label for="nfnSb">Paste your SimBrief plan (Flight Info)</label><textarea id="nfnSb" rows="4" placeholder="Airline DAL Flight # 46 Departure CYUL Arrival KORD … Date 03 Dec Departure 14:25 … Blk Time 02:46 Airframe C-GTLZ"></textarea><div class="nfn-sbrow"><button type="button" class="nfn-btn" data-x="sbfill">Fill from the plan</button><small id="nfnSbMsg"></small></div></div>'
      + '<div class="nfn-route"><div class="nfn-marks"><i class="dot"></i><span></span><i class="sq"></i></div>'
      + '<div class="nfn-ins"><input id="nfnFrom" class="nfn-in" placeholder="From — airport or code" autocomplete="off" autocapitalize="characters" spellcheck="false"><input id="nfnTo" class="nfn-in" placeholder="Where to?" autocomplete="off" autocapitalize="characters" spellcheck="false"></div>'
      + '<button type="button" class="nfn-swap" data-x="swap" aria-label="Swap">' + SWAP + '</button></div>'
      + '<div class="nfn-list" id="nfnList"></div></div>';
    const fi = $('nfnFrom'), ti = $('nfnTo');
    fi.value = S.from ? label(S.from, S.fromCity) : ''; ti.value = S.to ? label(S.to, S.toCity) : '';
    [[fi, 'from'], [ti, 'to']].forEach(([inp, k]) => {
      inp.addEventListener('focus', () => { S.active = k; inp.select(); list(); });
      inp.addEventListener('input', () => { S[k] = ''; S[k + 'City'] = ''; list(); });
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); const b = $('nfnList').querySelector('[data-c]'); if (b) b.click(); } });
    });
    s.onclick = (e) => {
      const b = e.target.closest('[data-x],[data-c]'); if (!b) return;
      if (b.dataset.c) { choose(b.dataset.c, b.dataset.city || ''); return; }
      const x = b.dataset.x;
      if (x === 'close') close();
      else if (x === 'swap') { [S.from, S.to] = [S.to, S.from]; [S.fromCity, S.toCity] = [S.toCity, S.fromCity]; fi.value = S.from ? label(S.from, S.fromCity) : ''; ti.value = S.to ? label(S.to, S.toCity) : ''; b.classList.remove('spin'); void b.offsetWidth; b.classList.add('spin'); list(); }
      else if (x === 'sb') { const p = s.querySelector('.nfn-sb'); p.hidden = !p.hidden; if (!p.hidden) $('nfnSb').focus(); }
      else if (x === 'sbfill') simbrief();
    };
    list();
  }
  const cityTxt = (c, city) => String(city || '').replace(new RegExp('\\s*\\b' + c + '\\b\\s*$'), '');
  const label = (c, city) => (cityTxt(c, city) ? cityTxt(c, city) + ' · ' + c : c);
  function list() {
    const el = $('nfnList'); if (!el) return;
    const inp = $(S.active === 'to' ? 'nfnTo' : 'nfnFrom'), q = (S[S.active] ? '' : inp.value).trim(), qu = q.toUpperCase(), ql = q.toLowerCase();
    let rows = [];
    if (q.length >= 2) {
      const A = airports(), hit = [];
      for (const a of A) { if (a.iata === qu || a.icao === qu) hit.unshift(a); else if (a.iata.startsWith(qu) || a.icao.startsWith(qu)) hit.push(a); if (hit.length > 40) break; }
      for (const a of A) { if (hit.length >= 8) break; if (!hit.includes(a) && (a.city.toLowerCase().startsWith(ql))) hit.push(a); }
      for (const a of A) { if (hit.length >= 8) break; if (!hit.includes(a) && a.name.toLowerCase().includes(ql)) hit.push(a); }
      rows = hit.slice(0, 8).map((a) => ({ code: a.iata || a.icao, city: a.city, sub: a.name + ' · ' + [a.icao, a.cc].filter(Boolean).join(' · ') }));
      if (/^[A-Z0-9]{3,4}$/.test(qu) && !rows.some((r) => r.code === qu)) rows.push({ code: qu, city: '', sub: 'Use this code as typed' });
      el.innerHTML = rows.length ? rows.map(row).join('') : '<p class="nfn-empty">No airport found. Type its IATA or ICAO code.</p>';
    } else {
      rows = recentAirports().filter((r) => r.code !== (S.active === 'to' ? S.from : S.to));
      el.innerHTML = rows.length ? '<h4>Recent airports</h4>' + rows.map(row).join('') : '<p class="nfn-empty">Type a city, an airport name or a code (LFPG, CDG…).</p>';
    }
  }
  const row = (r, i) => '<button type="button" class="nfn-row" style="--i:' + (i || 0) + '" data-c="' + esc(r.code) + '" data-city="' + esc(r.city) + '"><span class="nfn-ric">' + PIN + '</span><span class="nfn-rt"><b>' + esc(r.city || r.code) + '</b><small>' + esc(r.sub || r.code) + '</small></span><em>' + esc(r.code) + '</em></button>';
  function choose(code, city) {
    const k = S.active; S[k] = code; S[k + 'City'] = city;
    $(k === 'to' ? 'nfnTo' : 'nfnFrom').value = label(code, city);
    if (S.from && S.to) { S.arrAuto = true; autoArr(); setTimeout(() => { renderDetails(); show('details', 'fwd'); }, 180); }
    else { S.active = k === 'from' ? 'to' : 'from'; $(S.active === 'to' ? 'nfnTo' : 'nfnFrom').focus(); list(); }
  }

  /* ---------- SimBrief: the app's own reader, in the hidden frame ---------- */
  async function simbrief() {
    const t = $('nfnSb').value.trim(), msg = $('nfnSbMsg'); if (!t) { msg.textContent = 'Paste the plan first.'; return; }
    msg.textContent = 'Reading the plan…';
    try {
      const w = await helper(S.kind), d = w.document, g = (id) => (d.getElementById(id) || {}).value || '';
      w.openForm(null); d.getElementById('sbIn').value = t; d.querySelector('[data-a="sbparse"]').click();
      const out = (d.getElementById('sbMsg') || {}).textContent || '';
      if (!g('fFrom')) { msg.textContent = out || 'Format not recognised.'; return; }
      Object.assign(S, { no: g('fNo'), from: g('fFrom').toUpperCase(), fromCity: g('fFromCity'), to: g('fTo').toUpperCase(), toCity: g('fToCity'), date: g('fDepDate'), dep: g('fDep'), arr: g('fArr'), arrAuto: !g('fArr'),
        co: g('fCo'), coName: g('fCoName'), coTouched: true, ac: g('fAc') || S.ac, reg: g('fReg') || S.reg });
      w.closeForm(); if (S.arrAuto) autoArr();
      msg.textContent = ''; renderDetails(out); show('details', 'fwd');
    } catch (e) { msg.textContent = 'Could not read the plan.'; }
  }

  /* ---------- screen 2: flight details ---------- */
  function renderDetails(note) {
    const s = ov.querySelector('[data-s="details"]'), A = airlines(S.kind), d = dist(), e = estMin(), cargo = S.kind === 'cargo';
    const opt = (k, ic, t, sub) => '<button type="button" class="nfn-opt' + (S.kind === k ? ' on' : '') + '" data-k="' + k + '"><span class="nfn-oic">' + ic + '</span><span class="nfn-ot"><b>' + t + '</b><small>' + sub + '</small></span><span class="nfn-oe"><b>' + (e ? dur(e) : '—') + '</b><small>' + (d ? d.toLocaleString('en-GB') + ' nm' : '') + '</small></span></button>';
    const sel = '<select id="nfnCo"><option value="">' + esc(A.def) + ' (default)</option>' + A.groups.map((g) => '<optgroup label="' + esc(g[0]) + '">' + g[1].map((a) => '<option value="' + esc(a[0]) + '">' + esc(a[1]) + ' (' + esc(a[0]) + ')</option>').join('') + '</optgroup>').join('') + '<option value="custom">Operated by…</option></select>';
    const pick = (id, txt, empty, ic) => '<button type="button" class="nfn-pick' + (txt ? '' : ' empty') + '" data-p="' + id + '"><span>' + esc(txt || empty) + '</span>' + ic + '</button>';
    const inp = (id, lab, val, ph, extra) => '<label class="nfn-f"><span>' + lab + '</span><input id="' + id + '" value="' + esc(val) + '" placeholder="' + esc(ph) + '" autocomplete="off" ' + (extra || '') + '></label>';
    const co = coInfo();
    s.innerHTML = '<div class="nfn-head"><button type="button" class="nfn-ib" data-x="back" aria-label="Back">' + BACK + '</button><h2>Flight details</h2><button type="button" class="nfn-ib" data-x="close" aria-label="Close">' + X + '</button></div>'
      + '<div class="nfn-body">'
      + '<button type="button" class="nfn-sum" data-x="back"><span class="nfn-marks sm"><i class="dot"></i><span></span><i class="sq"></i></span><span class="nfn-sum-t"><b>' + esc(cityTxt(S.from, S.fromCity) || S.from) + ' <small>' + esc(S.from) + '</small></b><b>' + esc(cityTxt(S.to, S.toCity) || S.to) + ' <small>' + esc(S.to) + '</small></b></span><em>Change</em></button>'
      + (note ? '<p class="nfn-note">' + esc(note) + '</p>' : '')
      + '<h3 class="nfn-h">Choose a flight</h3><div class="nfn-opts">' + opt('pax', PLANE, 'Passenger', 'NextPAX · ticket in YourTicket') + opt('cargo', BOX, 'Cargo', 'NextFreight · freighter') + '</div>'
      + '<div class="nfn-card"><h3 class="nfn-h">Flight</h3><div class="nfn-g">'
      + inp('nfnNo', 'Flight number', S.no, cargo ? 'FX 5021' : 'AF 1234', 'autocapitalize="characters" maxlength="10"')
      + '<div class="nfn-f"><span>Airline</span><div class="nfn-co"><i style="--b:' + esc(co.c1) + ';--s:' + esc(co.c2) + '"></i>' + sel + '</div></div>'
      + '<label class="nfn-f wide" id="nfnCoNameF"' + (S.co === 'custom' ? '' : ' hidden') + '><span>Airline name</span><input id="nfnCoName" maxlength="28" value="' + esc(S.coName) + '" placeholder="Airline name" autocomplete="off"></label>'
      + '</div></div>'
      + '<div class="nfn-card"><h3 class="nfn-h">Schedule <small>Times in departure local time</small></h3><div class="nfn-g">'
      + '<div class="nfn-f wide"><span>Date</span>' + pick('date', S.date ? niceDate(S.date) : '', 'Date TBD', '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><rect x="3.5" y="5" width="17" height="15" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>') + '</div>'
      + '<div class="nfn-f"><span>Departure</span>' + pick('dep', S.dep, 'Set time', CLOCK) + '</div>'
      + '<div class="nfn-f"><span>Arrival</span>' + pick('arr', S.arr, 'Set time', CLOCK) + '</div>'
      + '</div><p class="nfn-hint">' + (S.dep && S.arr ? 'Block time ' + dur(blockMin()) + (S.arrAuto && e ? ' · arrival estimated from the distance' : '') : e ? 'Estimated block time ' + dur(e) + '. Set the departure time and the arrival is filled in.' : '') + '</p></div>'
      + '<div class="nfn-card"><h3 class="nfn-h">Aircraft</h3><div class="nfn-g">'
      + inp('nfnAc', 'Aircraft', S.ac, cargo ? 'Boeing 777F' : 'Airbus A320') + inp('nfnReg', 'Registration', S.reg, cargo ? 'F-NXTF' : 'F-HEPA', 'autocapitalize="characters" maxlength="8"')
      + '</div></div>'
      + '<details class="nfn-card nfn-more"' + (S.more ? ' open' : '') + '><summary>More details <small>' + (cargo ? 'stand, cargo, notes' : 'gate, passenger, seat, notes') + '</small></summary><div class="nfn-g">'
      + (cargo
        ? inp('nfnGate', 'Stand', S.gate, '214', 'maxlength="6"') + '<label class="nfn-f"><span>Cargo</span><select id="nfnCargo"><option value="">—</option>' + cargoTypes().map((c) => '<option' + (c === S.cargo ? ' selected' : '') + '>' + esc(c) + '</option>').join('') + '</select></label>'
        : inp('nfnGate', 'Gate', S.gate, 'B12', 'maxlength="6"') + inp('nfnTerm', 'Terminal', S.term, '2', 'maxlength="4"')
          + '<div class="nfn-f wide"><span>Boarding time</span>' + pick('board', S.board, 'Automatic', CLOCK) + '</div>'
          + inp('nfnPax', 'Passenger', S.pax, 'LAST/FIRST (generated if empty)').replace('class="nfn-f"', 'class="nfn-f wide"')
          + inp('nfnSeat', 'Seat', S.seat, '14A', 'maxlength="5"') + inp('nfnCabin', 'Class', S.cabin, 'Economy') + inp('nfnGroup', 'Group', S.group, '2', 'maxlength="3"'))
      + '<label class="nfn-f wide"><span>Notes</span><textarea id="nfnNotes" rows="3" placeholder="Pilot, weather, load, SimBrief route…">' + esc(S.notes) + '</textarea></label>'
      + '</div></details>'
      + '<p class="nfn-err" id="nfnErr"></p></div>'
      + '<div class="nfn-foot"><button type="button" class="nfn-go" data-x="review"' + (ready() ? '' : ' disabled') + '>' + (ready() ? 'Review flight' : !S.no.trim() ? 'Add the flight number' : 'Set the times') + '</button></div>';
    $('nfnCo').value = S.co;
    const bind = (id, key, up) => { const i = $(id); if (i) i.addEventListener('input', () => { S[key] = up ? i.value.toUpperCase() : i.value; if (key === 'no') { autoCo(); $('nfnCo').value = S.co; paintCo(); } foot(); }); };
    bind('nfnNo', 'no'); bind('nfnAc', 'ac'); bind('nfnReg', 'reg', true); bind('nfnGate', 'gate'); bind('nfnTerm', 'term'); bind('nfnPax', 'pax'); bind('nfnSeat', 'seat'); bind('nfnCabin', 'cabin'); bind('nfnGroup', 'group'); bind('nfnNotes', 'notes'); bind('nfnCoName', 'coName');
    $('nfnCo').addEventListener('change', () => { S.co = $('nfnCo').value; S.coTouched = true; $('nfnCoNameF').hidden = S.co !== 'custom'; paintCo(); });
    const cg = $('nfnCargo'); if (cg) cg.addEventListener('change', () => { S.cargo = cg.value; });
    s.querySelector('.nfn-more').addEventListener('toggle', (e) => { S.more = e.target.open; });
    s.onclick = (e) => {
      const b = e.target.closest('[data-x],[data-k],[data-p]'); if (!b) return;
      if (b.dataset.k) { if (S.kind !== b.dataset.k) { S.kind = b.dataset.k; if (!S.coTouched) autoCo(); else if (S.co !== 'custom' && !airlines(S.kind).by[S.co]) S.co = ''; const y = s.querySelector('.nfn-body').scrollTop; renderDetails(); s.querySelector('.nfn-body').scrollTop = y; } return; }
      if (b.dataset.p === 'date') return datePicker();
      if (b.dataset.p) return timePicker(b.dataset.p);
      const x = b.dataset.x;
      if (x === 'close') close();
      else if (x === 'back') { renderRoute(); show('route', 'back'); }
      else if (x === 'review') review();
    };
    s.querySelector('.nfn-body').scrollTop = 0;
  }
  function paintCo() { const c = coInfo(), i = ov.querySelector('.nfn-co i'); if (i) { i.style.setProperty('--b', c.c1); i.style.setProperty('--s', c.c2); } }
  function foot() { const b = ov.querySelector('.nfn-go'); if (!b) return; b.disabled = !ready(); b.textContent = ready() ? 'Review flight' : !S.no.trim() ? 'Add the flight number' : 'Set the times'; }
  function refreshDetails() { const s = ov.querySelector('[data-s="details"] .nfn-body'), y = s ? s.scrollTop : 0; renderDetails(); const n = ov.querySelector('[data-s="details"] .nfn-body'); if (n) n.scrollTop = y; }

  /* ---------- pickers (calendar, time wheels) ---------- */
  let onPick = null;
  const sheet = () => document.querySelector('.nfn-sheet');
  function openSheet(html) { const sh = sheet(); sh.innerHTML = html; document.querySelector('.nfn-back').classList.add('open'); sh.classList.add('open'); }
  function closeSheet() { const b = document.querySelector('.nfn-back'), sh = sheet(); if (b) b.classList.remove('open'); if (sh) sh.classList.remove('open'); onPick = null; }
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  function datePicker() {
    let sel = S.date, cur = /^\d{4}-\d{2}/.test(sel) ? new Date(+sel.slice(0, 4), +sel.slice(5, 7) - 1, 1) : new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    const draw = () => {
      const y = cur.getFullYear(), m = cur.getMonth(), first = (new Date(y, m, 1).getDay() + 6) % 7, days = new Date(y, m + 1, 0).getDate(), t = today();
      let c = ''; for (let i = 0; i < first; i++) c += '<span></span>';
      for (let d = 1; d <= days; d++) { const v = y + '-' + pad(m + 1) + '-' + pad(d); c += '<button type="button" data-d="' + v + '" class="' + (v === sel ? 'sel ' : '') + (v === t ? 'today' : '') + '">' + d + '</button>'; }
      sheet().querySelector('.nfn-cal').innerHTML = '<div class="nfn-cal-h"><button type="button" data-m="-1" aria-label="Previous month">‹</button><b>' + MONTHS[m] + ' ' + y + '</b><button type="button" data-m="1" aria-label="Next month">›</button></div><div class="nfn-cal-w"><span>M</span><span>T</span><span>W</span><span>T</span><span>F</span><span>S</span><span>S</span></div><div class="nfn-cal-g">' + c + '</div>';
      sheet().querySelector('.nfn-psum').textContent = sel ? niceDate(sel) : 'Date to be decided';
    };
    openSheet('<div class="nfn-grab"></div><h3>Departure date</h3><div class="nfn-cal"></div><div class="nfn-psum"></div><div class="nfn-acts"><button type="button" class="nfn-b2" data-z="clear">No date yet</button><button type="button" class="nfn-b1" data-z="ok">Done</button></div>');
    draw();
    sheet().onclick = (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.m) { cur = new Date(cur.getFullYear(), cur.getMonth() + +b.dataset.m, 1); draw(); }
      else if (b.dataset.d) { sel = b.dataset.d; draw(); }
      else if (b.dataset.z) { S.date = b.dataset.z === 'ok' ? sel : ''; closeSheet(); refreshDetails(); }
    };
  }
  const IH = 44;
  const wheel = (n) => { let h = '<div class="nfn-wheel"><div class="pad"></div>'; for (let i = 0; i < n; i++) h += '<div class="it" data-v="' + i + '">' + pad(i) + '</div>'; return h + '<div class="pad"></div></div>'; };
  function timePicker(k) {
    const T = { dep: 'Departure time', arr: 'Arrival time', board: 'Boarding time' }, cur = S[k] || (k === 'arr' && S.dep ? fromMin(toMin(S.dep) + (estMin() || 60)) : k === 'board' && S.dep ? fromMin(toMin(S.dep) - 40) : '12:00');
    const m = /^(\d{1,2}):(\d{2})$/.exec(cur), h0 = m ? +m[1] : 12, m0 = m ? +m[2] : 0;
    openSheet('<div class="nfn-grab"></div><h3>' + T[k] + '</h3>' + (k === 'arr' ? '<p class="nfn-psub">Departure local time</p>' : '') + '<div class="nfn-wheels"><div class="nfn-hl"></div>' + wheel(24) + '<b>:</b>' + wheel(60) + '</div>'
      + '<div class="nfn-acts">' + (k === 'board' ? '<button type="button" class="nfn-b2" data-z="clear">Automatic</button>' : k === 'arr' && estMin() && S.dep ? '<button type="button" class="nfn-b2" data-z="est">Estimate</button>' : '') + '<button type="button" class="nfn-b1" data-z="ok">Done</button></div>');
    const [wh, wm] = sheet().querySelectorAll('.nfn-wheel');
    wh.scrollTop = h0 * IH; wm.scrollTop = m0 * IH;
    const val = (w, n) => Math.max(0, Math.min(n - 1, Math.round(w.scrollTop / IH)));
    const mark = () => [[wh, 24], [wm, 60]].forEach(([w, n]) => { const v = val(w, n); w.querySelectorAll('.it').forEach((it) => it.classList.toggle('on', +it.dataset.v === v)); });
    [wh, wm].forEach((w) => { w.addEventListener('scroll', mark, { passive: true }); w.addEventListener('click', (e) => { const it = e.target.closest('.it'); if (it) w.scrollTo({ top: +it.dataset.v * IH, behavior: 'smooth' }); }); });
    requestAnimationFrame(mark);
    sheet().onclick = (e) => {
      const b = e.target.closest('button'); if (!b || !b.dataset.z) return;
      if (b.dataset.z === 'clear') S[k] = '';
      else if (b.dataset.z === 'est') { S.arrAuto = true; autoArr(); }
      else { S[k] = pad(val(wh, 24)) + ':' + pad(val(wm, 60)); if (k === 'arr') S.arrAuto = false; if (k === 'dep') autoArr(); }
      closeSheet(); refreshDetails();
    };
  }

  /* ---------- step 3: the flight on the home map, then confirm ---------- */
  function flightObj() {
    const tbc = !S.date;
    return { id: 'nfn-preview', kind: S.kind, flightNo: S.no.trim().toUpperCase(), from: S.from, to: S.to, fromCity: S.fromCity, toCity: S.toCity, depAt: (S.date || '2099-12-31') + 'T' + S.dep, arrTime: S.arr, tbc,
      phase: 'scheduled', timing: 'ontime', delay: 0, co: S.co, coName: S.co === 'custom' ? S.coName : '', aircraft: S.ac, reg: S.reg, gate: S.gate };
  }
  function previewHTML() {
    const f = flightObj(), co = coInfo(), cargo = S.kind === 'cargo', b = blockMin();
    const ink = typeof inkOn === 'function' ? inkOn(co.c1) : '#fff';
    return '<div class="uh-trip nfn-pv">'
      + '<div class="uh-row1"><span class="cv-live static"><i></i>New flight</span><span class="uh-headline">' + esc(cargo ? 'Cargo · NextFreight' : 'Passenger · NextPAX') + '</span></div>'
      + '<div class="uh-eta"><b>' + esc(S.from) + ' → ' + esc(S.to) + '</b></div>'
      + '<div class="uh-sub">' + esc(niceDate(S.date)) + ' · ' + esc(S.dep) + ' → ' + esc(S.arr) + (b ? ' · ' + dur(b) : '') + (dist() ? ' · ' + dist().toLocaleString('en-GB') + ' nm' : '') + '</div>'
      + '<div class="uh-card nfn-pvcard"><span class="cvw-ic" style="--b:' + esc(co.c1) + ';--i:' + ink + ';--s:' + esc(co.c2) + '">' + (cargo ? BOX : PLANE) + '</span>'
      + '<span class="uh-card-main"><b>' + esc(co.name) + (cargo && !/cargo/i.test(co.name) ? ' Cargo' : '') + '</b><small>' + esc([S.ac, S.reg].filter(Boolean).join(' · ') || (cargo ? 'Freighter' : 'Passenger flight')) + '</small></span>'
      + '<span class="uh-plate"><b>' + esc(f.flightNo) + '</b><small>' + esc(S.from) + ' → ' + esc(S.to) + '</small></span></div>'
      + '<div class="nfn-search" hidden><div class="nfn-st">Confirming your flight…</div><div class="nfn-ss" id="nfnStep">Checking the route</div><div class="nfn-scan"><i></i></div></div>'
      + '<button type="button" class="nfn-confirm" data-y="confirm">Confirm flight</button>'
      + '<div class="uh-chips nfn-pvchips"><button type="button" class="uh-chip" data-y="edit">Edit</button><button type="button" class="uh-chip" data-y="cancel">Cancel</button></div>'
      + '</div>';
  }
  function review() {
    const go = () => {
      window.NFH.preview = { f: flightObj(), html: previewHTML };
      $('home').classList.add('nfn-pvmode');
      hide(() => { window.NFH.again = true; window.NFH.render(); bindPreview(); setTimeout(() => { window.NFH.again = true; window.NFH.render(); bindPreview(); }, 450); });
    };
    if (origin === 'mod' && $('stage') && !$('stage').hidden) { closeMod(); origin = 'home-from-mod'; }
    go();
  }
  function bindPreview() {
    const el = $('nextf'); if (!el) return;
    el.onclick = (e) => {
      const b = e.target.closest('[data-y]'); if (!b) return;
      if (b.dataset.y === 'edit') { clearPreview(true); renderDetails(); show('details', 'back'); ov.classList.remove('rise'); void ov.offsetWidth; ov.classList.add('rise'); }
      else if (b.dataset.y === 'cancel') { clearPreview(true); S = null; }
      else if (b.dataset.y === 'confirm') confirm(b);
    };
  }
  function clearPreview(redraw) {
    if (!window.NFH || !window.NFH.preview) return;
    window.NFH.preview = null; $('home').classList.remove('nfn-pvmode', 'nfn-busy'); const el = $('nextf'); if (el) el.onclick = null;
    if (redraw) window.NFH.render();
  }
  async function confirm(btn) {
    const box = $('nextf'), srch = box.querySelector('.nfn-search'), step = $('nfnStep');
    $('home').classList.add('nfn-busy'); srch.hidden = false; btn.disabled = true;
    const steps = ['Checking the route', 'Filing the flight plan', S.kind === 'cargo' ? 'Preparing the cargo manifest' : 'Printing your ticket'];
    let i = 0; const tick = setInterval(() => { i++; if (i < steps.length) { step.classList.add('fade'); setTimeout(() => { step.textContent = steps[i]; step.classList.remove('fade'); }, 250); } }, 900);
    const t0 = Date.now(); let res;
    try { res = await save(); } catch (e) { res = { err: 'Could not save the flight.' }; }
    await new Promise((r) => setTimeout(r, Math.max(0, 2600 - (Date.now() - t0))));
    clearInterval(tick);
    if (res.err) {
      $('home').classList.remove('nfn-busy'); srch.hidden = true; btn.disabled = false;
      clearPreview(true); renderDetails(); show('details'); const er = $('nfnErr'); if (er) er.textContent = res.err; return;
    }
    const kind = S.kind, id = res.id, mod = MOD[kind]; S = null;
    /* 1. "Flight confirmed" tick while the app loads out of sight */
    srch.innerHTML = '<div class="nfn-ok"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></div><div class="nfn-st">Flight confirmed</div><div class="nfn-ss">' + (kind === 'cargo' ? 'Opening NextFreight' : 'Here is your ticket') + '</div>';
    const fr = $('fr'), stage = $('stage'), home = $('home');
    const loaded = new Promise((r) => { const on = () => { fr.removeEventListener('load', on); r(); }; fr.addEventListener('load', on); stage.classList.toggle('lh', false); fr.srcdoc = MODS[mod]; });
    await Promise.all([loaded, new Promise((r) => setTimeout(r, 1100))]);
    /* 2. the app slides up over the map, the ticket arrives */
    try { fr.contentDocument.documentElement.classList.add('tk-arrive'); } catch (e) {}
    stage.classList.add('nfn-enter'); stage.hidden = false;
    try { history.pushState({ m: mod }, '', '#' + mod); } catch (e) {}
    setTimeout(() => { home.hidden = true; stage.classList.remove('nfn-enter'); clearPreview(false); window.NFH.render(); }, 560);
    setTimeout(() => { try { fr.contentDocument.documentElement.classList.remove('tk-arrive'); } catch (e) {} }, 2200);
    focusNew(id);
  }
  /* bring the new flight forward: ticket if it is the next one, else its row in "My flights" */
  function focusNew(id) {
    const fr = $('fr'); if (!fr || !id) return;
    setTimeout(() => {
      try {
        const d = fr.contentDocument, r = d.querySelector('[data-a="edit"][data-id="' + CSS.escape(id) + '"]');
        const nx = fr.contentWindow.eval('typeof nextFlight === "function" ? (nextFlight() || {}).id : ""');
        if (r && nx !== id) { const li = r.closest('li') || r.parentElement; li.scrollIntoView({ block: 'center', behavior: 'smooth' }); li.classList.add('nfn-flash'); }
      } catch (e) {}
    }, 900);
  }

  /* ---------- the app's own form, in a hidden frame ---------- */
  let hf = null, hfKind = '';
  function helper(kind) {
    const mod = MOD[kind];
    return new Promise((res, rej) => {
      if (hf && hfKind === mod && hf.contentWindow && hf.contentWindow.openForm) return res(hf.contentWindow);
      if (!hf) { hf = document.createElement('iframe'); hf.id = 'nfnHelper'; hf.setAttribute('aria-hidden', 'true'); hf.tabIndex = -1; document.body.append(hf); }
      hfKind = mod;
      const to = setTimeout(() => rej(new Error('timeout')), 8000);
      hf.onload = () => { clearTimeout(to); setTimeout(() => res(hf.contentWindow), 60); };
      hf.srcdoc = MODS[mod];
    });
  }
  async function save() {
    const before = new Set((store().flights || []).map((f) => f.id));
    hfKind = ''; // reload: fresh state read from storage
    const w = await helper(S.kind), d = w.document, $$ = (id) => d.getElementById(id);
    const set = (id, v, ev) => { const e = $$(id); if (!e) return; e.value = v == null ? '' : v; if (ev) { e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); } };
    w.openForm(null);
    set('fNo', S.no.trim(), true);
    if (S.coTouched) { set('fCo', S.co, true); if (S.co === 'custom') set('fCoName', S.coName); }
    set('fFrom', S.from); set('fFromCity', S.fromCity); set('fTo', S.to); set('fToCity', S.toCity);
    set('fDepDate', S.date); set('fDep', S.dep); set('fArr', S.arr);
    if (S.ac) set('fAc', S.ac, true); if (S.reg) set('fReg', S.reg);
    set('fGate', S.gate); set('fNotes', S.notes);
    if (S.kind === 'cargo') set('fCargo', S.cargo);
    else { set('fTerm', S.term); set('fBoard', S.board); set('fPax', S.pax); set('fSeat', S.seat); set('fCabin', S.cabin); set('fGroup', S.group); }
    $$('flightForm').requestSubmit();
    if (!$$('formBox').hidden) return { err: ($$('fErr') || {}).textContent || 'Please check the flight.' };
    for (let i = 0; i < 40; i++) { const nf = (store().flights || []).find((f) => !before.has(f.id)); if (nf) return { id: nf.id }; await new Promise((r) => setTimeout(r, 50)); }
    return { err: 'The flight was not saved.' };
  }

  function close() { closeSheet(); hide(); S = null; }
  window.NF_newFlightOpen = () => !!(ov && !ov.hidden);
})();

/* NextFlight 4.6 — smooth hand-off between the home screen and the apps.
   The app is loaded first, then slides up over the map; going back, it slides down over the home screen. */
(function () {
  'use strict';
  if (typeof openMod !== 'function' || typeof closeMod !== 'function') return;
  const stage = document.getElementById('stage'), fr = document.getElementById('fr'), home = document.getElementById('home');
  const baseClose = closeMod;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let seq = 0;
  window.openMod = function (k, push) {
    if (!MODS[k]) return;
    const my = ++seq;
    stage.classList.remove('nf-out');
    stage.classList.toggle('lh', k === 'longhaul');
    if (push !== false) { try { history.pushState({ m: k }, '', '#' + k); } catch (e) {} }
    const wasOpen = !stage.hidden;
    let done = false;
    const reveal = () => {
      if (done || my !== seq) return; done = true; fr.removeEventListener('load', reveal);
      if (wasOpen || reduce) { stage.hidden = false; home.hidden = true; return; }
      stage.classList.add('nf-in'); stage.hidden = false;
      setTimeout(() => { if (my === seq) { home.hidden = true; stage.classList.remove('nf-in'); } }, 460);
    };
    fr.addEventListener('load', reveal);
    fr.srcdoc = MODS[k];
    setTimeout(reveal, 900);
  };
  window.closeMod = function (push) {
    if (stage.hidden || reduce) { baseClose(push); return; }
    const my = ++seq;
    home.hidden = false;
    if (window.NFH) { window.NFH.again = true; try { window.NFH.render(); } catch (e) {} }
    stage.classList.remove('nf-in'); stage.classList.add('nf-out');
    setTimeout(() => { if (my !== seq) return; stage.classList.remove('nf-out'); baseClose(push); }, 320);
  };
})();
