/* NextFlight 4 — home screen: map of the next flight + bottom sheet (ride-hailing style).
   Uses the globals of the main script: store, fInfo, coOfF, inkOn, aptDb, flightMins, openMod, PH, renderBoard. */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const isLight = () => document.documentElement.classList.contains('light');
  const PLANE_TOP = '<svg viewBox="0 0 64 64" aria-hidden="true"><path fill="#fff" stroke="#111" stroke-width="1.6" stroke-linejoin="round" d="M32 3.5c2.4 0 3.9 2.8 3.9 6.4v14.3l22.6 13v5.3L35.9 36v11.8l6.7 5v4.4L32 54.6l-10.6 2.6v-4.4l6.7-5V36L5.5 42.5v-5.3l22.6-13V9.9c0-3.6 1.5-6.4 3.9-6.4z"/><path fill="#111" d="M29.6 12.5h4.8l-.4 3h-4z" opacity=".8"/></svg>';
  const GLYPH = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M21 16v-2l-8-5V3.5c0-.83-.67-1.5-1.5-1.5S10 2.67 10 3.5V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5z"/></svg>';
  const durTxt = (m) => { m = Math.max(0, Math.round(m)); return m >= 60 ? Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + String(m % 60).padStart(2, '0') : '') : m + ' min'; };
  const hm = (m) => { m = ((Math.round(m) % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
  const STEPS = [['scheduled', 'Scheduled'], ['boarding', 'Boarding'], ['departed', 'Departed'], ['landed', 'Landed']];
  const STEP_P = { scheduled: 0.04, displayed: 0.12, boarding: 0.3, gateclosed: 0.45 };

  /* ---------- Airports & great-circle route ---------- */
  function airport(code) {
    const D = aptDb(), p = D[String(code || '').toUpperCase()];
    return p ? { lat: p[0], lng: p[1] } : null;
  }
  const rad = (d) => (d * Math.PI) / 180, deg = (r) => (r * 180) / Math.PI;
  function greatCircle(a, b, n = 160) {
    const p1 = [rad(a.lat), rad(a.lng)], p2 = [rad(b.lat), rad(b.lng)];
    const d = 2 * Math.asin(Math.sqrt(Math.sin((p2[0] - p1[0]) / 2) ** 2 + Math.cos(p1[0]) * Math.cos(p2[0]) * Math.sin((p2[1] - p1[1]) / 2) ** 2));
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const f = i / n;
      if (d < 1e-9) { pts.push([a.lng, a.lat]); continue; }
      const A = Math.sin((1 - f) * d) / Math.sin(d), B = Math.sin(f * d) / Math.sin(d);
      const x = A * Math.cos(p1[0]) * Math.cos(p1[1]) + B * Math.cos(p2[0]) * Math.cos(p2[1]);
      const y = A * Math.cos(p1[0]) * Math.sin(p1[1]) + B * Math.cos(p2[0]) * Math.sin(p2[1]);
      const z = A * Math.sin(p1[0]) + B * Math.sin(p2[0]);
      pts.push([deg(Math.atan2(y, x)), deg(Math.atan2(z, Math.sqrt(x * x + y * y)))]);
    }
    for (let i = 1; i < pts.length; i++) { // continuous longitudes across the antimeridian
      while (pts[i][0] - pts[i - 1][0] > 180) pts[i][0] -= 360;
      while (pts[i][0] - pts[i - 1][0] < -180) pts[i][0] += 360;
    }
    return pts;
  }
  function bearing(p, q) {
    const l1 = rad(p[1]), l2 = rad(q[1]), dl = rad(q[0] - p[0]);
    return (deg(Math.atan2(Math.sin(dl) * Math.cos(l2), Math.cos(l1) * Math.sin(l2) - Math.sin(l1) * Math.cos(l2) * Math.cos(dl))) + 360) % 360;
  }
  function pointAt(pts, p) {
    const t = Math.max(0, Math.min(1, p)) * (pts.length - 1), i = Math.min(pts.length - 2, Math.floor(t)), f = t - i;
    const a = pts[i], b = pts[i + 1];
    return { lngLat: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], bearing: bearing(a, b), i };
  }

  /* ---------- Flight state ---------- */
  function parseLocal(iso) { const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(String(iso || '')); return m ? new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5]).getTime() : NaN; }
  function progress(f, x) {
    const dur = x.mins;
    if (f.timing === 'cancelled') return { state: 'cancelled', p: 0 };
    if (f.phase === 'landed') return { state: 'landed', p: 1 };
    if (f.phase === 'departed') {
      let t0 = typeof f.phaseAt === 'number' ? f.phaseAt : NaN;
      if (isNaN(t0) && /^\d{1,2}:\d{2}$/.test(f.actualDep || '')) { const d = String(f.depAt).slice(0, 10), [h, m] = f.actualDep.split(':'); t0 = parseLocal(d + 'T' + h.padStart(2, '0') + ':' + m); }
      if (isNaN(t0)) t0 = parseLocal(f.depAt) + (x.shift || 0) * 60000;
      if (!dur || isNaN(t0)) return { state: 'air', p: 0.5, left: null };
      const el = (Date.now() - t0) / 60000;
      return { state: 'air', p: Math.max(0, Math.min(1, el / dur)), left: Math.max(0, dur - el), t0 };
    }
    return { state: 'ground', p: 0 };
  }

  /* ---------- Map ---------- */
  const STYLES = { dark: 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json', light: 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json' };
  let online = null, styleKey = '', map = null, route = null, flight = null, lastP = -1;
  function fallbackStyle(light) {
    const c = light ? { water: '#d5dee7', land: '#f3f3f1', border: '#cfcfcf' } : { water: '#0c0e11', land: '#1c1e22', border: '#34373d' };
    const bm = window.NF_BASEMAP || { land: { type: 'FeatureCollection', features: [] }, borders: { type: 'FeatureCollection', features: [] } };
    return { version: 8, sources: { land: { type: 'geojson', data: bm.land }, borders: { type: 'geojson', data: bm.borders } },
      layers: [{ id: 'bg', type: 'background', paint: { 'background-color': c.water } }, { id: 'land', type: 'fill', source: 'land', paint: { 'fill-color': c.land } },
        { id: 'borders', type: 'line', source: 'borders', paint: { 'line-color': c.border, 'line-width': 0.8, 'line-dasharray': [3, 2] } }] };
  }
  function el(cls, html) { const e = document.createElement('div'); e.className = cls; if (html) e.innerHTML = html; return e; }
  const mk = {};
  function initMap() {
    if (map || !window.maplibregl || !$('hmap')) return;
    styleKey = 'off-' + (isLight() ? 'light' : 'dark');
    map = new maplibregl.Map({ container: 'hmap', style: fallbackStyle(isLight()), center: [8, 40], zoom: 1.6, attributionControl: { compact: true }, dragRotate: false, pitchWithRotate: false, renderWorldCopies: true });
    map.touchZoomRotate.disableRotation();
    map.on('style.load', addLayers);
    mk.origin = new maplibregl.Marker({ element: el('uh-origin') });
    mk.dest = new maplibregl.Marker({ element: el('uh-dest') });
    mk.oLabel = el('uh-label small'); mk.dLabel = el('uh-label');
    mk.plane = el('uh-plane', '<div class="halo"></div>' + PLANE_TOP);
    mk.planeM = new maplibregl.Marker({ element: mk.plane, rotationAlignment: 'map', pitchAlignment: 'map' });
    applyStyle();
    new MutationObserver(() => { applyStyle(); }).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  }
  async function applyStyle() {
    if (!map) return;
    if (online === null) {
      try { const c = new AbortController(), t = setTimeout(() => c.abort(), 4000); const r = await fetch(STYLES.dark, { signal: c.signal }); clearTimeout(t); online = r.ok; } catch (e) { online = false; }
    }
    const key = (online ? 'on-' : 'off-') + (isLight() ? 'light' : 'dark');
    if (key === styleKey) return;
    styleKey = key;
    map.setStyle(online ? STYLES[isLight() ? 'light' : 'dark'] : fallbackStyle(isLight()), { diff: false });
  }
  const EMPTY = { type: 'FeatureCollection', features: [] };
  function addLayers() {
    const col = isLight() ? '#000' : '#fff', done = isLight() ? '#b8b8b8' : '#5a5a5a', casing = isLight() ? '#fff' : '#000';
    if (!map.getSource('r-rest')) { map.addSource('r-rest', { type: 'geojson', data: EMPTY }); map.addSource('r-done', { type: 'geojson', data: EMPTY }); }
    const lay = { 'line-cap': 'round', 'line-join': 'round' }, w = (b) => ['interpolate', ['linear'], ['zoom'], 1, b * 0.7, 6, b * 1.3];
    if (!map.getLayer('r-casing')) {
      map.addLayer({ id: 'r-done', type: 'line', source: 'r-done', layout: lay, paint: { 'line-color': done, 'line-width': w(4), 'line-dasharray': [1.2, 1.6] } });
      map.addLayer({ id: 'r-casing', type: 'line', source: 'r-rest', layout: lay, paint: { 'line-color': casing, 'line-width': w(8), 'line-opacity': 0.5 } });
      map.addLayer({ id: 'r-rest', type: 'line', source: 'r-rest', layout: lay, paint: { 'line-color': col, 'line-width': w(4.5) } });
    }
    lastP = -1; drawRoute();
  }
  function drawRoute() {
    if (!map || !map.getSource('r-rest')) return;
    if (!route || !flight) { map.getSource('r-rest').setData(EMPTY); map.getSource('r-done').setData(EMPTY); return; }
    const pr = progress(flight.f, flight.x), at = pointAt(route, pr.p);
    if (Math.abs(pr.p - lastP) > 0.0004 || lastP < 0) {
      const done = route.slice(0, at.i + 1).concat([at.lngLat]), rest = [at.lngLat].concat(route.slice(at.i + 1));
      const line = (c) => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: c.length > 1 ? c : [c[0], c[0]] } });
      map.getSource('r-done').setData(pr.p > 0 ? line(done) : EMPTY);
      map.getSource('r-rest').setData(pr.p < 1 ? line(rest) : EMPTY);
      lastP = pr.p;
    }
    mk.planeM.setLngLat(at.lngLat).setRotation(pr.state === 'ground' ? bearing(route[0], route[Math.min(6, route.length - 1)]) : at.bearing);
    mk.plane.classList.toggle('parked', pr.state !== 'air');
  }
  function placeMarkers() {
    if (!map) return;
    ['origin', 'dest', 'planeM'].forEach((k) => mk[k].remove());
    mk.oM && mk.oM.remove(); mk.dM && mk.dM.remove();
    if (!route || !flight) return;
    const a = route[0], b = route[route.length - 1], north = b[1] >= a[1], f = flight.f, x = flight.x;
    mk.origin.setLngLat(a).addTo(map); mk.dest.setLngLat(b).addTo(map);
    mk.oLabel.textContent = f.fromCity || f.from;
    mk.dLabel.innerHTML = esc(f.toCity || f.to) + (x.newArr ? '<em style="' + (x.shift > 0 || f.timing === 'cancelled' ? 'background:var(--cv-red);color:#fff' : '') + '">' + esc(x.newArr) + '</em>' : '');
    mk.oM = new maplibregl.Marker({ element: mk.oLabel, anchor: north ? 'top' : 'bottom', offset: [0, north ? 16 : -16] }).setLngLat(a).addTo(map);
    mk.dM = new maplibregl.Marker({ element: mk.dLabel, anchor: north ? 'bottom' : 'top', offset: [0, north ? -16 : 16] }).setLngLat(b).addTo(map);
    mk.planeM.setLngLat(a).addTo(map);
  }
  function fit(animate) {
    if (!map) return;
    const top = (parseFloat(getComputedStyle(document.querySelector('.uh-top')).paddingTop) || 10) + 80;
    if (!route) { map.easeTo({ center: [8, 40], zoom: 1.6, duration: animate ? 600 : 0 }); return; }
    const b = new maplibregl.LngLatBounds(route[0], route[0]); route.forEach((p) => b.extend(p));
    const H = $('hmap').clientHeight, W = $('hmap').clientWidth, bottom = Math.min(sheet.peek + 40, H - top - 120);
    try { map.fitBounds(b, { padding: { top, bottom: Math.max(40, bottom), left: Math.min(90, W / 4.5), right: Math.min(90, W / 4.5) }, maxZoom: 7, duration: animate ? 800 : 0 }); } catch (e) {}
  }

  /* ---------- Bottom sheet ---------- */
  const sheet = { peek: 300, y: 0, open: false };
  function measure() {
    const S = $('hsheet'); if (!S || $('home').hidden) return;
    const H = S.offsetHeight, safe = parseFloat(getComputedStyle($('hbody')).paddingBottom) || 0;
    sheet.peek = $('hgrab').offsetHeight + $('hhead').offsetHeight + Math.max(10, safe - 28 - 14);
    setY(sheet.open ? 0 : Math.max(0, H - sheet.peek));
  }
  function setY(y) {
    sheet.y = y; const S = $('hsheet'); S.style.setProperty('--sheet-y', y + 'px');
    S.classList.toggle('open', sheet.open);
    const vis = S.offsetHeight - y, rc = $('hrecenter');
    rc.style.bottom = vis + 14 + 'px'; rc.style.opacity = sheet.open || !route ? '0' : '1'; rc.style.pointerEvents = sheet.open || !route ? 'none' : 'auto';
  }
  function snap(open) { sheet.open = open; const S = $('hsheet'); setY(open ? 0 : Math.max(0, S.offsetHeight - sheet.peek)); if (!open) $('hbody').scrollTop = 0; }
  function dragSetup() {
    const S = $('hsheet'); let st = null;
    const down = (e) => {
      if (e.button > 0 || e.target.closest('button, a, input')) { if (!e.target.closest('#hgrab')) return; }
      st = { y0: e.clientY, s0: sheet.y, t0: Date.now(), moved: false };
    };
    const move = (e) => {
      if (!st) return; const dy = e.clientY - st.y0;
      if (!st.moved && Math.abs(dy) < 6) return;
      if (!st.moved) { st.moved = true; S.classList.add('dragging'); }
      const max = S.offsetHeight - sheet.peek; setY(Math.max(0, Math.min(max, st.s0 + dy)));
    };
    const up = (e) => {
      if (!st) return; const s = st; st = null; S.classList.remove('dragging');
      if (!s.moved) { if (e.target.closest('#hgrab')) snap(!sheet.open); return; }
      const dy = e.clientY - s.y0, v = dy / Math.max(1, Date.now() - s.t0), max = S.offsetHeight - sheet.peek;
      snap(v < -0.4 ? true : v > 0.4 ? false : sheet.y < max / 2);
    };
    [$('hgrab'), $('hhead')].forEach((z) => z.addEventListener('pointerdown', down));
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
    // scroll up at the top of the open sheet closes it
    let ty = null; const B = $('hbody');
    B.addEventListener('touchstart', (e) => { ty = B.scrollTop <= 0 ? e.touches[0].clientY : null; }, { passive: true });
    B.addEventListener('touchmove', (e) => { if (ty !== null && e.touches[0].clientY - ty > 70) { ty = null; snap(false); } }, { passive: true });
    B.addEventListener('wheel', (e) => { if (!sheet.open && e.deltaY > 0) snap(true); }, { passive: true });
    new ResizeObserver(() => measure()).observe($('hhead'));
    new ResizeObserver(() => { if (map) map.resize(); measure(); }).observe($('home'));
    addEventListener('resize', () => { measure(); fit(false); });
  }

  /* ---------- Trip card ---------- */
  function tripHTML(f, d) {
    const x = fInfo(f), co = coOfF(f, d.settings), pr = progress(f, x), cargo = (f.kind || 'pax') === 'cargo', to = f.toCity || f.to, mod = cargo ? 'freight' : 'pax';
    let pill = x.phTxt, pcls = x.live ? '' : 'static', big, sub, p, live = false;
    if (pr.state === 'cancelled') { pcls = 'bad static'; big = 'Cancelled'; sub = 'Flight ' + f.flightNo + ' will not operate'; p = 0; }
    else if (pr.state === 'landed') { big = 'Landed' + (x.newArr ? ' ' + x.newArr : ''); sub = 'Welcome to <b>' + esc(to) + '</b>'; p = 1; pcls = 'static'; }
    else if (pr.state === 'air') {
      pill = 'In flight'; pcls = ''; live = true; p = pr.p;
      big = x.newArr ? 'Arrives ' + x.newArr : 'In flight';
      const nm = distNm(f.from, f.to);
      sub = (pr.left != null ? '≈ <b>' + durTxt(pr.left) + '</b> left' : 'On the way') + (nm ? ' · ' + Math.round(nm * (1 - pr.p)).toLocaleString('en-GB') + ' nm to go' : '');
      if (pr.p >= 1) { pill = 'Arriving'; sub = 'Due at <b>' + esc(to) + '</b> · set it to Landed in ' + (cargo ? 'NextFreight' : 'NextPAX'); }
    } else {
      big = x.newDep ? 'Departs ' + x.newDep : 'Time TBD';
      sub = esc([x.date, x.until].filter(Boolean).join(' · ')) + (f.gate ? ' · ' + (cargo ? 'Stand ' : 'Gate ') + '<b>' + esc(f.gate) + '</b>' : '') + (x.shift && x.oldDep ? ' · <s>' + esc(x.oldDep) + '</s>' : '');
      p = STEP_P[f.phase || 'scheduled'] || 0.04;
    }
    const si = pr.state === 'landed' ? 3 : pr.state === 'air' ? 2 : ['boarding', 'gateclosed'].includes(f.phase) ? 1 : 0;
    const steps = STEPS.map((s, i) => '<span class="' + (i <= si ? 'on' : '') + '">' + s[1] + '</span>').join('');
    const reg = [f.aircraft, f.reg].filter(Boolean).join(' · ');
    return '<div class="uh-trip">'
      + '<div class="uh-row1"><span class="cv-live ' + pcls + '"><i></i>' + esc(pill) + '</span><span class="uh-headline">to ' + esc(to) + ' · ' + esc(f.flightNo) + '</span></div>'
      + '<div class="uh-eta"><b>' + esc(big) + '</b>' + (pr.state === 'cancelled' ? '' : '<span class="cv-badge ' + x.st.cls + '">' + esc(x.st.txt) + '</span>') + '</div>'
      + '<div class="uh-sub">' + sub + '</div>'
      + '<div class="uh-prog"><div class="uh-track' + (live ? ' live' : '') + '"><i style="width:' + Math.round(p * 1000) / 10 + '%"></i></div><div class="uh-steps">' + steps + '</div></div>'
      + '<button type="button" class="uh-card" data-open="' + mod + '"><span class="cvw-ic" style="--b:' + esc(co.c1) + ';--i:' + inkOn(co.c1) + ';--s:' + esc(co.c2) + '">' + GLYPH + '</span>'
      + '<span class="uh-card-main"><b>' + esc(co.name) + (cargo ? ' Cargo' : '') + '</b><small>' + esc(reg || (cargo ? 'Freighter' : 'Passenger flight')) + '</small></span>'
      + '<span class="uh-plate"><b>' + esc(f.flightNo) + '</b><small>' + esc(f.from) + ' → ' + esc(f.to) + '</small></span></button>'
      + '<div class="uh-chips"><button type="button" class="uh-chip strong" data-open="' + mod + '">' + (cargo ? 'Open NextFreight' : 'Open NextPAX') + '</button>'
      + (cargo ? '' : '<button type="button" class="uh-chip" data-open="ticket">Ticket</button>')
      + (x.long ? '<button type="button" class="uh-chip" data-open="longhaul">LongHaul</button>' : '') + '</div>'
      + '</div>';
  }
  function render() {
    const elN = $('nextf'); if (!elN) return;
    const d = store(), pv = window.NFH && window.NFH.preview, f = pv ? pv.f : nextOf(d); window._nextId = f && !pv && f.id;
    const h = new Date().getHours();
    $('hello').hidden = !!f;
    $('hello').textContent = (h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening') + ', Captain';
    if (!f) {
      flight = null; route = null;
      elN.innerHTML = '<button type="button" class="uh-where" data-new="pax"><i></i><span>Where are we flying?</span><em>+ Flight</em></button><p class="uh-hint">No flight planned yet. Tap above to plan one.</p>'
        + '<div class="uh-chips"><button type="button" class="uh-chip strong" data-open="pax">NextPAX</button><button type="button" class="uh-chip" data-open="freight">NextFreight</button></div>';
    } else {
      const x = fInfo(f), a = airport(f.from), b = airport(f.to);
      flight = { f, x };
      const key = a && b ? f.from + f.to : '';
      if (!a || !b) route = null; else if (!route || route.key !== key) { route = greatCircle(a, b); route.key = key; }
      elN.innerHTML = pv ? pv.html() : tripHTML(f, d) + '<button type="button" class="uh-where uh-where2" data-new="pax"><i></i><span>Where to next?</span><em>+ Flight</em></button>';
    }
    elN.querySelectorAll('[data-new]').forEach((btn) => btn.addEventListener('click', (e) => { e.stopPropagation(); if (window.NF_newFlight) window.NF_newFlight(btn.dataset.new); }));
    elN.querySelectorAll('[data-open]').forEach((btn) => btn.addEventListener('click', (e) => { e.stopPropagation(); openMod(btn.dataset.open); }));
    if (map) { map.resize(); placeMarkers(); lastP = -1; drawRoute(); }
    const fk = (route && route.key) || 'none';
    requestAnimationFrame(() => { measure(); if (fk !== render.fk || window.NFH.again) { render.fk = fk; window.NFH.again = false; fit(false); } });
  }
  window.NFH = { render, progress, greatCircle };

  /* ---------- Boot ---------- */
  window.renderNext = render;
  initMap();
  dragSetup();
  $('hstats').addEventListener('click', () => $('openstats').click());
  $('hrecenter').addEventListener('click', () => fit(true));
  render();
  setInterval(() => {
    if ($('home').hidden || !flight) return;
    drawRoute();
    const pr = progress(flight.f, flight.x);
    if (pr.state === 'air') { const now = Math.floor(Date.now() / 30000); if (now !== render.t) { render.t = now; render(); } } // refresh « time left » every 30 s
  }, 1000);
})();
