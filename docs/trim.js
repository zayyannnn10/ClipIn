/* Trimmer: watch the video and pick a part of it, before anything is sent to the cloud.
   'range'   the AI picks clips only inside the part        'manual'  the part itself becomes the clip
   The picture is YouTube's own player, so nothing is downloaded. Two lines, like the laptop app: the whole
   video on top (tap to jump), the trim line below (drag the purple ends; pinch or use the slider to zoom). */
'use strict';
const Trim = (() => {
  const LIMITS = { range: [30, Infinity, 600], manual: [3, 180, 30] };       // shortest, longest, first length
  const MIN_VIEW = 8, EDGE = 14, KNOB = 14;                                  // seconds; px beside the track; handle px
  const LAYS = [['fit', 'Blur'], ['fit_big', 'Big'], ['center', 'Crop'], ['fit_black', 'Black'], ['auto', 'Follow']];
  const ASPECT = { '9:16': 9 / 16, '1:1': 1, '16:9': 16 / 9 };
  const C = { track: '#f1eafc', line: '#d6cbef', part: 'rgba(123,92,255,.28)', band: 'rgba(123,92,255,.6)', a1: '#7b5cff',
    a1e: '#5238c9', text: '#2a1f45', muted: '#5d4f80' };
  let s = null, yt = null, poll = 0, seekT = 0, watchdog = 0;                // s = the open trimmer, or null
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  function fmt(t, tenths) {
    t = Math.max(0, t); if (tenths) t = Math.floor(t * 10 + 1e-6) / 10; else t = Math.floor(t + 0.5);
    const h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, x = t % 60;
    const sec = tenths ? x.toFixed(1).padStart(4, '0') : String(x).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
  }
  function parse(text) {
    const p = text.trim().replace(/,/g, '.').split(':').map(x => x.trim() === '' ? NaN : +x);
    if (!p.length || p.length > 3 || p.some(x => !(x >= 0))) return null;
    return p.reduce((a, x) => a * 60 + x, 0);
  }

  // the lines ---------------------------------------------------------------------------------------------
  function geom(cv) { return { x: EDGE, w: Math.max(1, cv.clientWidth - 2 * EDGE), y: 8, h: cv.clientHeight - 28 }; }
  const viewOf = cv => cv.id === 'trWhole' ? [0, s.dur] : [s.v0, s.v1];
  function xOf(cv, t) { const g = geom(cv), [a, b] = viewOf(cv); return g.x + (t - a) / (b - a) * g.w; }
  function tOf(cv, x) { const g = geom(cv), [a, b] = viewOf(cv); return clamp(a + (x - g.x) / g.w * (b - a), 0, s.dur); }

  function paint(cv) {
    const r = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight, whole = cv.id === 'trWhole';
    if (!W) return;
    if (cv.width !== Math.round(W * r) || cv.height !== Math.round(H * r)) { cv.width = Math.round(W * r); cv.height = Math.round(H * r); }
    const c = cv.getContext('2d'), g = geom(cv), [v0, v1] = viewOf(cv);
    c.setTransform(r, 0, 0, r, 0, 0); c.clearRect(0, 0, W, H);
    const box = (x, y, w, h, q) => { c.beginPath(); c.roundRect ? c.roundRect(x, y, w, h, q) : c.rect(x, y, w, h); };
    box(g.x, g.y, g.w, g.h, 11); c.fillStyle = C.track; c.fill();
    const xa = xOf(cv, s.a), xb = xOf(cv, s.b);
    c.save(); box(g.x, g.y, g.w, g.h, 11); c.clip();
    c.fillStyle = whole ? C.band : C.part; c.fillRect(xa, g.y, Math.max(3, xb - xa), g.h); c.restore();
    box(g.x, g.y, g.w, g.h, 11); c.strokeStyle = C.line; c.lineWidth = 2; c.stroke();
    if (whole && v1 - v0 - (s.v1 - s.v0) > 1) {                               // the stretch the trim line shows
      const w0 = xOf(cv, s.v0), w1 = xOf(cv, s.v1);
      c.setLineDash([4, 3]); c.strokeStyle = C.text; c.lineWidth = 1.5; box(w0 - 2, g.y - 3, Math.max(6, w1 - w0 + 4), g.h + 6, 5);
      c.stroke(); c.setLineDash([]);
    }
    if (!whole) {
      for (const [x, side] of [[xa, -1], [xb, 1]]) {                          // handles sit outside the part
        if (x < g.x - 1 || x > g.x + g.w + 1) continue;
        const hx = side < 0 ? x - KNOB : x;
        box(hx, g.y - 3, KNOB, g.h + 9, 6); c.fillStyle = C.a1e; c.fill();
        box(hx, g.y - 3, KNOB, g.h + 6, 6); c.fillStyle = C.a1; c.fill();
        c.strokeStyle = '#fff'; c.lineWidth = 2; c.lineCap = 'round'; c.beginPath();
        c.moveTo(hx + KNOB / 2, g.y + g.h / 2 - 7); c.lineTo(hx + KNOB / 2, g.y + g.h / 2 + 7); c.stroke();
      }
    }
    if (s.t >= v0 && s.t <= v1) {                                             // where the video is
      const x = xOf(cv, s.t); c.fillStyle = C.text; c.fillRect(x - 1, g.y - 3, 2, g.h + 6);
      c.beginPath(); c.arc(x, g.y - 2, 5, 0, 7); c.fill();
    }
    c.fillStyle = C.muted; c.font = '700 10.5px Nunito, system-ui, sans-serif'; c.textBaseline = 'top';
    for (let i = 0; i <= 4; i++) {
      c.textAlign = i === 0 ? 'left' : i === 4 ? 'right' : 'center';
      c.fillText(fmt(v0 + (v1 - v0) * i / 4, v1 - v0 < 40), g.x + g.w * i / 4, g.y + g.h + 7);
    }
  }
  function draw() {
    if (!s) return;
    if (s.dur) {
      paint($('#trWhole')); paint($('#trFine'));
      $('#trZoom').value = Math.round(1000 * clamp(Math.log((s.v1 - s.v0) / s.dur) / Math.log(Math.min(0.999, MIN_VIEW / s.dur)), 0, 1));
      $('#trShow').textContent = 'showing ' + fmt(s.v1 - s.v0);
    }
    const [lo, hi] = LIMITS[s.mode], len = s.b - s.a, ok = len >= lo - 0.05 && len <= hi + 0.05;
    for (const [id, v] of [['#trFrom', s.a], ['#trTo', s.b]]) if (document.activeElement !== $(id)) $(id).value = fmt(v, s.mode === 'manual');
    $('#trLen').textContent = len < 90 ? `${Math.round(len)} s` : fmt(len);
    $('#trLen').classList.toggle('long', s.mode === 'manual' && len > 60);
    $('#trNow').textContent = fmt(s.t, true);
    $('#trGo').disabled = !ok || s.sending;
  }

  function setView(v0, v1) {
    const span = clamp(v1 - v0, Math.min(MIN_VIEW, s.dur), s.dur);
    s.v0 = clamp(v0, 0, s.dur - span); s.v1 = s.v0 + span; draw();
  }
  function zoom(factor, at) {
    const span = s.v1 - s.v0, now = clamp(span * factor, Math.min(MIN_VIEW, s.dur), s.dur), mid = (s.a + s.b) / 2;
    if (at === undefined) at = mid >= s.v0 && mid <= s.v1 ? mid : (s.v0 + s.v1) / 2;
    const k = (at - s.v0) / span; setView(at - k * now, at - k * now + now);
  }
  function fitPart() { const pad = (s.b - s.a) * 0.15 + 1; setView(s.a - pad, s.b + pad); }
  function setPart(a, b) { s.a = clamp(a, 0, s.dur); s.b = clamp(b, 0, s.dur); draw(); }
  function limits() { const [lo, hi] = LIMITS[s.mode]; return [Math.min(lo, s.dur), Math.min(hi, s.dur)]; }

  function jump(t) {                              // tapped the whole-video line
    const len = s.b - s.a, span = Math.max(s.v1 - s.v0, len * 1.2);
    if (t < s.a - span / 2 || t > s.b + span / 2) { s.a = clamp(t, 0, s.dur - len); s.b = s.a + len; }
    const lo = Math.min(s.a, t), hi = Math.max(s.b, t), mid = (lo + hi) / 2;
    if (hi - lo <= span) setView(mid - span / 2, mid + span / 2); else setView(t - span * 0.3, t + span * 0.7);
  }

  function wireLines() {
    const whole = $('#trWhole'), fine = $('#trFine');
    const at = (cv, e) => e.clientX - cv.getBoundingClientRect().left;
    let scrub = false;
    whole.onpointerdown = e => { if (!s?.dur) return; scrub = true; hold(whole, e); const t = tOf(whole, at(whole, e)); jump(t); seek(t); };
    whole.onpointermove = e => { if (scrub) { const t = tOf(whole, at(whole, e)); jump(t); seek(t); } };
    whole.onpointerup = whole.onpointercancel = () => { if (scrub) { scrub = false; seek(s.t, true); } };

    const fingers = new Map(); let d = null, pinch = null, edge = 0;
    const stopEdge = () => { cancelAnimationFrame(edge); edge = 0; };
    function dragTo(x) {
      const [lo, hi] = limits(), t = tOf(fine, x - d.off);
      if (d.kind === 'a') { setPart(clamp(t, Math.max(0, s.b - hi), s.b - lo), s.b); seek(s.a); }
      else if (d.kind === 'b') { setPart(s.a, clamp(t, s.a + lo, Math.min(s.dur, s.a + hi))); seek(s.b); }
      else if (d.kind === 'move') { const len = d.b - d.a, a = clamp(t, 0, s.dur - len); setPart(a, a + len); seek(a); }
      else { const dt = (x - d.x) / geom(fine).w * (d.v1 - d.v0); setView(d.v0 - dt, d.v1 - dt); }
    }
    function follow() {                           // held at the edge of the line: it slides along
      edge = 0; if (!d || d.kind === 'pan' || !d.moved) return;
      const g = geom(fine), out = d.last < g.x + 10 ? -1 : d.last > g.x + g.w - 10 ? 1 : 0;
      if (!out) return;
      const step = out * (s.v1 - s.v0) * 0.012; setView(s.v0 + step, s.v1 + step); dragTo(d.last);
      edge = requestAnimationFrame(follow);
    }
    fine.onpointerdown = e => {
      if (!s?.dur) return;
      hold(fine, e); const x = at(fine, e); fingers.set(e.pointerId, x);
      if (fingers.size === 2) {                   // two fingers: zoom
        if (d?.moved && d.kind !== 'pan') setPart(d.a, d.b);
        stopEdge(); d = null; const [p, q] = [...fingers.values()];
        pinch = { gap: Math.max(20, Math.abs(p - q)), span: s.v1 - s.v0, t: tOf(fine, (p + q) / 2) }; return;
      }
      if (fingers.size > 2) return;
      const xa = xOf(fine, s.a), xb = xOf(fine, s.b), da = Math.abs(x - (xa - KNOB / 2)), db = Math.abs(x - (xb + KNOB / 2));
      const kind = Math.min(da, db) <= 22 ? (da < db ? 'a' : 'b') : x > xa && x < xb ? 'move' : 'pan';
      const from = kind === 'b' ? xb : kind === 'pan' ? x : xa;
      d = { kind, x, last: x, off: x - from, moved: false, a: s.a, b: s.b, v0: s.v0, v1: s.v1 };
    };
    fine.onpointermove = e => {
      if (!fingers.has(e.pointerId)) return;
      const x = at(fine, e); fingers.set(e.pointerId, x);
      if (pinch && fingers.size >= 2) {
        const [p, q] = [...fingers.values()], g = geom(fine);
        const span = clamp(pinch.span * pinch.gap / Math.max(20, Math.abs(p - q)), Math.min(MIN_VIEW, s.dur), s.dur);
        const v0 = pinch.t - ((p + q) / 2 - g.x) / g.w * span; setView(v0, v0 + span); return;
      }
      if (!d) return;
      if (!d.moved && Math.abs(x - d.x) < 5) return;
      d.moved = true; d.last = x; dragTo(x); if (!edge) edge = requestAnimationFrame(follow);
    };
    fine.onpointerup = fine.onpointercancel = e => {
      if (!fingers.delete(e.pointerId)) return;
      stopEdge();
      if (pinch) { if (!fingers.size) pinch = null; return; }
      if (!d) return;
      const was = d; d = null;
      if (!was.moved) { if (e.type === 'pointerup') seek(tOf(fine, was.x), true); }        // a tap: jump there
      else if (was.kind !== 'pan') seek(was.kind === 'b' ? Math.max(s.a, s.b - 2) : s.a, true);
    };
    fine.onwheel = e => { if (!s?.dur) return; e.preventDefault(); zoom(e.deltaY < 0 ? 0.8 : 1.25, tOf(fine, at(fine, e))); };
  }
  function hold(el, e) { try { el.setPointerCapture(e.pointerId); } catch { } e.preventDefault(); document.activeElement?.blur?.(); }

  // YouTube's player --------------------------------------------------------------------------------------
  let api = null;
  function loadApi() {
    return api ||= new Promise((ok, no) => {
      if (window.YT?.Player) return ok();
      window.onYouTubeIframeAPIReady = ok;
      const x = document.createElement('script'); x.src = 'https://www.youtube.com/iframe_api';
      x.onerror = () => { api = null; x.remove(); no(new Error('no player')); };
      document.head.appendChild(x);
    });
  }
  const playing = () => s?.state === 1 || s?.state === 3;
  function seek(t, now) {                         // while dragging: a few seeks a second; `now` = the exact one
    s.t = t; s.stopAt = null; draw(); if (!s.ready) return;
    const go = () => {
      seekT = 0; if (!s?.ready) return;
      s.hush = Date.now() + 500;                  // the player still reports the old time for a moment
      if (s.started) yt.seekTo(s.t, true); else yt.cueVideoById({ videoId: s.id, startSeconds: s.t });
    };
    if (now) { clearTimeout(seekT); go(); } else if (!seekT) seekT = setTimeout(go, s.started ? 220 : 500);
  }
  function play(part) {
    if (!s.ready) return;
    if (playing()) { yt.pauseVideo(); s.stopAt = null; return; }
    if (part) { seek(s.a, true); s.stopAt = s.b; }
    yt.playVideo();
  }
  function onState(e) {
    if (!s) return;
    s.state = e.data; if (e.data === 1) { s.started = true; clearTimeout(watchdog); }
    $('#trPlay').textContent = playing() ? 'Pause' : 'Play';
    $('#trHint').classList.toggle('hidden', !!s.started || !s.ready); drawCrop(); gotLength();
  }
  function gotLength() {
    if (!s || s.dur || !yt?.getDuration) return;
    const d = yt.getDuration(); if (!(d > 0)) return;
    s.dur = d; const len = Math.min(d, s.mode === 'range' ? clamp(d / 4, 60, LIMITS.range[2]) : LIMITS.manual[2]); s.a = 0; s.b = len; s.v0 = 0; s.v1 = d;
    $('#trLines').classList.remove('hidden'); $('#trWait').classList.add('hidden');
    s.mode === 'manual' ? fitPart() : setView(0, Math.min(d, len * 1.6));
  }
  function tick() {
    if (!s?.ready) return;
    gotLength();
    if (seekT || Date.now() < (s.hush || 0) || !s.started) return;
    const t = yt.getCurrentTime?.(); if (!(t >= 0)) return;
    if (s.stopAt && playing() && t >= s.stopAt) { yt.pauseVideo(); s.stopAt = null; }
    if (Math.abs(t - s.t) > 0.04) { s.t = t; draw(); }
  }
  function noVideo(why) {                         // can't be shown here: the two time boxes still work
    if (!s || s.dur) return;
    s.typed = true; if (!s.b) { s.a = 0; s.b = LIMITS[s.mode][2]; }
    $('#trWait').textContent = why + ' You can still type the start and end time below.';
    $('#trWait').classList.remove('hidden'); $('#trHint').classList.add('hidden'); draw();
  }

  // crop box: what the clip keeps (same maths as the laptop's crop_rect; drag to move, pinch to tighten) ----
  function cropRect() {                           // fractions of a 16:9 picture
    const asp = ASPECT[opts.format] || 9 / 16, w = Math.min(16 / 9, asp) / s.cz, h = w / asp, W = w / (16 / 9);
    return { x: clamp(s.cx - W / 2, 0, 1 - W), y: s.cz <= 1.001 ? (1 - h) * 0.35 : clamp(s.cy - h / 2, 0, 1 - h), w: W, h };
  }
  function drawCrop() {
    const on = s.mode === 'manual' && s.layout === 'center', el = $('#trCrop');
    el.classList.toggle('hidden', !on); el.classList.toggle('live', on && !!s.started);
    if (!on) return;
    const r = cropRect(), b = el.firstElementChild;
    s.cx = r.x + r.w / 2; if (s.cz > 1.001) s.cy = r.y + r.h / 2;
    Object.assign(b.style, { left: r.x * 100 + '%', top: r.y * 100 + '%', width: r.w * 100 + '%', height: r.h * 100 + '%' });
  }
  function wireCrop() {
    const el = $('#trCrop'), f = new Map(); let d = null;
    const gap = () => { const [p, q] = [...f.values()]; return Math.max(20, Math.hypot(p.x - q.x, p.y - q.y)); };
    const begin = () => { d = f.size === 1 ? { p: { ...[...f.values()][0] }, cx: s.cx, cy: s.cy } : f.size === 2 ? { gap: gap(), cz: s.cz } : null; };
    el.onpointerdown = e => { hold(el, e); f.set(e.pointerId, { x: e.clientX, y: e.clientY }); begin(); if (d) d.tap = f.size === 1; };
    el.onpointermove = e => {
      if (!f.has(e.pointerId)) return; f.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (!d) return;
      if (d.gap) s.cz = clamp(d.cz * d.gap / gap(), 1, 3);                    // fingers apart: a bigger box
      else {
        const dx = e.clientX - d.p.x, dy = e.clientY - d.p.y; if (d.tap && Math.hypot(dx, dy) < 5) return;
        d.tap = false; s.cx = d.cx + dx / el.clientWidth; s.cy = d.cy + dy / el.clientHeight;
      }
      drawCrop();
    };
    el.onpointerup = el.onpointercancel = e => {
      const tap = d?.tap && e.type === 'pointerup'; f.delete(e.pointerId); begin(); if (tap) play(false);
    };
  }

  // open / close / send -----------------------------------------------------------------------------------
  function open(mode, url) {
    const id = ytId(url), manual = mode === 'manual';
    const lay = LAYS.some(l => l[0] === opts.layout) ? opts.layout : 'fit';
    s = { mode, url, id, dur: 0, a: 0, b: LIMITS[mode][2], v0: 0, v1: 1, t: 0, state: -1, layout: lay, cx: 0.5, cy: 0.5, cz: 1 };
    const me = s;
    $('#trTitle').textContent = manual ? 'Trim your clip' : 'Where should the AI look?';
    $('#trLab').textContent = manual ? 'Your clip' : 'The AI looks here';
    $('#trGo').textContent = manual ? 'Make clip' : 'Make clips';
    $('#trOwn').classList.toggle('hidden', !manual); $('#trHook').value = '';
    $('#trLines').classList.add('hidden'); $('#trHint').classList.add('hidden');
    $('#trWait').classList.remove('hidden'); $('#trWait').textContent = 'Opening the video...';
    $('#trPlay').textContent = 'Play'; setMsg($('#trMsg'), '');
    $('#trVideo').innerHTML = '<div id="trYt"></div>';
    $('#trLays').innerHTML = LAYS.map(([k, n]) => `<button data-k="${k}" class="${k === lay ? 'on' : ''}">${n}</button>`).join('');
    $('#trimmer').classList.remove('hidden'); $('#trimmer').scrollTop = 0; document.body.classList.add('noscroll');
    layTip(); drawCrop(); draw();
    poll = setInterval(tick, 200);
    if (!id) return noVideo('Only YouTube videos can be shown here.');
    watchdog = setTimeout(() => { if (s === me && !me.ready) noVideo("The video didn't open."); }, 15000);
    loadApi().then(() => {
      if (s !== me) return;
      yt = new YT.Player('trYt', { videoId: id, width: '100%', height: '100%',
        playerVars: { playsinline: 1, controls: 0, rel: 0, fs: 0, disablekb: 1, iv_load_policy: 3, origin: location.origin },
        events: {
          onReady: () => {
            if (s !== me) return;
            me.ready = true; $('#trHint').classList.remove('hidden'); gotLength();
            if (!me.dur) $('#trWait').textContent = 'Tap the video to start it.';
          },
          onStateChange: e => { if (s === me) onState(e); },
          onError: () => { if (s === me) noVideo("This video can't be played inside other apps."); } } });
    }).catch(() => { if (s === me) noVideo("The video didn't open. Check your internet."); });
  }
  function close() {
    if (!s) return;
    clearInterval(poll); clearTimeout(seekT); clearTimeout(watchdog); seekT = 0;
    try { yt?.destroy(); } catch { } yt = null; s = null;
    $('#trVideo').innerHTML = ''; $('#trimmer').classList.add('hidden'); document.body.classList.remove('noscroll');
  }
  function layTip() {
    $('#trTip').textContent = { fit: 'Whole picture on a blurred background', fit_big: 'Bigger picture on a blurred background',
      center: 'Play once, then drag the white box. Pinch it to resize.', fit_black: 'Whole picture on black',
      auto: 'The frame follows who talks' }[s.layout];
  }
  function typed() {
    const a = parse($('#trFrom').value), b = parse($('#trTo').value);
    if (a !== null && b !== null) {
      if (s.dur) {
        const [lo, hi] = limits(), a2 = clamp(a, 0, s.dur - lo); setPart(a2, clamp(b, a2 + lo, Math.min(s.dur, a2 + hi)));
        if (s.a < s.v0 || s.b > s.v1) fitPart(); seek(s.a, true);
      } else { s.a = a; s.b = b; }
    }
    draw();
  }
  function edgeHere(which) {                      // Set start here / Set end here
    if (!s.dur) return;
    const [lo, hi] = limits(), len = s.b - s.a, t = s.t;
    if (which === 'a') { const a = Math.min(t, s.dur - lo), keep = s.b - a >= lo && s.b - a <= hi; setPart(a, keep ? s.b : Math.min(s.dur, a + len)); }
    else { const b = Math.max(t, lo), keep = b - s.a >= lo && b - s.a <= hi; setPart(keep ? s.a : Math.max(0, b - len), b); }
    if (s.a < s.v0 || s.b > s.v1) fitPart();
  }
  async function send() {
    const r1 = x => Math.round(x * 100) / 100, me = s;
    const extra = s.mode === 'range' ? { mode: 'range', range: [r1(s.a), r1(s.b)] }
      : { mode: 'manual', clip: { start: r1(s.a), end: r1(s.b), hook: $('#trHook').value.trim(), layout: s.layout,
        ...(s.layout === 'center' ? { crop_x: +s.cx.toFixed(4), crop_y: +s.cy.toFixed(4), crop_zoom: +s.cz.toFixed(3) } : {}) } };
    try { yt?.pauseVideo?.(); } catch { }
    s.sending = true; draw(); setMsg($('#trMsg'), 'Sending to the cloud...');
    try { await submit(s.url, extra); if (s === me) close(); }
    catch (e) { if (s === me) { s.sending = false; draw(); setMsg($('#trMsg'), e.message, 'err'); } }
  }
  function wire() {
    wireLines(); wireCrop();
    $('#trClose').onclick = close; $('#trGo').onclick = send;
    $('#trPlay').onclick = () => play(false); $('#trPart').onclick = () => { if (playing()) yt.pauseVideo(); s.state = 2; play(true); };
    $('#trStart').onclick = () => edgeHere('a'); $('#trEnd').onclick = () => edgeHere('b');
    $('#trOut').onclick = () => zoom(1.6); $('#trIn').onclick = () => zoom(1 / 1.6);
    $('#trFit').onclick = fitPart; $('#trAll').onclick = () => setView(0, s.dur);
    $('#trZoom').oninput = e => zoom(s.dur * (Math.min(0.999, MIN_VIEW / s.dur)) ** (e.target.value / 1000) / (s.v1 - s.v0));
    for (const id of ['#trFrom', '#trTo']) { $(id).onchange = typed; $(id).onblur = draw; $(id).onkeydown = e => { if (e.key === 'Enter') e.target.blur(); }; }
    $('#trLays').onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      s.layout = b.dataset.k; [...$('#trLays').children].forEach(x => x.classList.toggle('on', x === b)); layTip(); drawCrop();
    };
    window.addEventListener('resize', draw);
  }
  return { open, close, wire, fmt, parse, get state() { return s; }, get player() { return yt; } };
})();
