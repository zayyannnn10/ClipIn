/* ClipIn phone app. Talks only to GitHub: starts a cloud run with the link, follows its steps for live
   progress, and shows the finished clips from the `clips` branch. No AI keys on the phone. */
'use strict';
const VERSION = '1.11.0';
const $ = s => document.querySelector(s);
const store = {
  get(k, d) { try { const v = JSON.parse(localStorage.getItem('clipin.' + k)); return v ?? d; } catch { return d; } },
  set(k, v) { localStorage.setItem('clipin.' + k, JSON.stringify(v)); },
  del(k) { localStorage.removeItem('clipin.' + k); },
};

// same lists as the laptop app (core/templates.py, core/captions.py) ------------------------------------
const TEMPLATES = [
  { id: 'viral', name: 'Viral Pop', desc: 'Yellow word pop, zoom cuts, progress bar', caption_style: 'Bold Pop', zoom: true, bar: true, bar_color: 'FFD400' },
  { id: 'hype', name: 'Hype', desc: 'One huge word at a time, fast zooms', caption_style: 'One Word', zoom: true, bar: true, bar_color: 'FF7A1A' },
  { id: 'hustle', name: 'Hustle', desc: 'Two-tone punchy words, zoom cuts', caption_style: 'Two Tone', zoom: true },
  { id: 'podcast', name: 'Podcast', desc: 'Calm clean captions, no effects', caption_style: 'Clean' },
  { id: 'neon', name: 'Neon Night', desc: 'Glowing green words, green bar', caption_style: 'Neon', zoom: true, bar: true, bar_color: '39FF88' },
  { id: 'fun', name: 'Fun', desc: 'Colourful playful words', caption_style: 'Rainbow', zoom: true },
  { id: 'aesthetic', name: 'Aesthetic', desc: 'Soft pink lowercase', caption_style: 'Pastel', bar: true, bar_color: 'F9A8D4' },
  { id: 'duo', name: 'Podcast Duo', desc: 'Split screen: one person per half', layout: 'split_two', caption_style: 'Bold Pop', bar: true },
  { id: 'reaction', name: 'Face + Scene', desc: 'Speaker on top, full shot below', layout: 'split_wide', caption_style: 'Two Tone' },
  { id: 'cinematic', name: 'Cinematic', desc: 'Full shot on blur, small subtitles', layout: 'fit', caption_style: 'Subtitle', hook_on: false },
  { id: 'square', name: 'Square Feed', desc: '1:1 on black, boxed captions', format: '1:1', layout: 'fit_black', caption_style: 'Boxed' },
  { id: 'wide', name: 'YouTube Wide', desc: '16:9 for normal videos', format: '16:9', layout: 'fit_black', caption_style: 'Clean', hook_on: false },
];
// format and layout are not in TPL_BASE: a caption template keeps the framing you picked
const TPL_BASE = { caption_style: 'Bold Pop', hook_on: true, tease_on: true, zoom: false, bar: false, bar_color: 'FFFFFF' };
const CAPTIONS = ['Bold Pop', 'Two Tone', 'One Word', 'Neon', 'Fire', 'Ice', 'Rainbow', 'Pastel', 'Karaoke', 'Boxed',
  'Typewriter', 'Clean', 'Subtitle', 'None'];
const LENGTHS = [['auto', 'Auto'], ['15-30', '15–30 s'], ['30-60', '30–60 s'], ['60-90', '60–90 s']];
const COUNTS = [[3, '3'], [6, '6'], [9, '9'], [12, '12'], [20, '20'], [30, '30'], [40, '40']];
const FORMATS = [['9:16', '9:16'], ['1:1', '1:1'], ['16:9', '16:9']];
const LAYOUTS = [['auto', 'Follow'], ['fit', 'Blur'], ['fit_big', 'Big'], ['split_two', 'Split'],
  ['split_wide', 'Face+shot'], ['fit_black', 'Black'], ['center', 'Center']];
const LAYOUT_CARDS = [  // what each layout does, for the visual picker
  ['auto', 'Follow speaker', 'Camera follows who talks'], ['fit', 'Full + blur', 'Whole video, blurred fill'],
  ['fit_big', 'Big + blur', 'Bigger video, blurred fill'], ['split_two', 'Split: 2 people', 'One person per half'],
  ['split_wide', 'Face + scene', 'Speaker top, scene below'], ['fit_black', 'Full + black', 'Whole video, black bars'],
  ['center', 'Center', 'Middle of the frame']];
const MODES = [  // what to make: button text, what it does, what the big button says
  ['ai', 'AI picks the best clips', 'The AI looks at the whole video.', 'Get clips'],
  ['range', 'AI picks in a time range', 'The video opens first. Pick a part, and the AI only looks there.', 'Open video'],
  ['manual', "I'll trim one clip myself", 'The video opens in the trimmer. You pick the part, no AI picking.', 'Open trimmer']];
const LANGS = [['auto', 'Any language'], ['en', 'English'], ['ur', 'Urdu'], ['hi', 'Hindi'], ['ar', 'Arabic'],
  ['es', 'Spanish'], ['fr', 'French'], ['de', 'German'], ['pt', 'Portuguese'], ['tr', 'Turkish']];
const STEPS = [  // workflow step name, weight, what the phone says
  ['Get ready', 2, 'Starting a cloud computer'], ['Install tools', 10, 'Starting a cloud computer'],
  ['Download', 15, 'Downloading the video'], ['Transcribe', 18, 'Listening to every word'],
  ['Find moments', 8, 'AI is finding the best moments'], ['Render clips', 40, 'Making your clips'],
  ['Publish', 7, 'Saving your clips'],
];
const slug = n => n.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
const capImg = n => `captions/${slug(n)}.png`;

let cfg = store.get('cfg', null);           // {o, r, t, priv, branch}
let opts = store.get('opts', null) || { template: 'viral', length: 'auto', count: 6, language: 'auto', focus: '',
  format: '9:16', layout: 'auto', ...TPL_BASE, ...TEMPLATES[0] };
delete opts.id; delete opts.name; delete opts.desc;
if (!store.get('hooks17', false)) {          // 1.7: tight clips with a hook-first opening by default
  opts.length = 'auto'; opts.tease_on = true; store.set('opts', opts); store.set('hooks17', true);
}
let pending = store.get('pending', []);     // jobs started from this phone and not finished yet
let index = store.get('index', []);         // finished jobs (from the clips branch)
const results = store.get('results', {});   // job -> result.json (finished results never change)
const media = new Map();                    // path -> object URL (private repos)

// helpers -------------------------------------------------------------------------------------------------
function toast(msg, ms = 2600) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), ms);
}
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function ago(ms) {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return 'just now'; if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`; return new Date(ms).toLocaleDateString();
}
function mmss(sec) { sec = Math.round(sec || 0); return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`; }
function setMsg(el, text, kind = '') { el.textContent = text; el.className = 'msg ' + kind; }

async function gh(path, { method = 'GET', body, raw = false } = {}) {
  let r;
  try {
    r = await fetch('https://api.github.com' + path, {
      method, cache: 'no-store', body: body ? JSON.stringify(body) : undefined,
      headers: { Authorization: 'Bearer ' + cfg.t, 'X-GitHub-Api-Version': '2022-11-28',
        Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
        ...(body ? { 'Content-Type': 'application/json' } : {}) },
    });
  } catch { throw new Error('No internet connection.'); }
  if (r.status === 401) throw new Error('The connect code stopped working. Make a new one on the laptop (Settings → Phone).');
  if (r.status === 404 && raw) return null;
  if (!r.ok) {
    let m = ''; try { m = (await r.json()).message; } catch { }
    throw new Error(m ? `GitHub: ${m}` : `GitHub error ${r.status}`);
  }
  if (r.status === 204) return true;
  return raw ? r.text() : r.json();
}
const repo = () => `/repos/${cfg.o}/${cfg.r}`;

async function mediaUrl(path) {
  if (!cfg.priv) return `https://raw.githubusercontent.com/${cfg.o}/${cfg.r}/clips/${path}`;
  if (media.has(path)) return media.get(path);
  const r = await fetch(`https://api.github.com${repo()}/contents/${path}?ref=clips`, {
    headers: { Authorization: 'Bearer ' + cfg.t, Accept: 'application/vnd.github.raw+json' } });
  if (!r.ok) throw new Error('Clip not found');
  const u = URL.createObjectURL(await r.blob()); media.set(path, u); return u;
}

// connect -------------------------------------------------------------------------------------------------
function decodeCode(text) {
  const m = text.trim().match(/clipin1\.([A-Za-z0-9_-]+)/);
  if (!m) throw new Error("That isn't a ClipIn connect code.");
  const b = m[1].replace(/-/g, '+').replace(/_/g, '/');
  const j = JSON.parse(decodeURIComponent(escape(atob(b + '==='.slice((b.length + 3) % 4)))));
  if (!j.o || !j.r || !j.t) throw new Error('The code is incomplete. Copy all of it.');
  return j;
}
async function connect() {
  const msg = $('#connectMsg');
  let c;
  try { c = decodeCode($('#code').value); } catch (e) { setMsg(msg, e.message, 'err'); return; }
  $('#connectBtn').disabled = true; setMsg(msg, 'Checking...');
  const prev = cfg; cfg = c;
  try {
    const info = await gh(repo());
    await gh(`${repo()}/actions/workflows/clip.yml`);
    cfg = { o: c.o, r: c.r, t: c.t, priv: !!info.private, branch: info.default_branch || 'main' };
    store.set('cfg', cfg);
    setMsg(msg, 'Connected!', 'ok');
    setTimeout(showApp, 400);
  } catch (e) {
    cfg = prev;
    setMsg(msg, e.message.includes('Not Found') ? "Can't find the ClipIn cloud with this code. Check the repository name and token." : e.message, 'err');
  } finally { $('#connectBtn').disabled = false; }
}

// create tab ----------------------------------------------------------------------------------------------
function seg(el, items, key, onPick) {
  el.innerHTML = items.map(([v, t]) => `<button data-v="${esc(v)}" class="${String(opts[key]) === String(v) ? 'on' : ''}">${esc(t)}</button>`).join('');
  el.onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    const v = items.find(i => String(i[0]) === b.dataset.v)[0];
    opts[key] = v; saveOpts(); [...el.children].forEach(x => x.classList.toggle('on', x === b)); onPick && onPick();
  };
}
function saveOpts() { store.set('opts', opts); }
function custom() { if (opts.template) { opts.template = ''; saveOpts(); drawTemplates(); } }
function drawTemplates() {
  $('#templates').innerHTML = TEMPLATES.map(t => `<div class="tpl ${opts.template === t.id ? 'on' : ''}" data-id="${t.id}">
    <img src="${capImg(t.caption_style)}" alt="" loading="lazy"><b>${esc(t.name)}</b><span>${esc(t.desc)}</span></div>`).join('');
}
function drawMode() {
  const m = MODES.find(x => x[0] === opts.mode) || MODES[0];
  $('#modes').innerHTML = MODES.map(x => `<button data-m="${x[0]}" class="${x === m ? 'on' : ''}"><b>${esc(x[1])}</b><span>${esc(x[2])}</span></button>`).join('');
  $('#goBtn').textContent = m[3];
}
function drawOptions() {
  drawMode();
  drawTemplates();
  seg($('#seg-length'), LENGTHS, 'length');
  seg($('#seg-count'), COUNTS, 'count');
  seg($('#seg-format'), FORMATS, 'format', custom);
  seg($('#seg-layout'), LAYOUTS, 'layout', custom);
  $('#captionGrid').innerHTML = CAPTIONS.map(n => `<div class="cap ${opts.caption_style === n ? 'on' : ''}" data-n="${esc(n)}">
    ${n === 'None' ? '<div style="aspect-ratio:16/10;display:flex;align-items:center;justify-content:center">—</div>' : `<img src="${capImg(n)}" alt="" loading="lazy">`}${esc(n === 'None' ? 'No captions' : n)}</div>`).join('');
  $('#opt-hook').checked = !!opts.hook_on; $('#opt-zoom').checked = !!opts.zoom; $('#opt-bar').checked = !!opts.bar;
  $('#opt-tease').checked = opts.tease_on !== false;
  $('#opt-lang').innerHTML = LANGS.map(([v, t]) => `<option value="${v}" ${opts.language === v ? 'selected' : ''}>${t}</option>`).join('');
  $('#opt-focus').value = opts.focus || '';
}
function ytId(url) { const m = (url || '').match(/(?:youtu\.be\/|v=|\/shorts\/|\/live\/|\/embed\/)([A-Za-z0-9_-]{11})/); return m ? m[1] : null; }
function layoutPreview(kind, img) {        // the video's thumbnail framed like the layout will frame it
  const bg = `background-image:url('${img}')`;
  const blur = `<div class="lp-blur" style="${bg}"></div>`;
  switch (kind) {
    case 'auto': return `<div class="lp-cover" style="${bg}"></div><i class="lp-follow"></i>`;
    case 'center': return `<div class="lp-cover" style="${bg}"></div>`;
    case 'fit': return `${blur}<div class="lp-fit" style="${bg}"></div>`;
    case 'fit_big': return `${blur}<div class="lp-fit big" style="${bg}"></div>`;
    case 'fit_black': return `<div class="lp-fit" style="${bg}"></div>`;
    case 'split_two': return `<div class="lp-half" style="${bg};background-position:28% center"></div><div class="lp-half bot" style="${bg};background-position:72% center"></div><i class="lp-seam"></i>`;
    case 'split_wide': return `<div class="lp-half" style="${bg}"></div><div class="lp-half bot">${blur}<div class="lp-fit" style="${bg}"></div></div><i class="lp-seam"></i>`;
  }
  return '';
}
function drawLayouts() {
  const id = ytId($('#url').value);
  $('#layoutWrap').classList.toggle('hidden', !id);
  if (!id) return;
  const img = `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
  $('#layouts').innerHTML = LAYOUT_CARDS.map(([k, name, sub]) => `<div class="lcard ${opts.layout === k ? 'on' : ''}" data-k="${k}">
      <div class="lp">${layoutPreview(k, img)}</div><b>${esc(name)}</b><span>${esc(sub)}</span></div>`).join('');
}
function wireOptions() {
  $('#url').addEventListener('input', () => { clearTimeout(drawLayouts.t); drawLayouts.t = setTimeout(drawLayouts, 300); });
  $('#layouts').onclick = e => {
    const c = e.target.closest('.lcard'); if (!c) return;
    opts.layout = c.dataset.k; saveOpts(); custom(); drawOptions(); drawLayouts();
  };
  $('#templates').onclick = e => {
    const c = e.target.closest('.tpl'); if (!c) return;
    const t = TEMPLATES.find(x => x.id === c.dataset.id);
    Object.assign(opts, TPL_BASE, t, { template: t.id }); delete opts.id; delete opts.name; delete opts.desc;
    saveOpts(); drawOptions(); toast(`${t.name} template`);
  };
  $('#captionGrid').onclick = e => {
    const c = e.target.closest('.cap'); if (!c) return;
    opts.caption_style = c.dataset.n; saveOpts(); custom(); drawOptions();
  };
  for (const [id, key] of [['#opt-hook', 'hook_on'], ['#opt-tease', 'tease_on'], ['#opt-zoom', 'zoom'], ['#opt-bar', 'bar']])
    $(id).onchange = e => { opts[key] = e.target.checked; saveOpts(); custom(); };
  $('#opt-lang').onchange = e => { opts.language = e.target.value; saveOpts(); };
  $('#opt-focus').oninput = e => { opts.focus = e.target.value; saveOpts(); };
  $('#niche').value = store.get('niche', '');
  $('#niche').oninput = e => store.set('niche', e.target.value);
  $('#pasteBtn').onclick = async () => {
    try { const t = (await navigator.clipboard.readText()).trim(); if (t) { $('#url').value = t; drawLayouts(); } else toast('Clipboard is empty'); }
    catch { toast('Long-press the box and tap Paste'); $('#url').focus(); }
  };
  $('#modes').onclick = e => { const b = e.target.closest('button'); if (b) { opts.mode = b.dataset.m; saveOpts(); drawMode(); setMsg($('#goMsg'), ''); } };
  Trim.wire();
  $('#goBtn').onclick = start;
  $('#url').onkeydown = e => { if (e.key === 'Enter') start(); };
}

async function start() {
  const url = $('#url').value.trim(), msg = $('#goMsg');
  if (!/^https?:\/\/\S+$/i.test(url)) { setMsg(msg, 'Paste a video link first (https://...).', 'err'); return; }
  if (opts.mode === 'range' || opts.mode === 'manual') { setMsg(msg, ''); $('#url').blur(); Trim.open(opts.mode, url); return; }
  if (pending.some(p => p.url === url && Date.now() - p.created < 60e3)) { toast('Already making clips from this link'); showTab('clips'); return; }
  $('#goBtn').disabled = true; setMsg(msg, 'Sending to the cloud...');
  try { await submit(url, { mode: 'ai' }); setMsg(msg, ''); }
  catch (e) { setMsg(msg, e.message, 'err'); }
  finally { $('#goBtn').disabled = false; }
}
async function submit(url, extra) {               // start the cloud job (throws with a readable message)
  const job = 'j' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const payload = { url, length: opts.length, count: opts.count, format: opts.format, layout: opts.layout,
    caption_style: opts.caption_style, hook_on: opts.hook_on, tease_on: opts.tease_on !== false, zoom: opts.zoom,
    bar: opts.bar, bar_color: opts.bar_color, language: opts.language, focus: (opts.focus || '').trim(),
    niche: String(store.get('niche', '')).trim(), template: opts.template, ...extra };
  await gh(`${repo()}/actions/workflows/clip.yml/dispatches`, { method: 'POST',
    body: { ref: cfg.branch || 'main', inputs: { job, options: JSON.stringify(payload) } } });
  pending.unshift({ job, url, created: Date.now(), stage: 'Waiting for a cloud computer', pct: 0 });
  store.set('pending', pending);
  $('#url').value = ''; drawLayouts();
  toast('Started! It shows in Clips. You can leave the app.', 3500);
  drawActive(); showTab('clips'); schedule(3000);
}

const ACTIVE = new Set(['working', 'laptop', 'laptop-working']);    // jobs still being made
const activeJobs = () => index.filter(j => ACTIVE.has(j.status));
const finishedJobs = () => index.filter(j => !ACTIVE.has(j.status));
function stageOf(j) {
  if (j.status === 'laptop') return '💻 Sent to your laptop — it starts within a few seconds (ClipIn must be open)';
  return (j.status === 'laptop-working' ? '💻 ' : '') + (j.stage || 'Working');
}
function drawActive() {
  const act = activeJobs();
  $('#activeWrap').classList.toggle('hidden', !pending.length && !act.length);
  $('#active').innerHTML = act.map(j => `<div class="job-live">
      <div class="t">${esc(j.title || 'Video')}<button class="cancel" data-cancel="${esc(j.job)}">Cancel</button></div>
      <div class="bar ${j.total ? '' : 'indet'}"><i style="width:${j.total ? Math.round(100 * (j.clips || 0) / j.total) : 0}%"></i></div>
      <div class="s"><span>${esc(stageOf(j))}</span><span>${j.created ? ago(j.created * 1000) : ''}</span></div>
    </div>`).join('') + pending.map(p => `<div class="job-live">
      <div class="t">${esc(p.title || p.url)}<button class="cancel" data-cancel="${esc(p.job)}">Cancel</button></div>
      <div class="bar ${p.pct ? '' : 'indet'}"><i style="width:${Math.round((p.pct || 0) * 100)}%"></i></div>
      <div class="s"><span>${esc(p.stage || 'Starting')}</span><span>${p.pct ? Math.round(p.pct * 100) + '%' : ''} · ${ago(p.created)}</span></div>
    </div>`).join('');
  $('#active').onclick = e => { const c = e.target.closest('[data-cancel]'); if (c) cancelJob(c.dataset.cancel); else showTab('clips'); };
  const n = pending.length + act.length;
  const b = $('#badge'); b.textContent = n; b.classList.toggle('hidden', !n);
}

// following jobs ------------------------------------------------------------------------------------------
let timer = null, busy = false;
function schedule(ms) { clearTimeout(timer); timer = setTimeout(tick, ms); }
function onClipsTab() { return !$('#tab-clips').classList.contains('hidden'); }
async function tick() {
  if (busy || !cfg) return; busy = true;
  try {
    const was = new Map(activeJobs().map(j => [j.job, j]));
    if (pending.length || was.size) await loadIndex();
    if (pending.length) {
      const runs = (await gh(`${repo()}/actions/workflows/clip.yml/runs?per_page=30&event=workflow_dispatch`)).workflow_runs || [];
      for (const p of pending) {
        const run = runs.find(r => r.display_title === 'clip ' + p.job);
        if (!run) { if (Date.now() - p.created > 10 * 60e3) p.dead = true; continue; }
        if (['queued', 'waiting', 'pending'].includes(run.status)) { p.stage = 'Waiting for a free cloud computer'; p.pct = 0.01; continue; }
        if (run.status === 'completed') { p.done = p.done || Date.now(); p.conclusion = run.conclusion; continue; }
        p.stage = 'Checking the video'; p.pct = 0.03;
      }
      const known = new Set(index.map(j => j.job));
      pending = pending.filter(p => {
        if (known.has(p.job)) {
          const j = index.find(x => x.job === p.job);
          if (j.status === 'laptop') toast('💻 Your laptop is making these clips (YouTube only allows home internet)', 4500);
          return false;
        }
        if (p.done && Date.now() - p.done > 90e3) { notePhoneError(p, `The cloud run ${p.conclusion || 'stopped'} without saving clips.`); return false; }
        if (p.dead) { notePhoneError(p, 'GitHub never started this job. Check Actions are enabled for the repository.'); return false; }
        return true;
      });
      store.set('pending', pending);
    }
    for (const [id, old] of was) {                // a job finished, or new clips arrived
      const now = index.find(j => j.job === id);
      if (now && !ACTIVE.has(now.status)) toast(now.error ? 'A video failed — see the Clips tab' : 'All your clips are ready 🎬', 3500);
      else if (now && (now.clips || 0) > (old.clips || 0)) toast(`Clip ${now.clips} is ready`, 2200);
    }
    drawActive();
    if (onClipsTab()) drawJobs();
  } catch (e) { console.warn(e); $('#cloudState').textContent = 'offline'; }
  finally { busy = false; }
  const live = pending.length || activeJobs().length;
  schedule(live ? (document.hidden ? 30000 : 8000) : 60000);
}
const b64 = t => btoa(unescape(encodeURIComponent(t)));
const unb64 = t => decodeURIComponent(escape(atob(t.replace(/\n/g, ''))));
async function cancelJob(job) {
  if (!confirm('Stop making clips from this video?')) return;
  toast('Cancelling...');
  try {
    // 1) stop the cloud computer if it's still running this job
    const runs = (await gh(`${repo()}/actions/workflows/clip.yml/runs?per_page=30`)).workflow_runs || [];
    const run = runs.find(r => r.display_title === 'clip ' + job && r.status !== 'completed');
    if (run) await gh(`${repo()}/actions/runs/${run.id}/cancel`, { method: 'POST' }).catch(() => { });
    // 2) mark it cancelled, so the laptop (or the cloud) stops and nothing more is saved for it
    for (let attempt = 0; attempt < 4; attempt++) {
      const f = await gh(`${repo()}/contents/index.json?ref=clips`).catch(() => null);
      if (!f) break;                              // no clips branch yet: the job only existed on this phone
      const list = JSON.parse(unb64(f.content));
      const e = list.find(x => x.job === job);
      if (!e) break;
      e.status = 'cancelled'; e.stage = ''; e.error = '';
      try {
        await gh(`${repo()}/contents/index.json`, { method: 'PUT', body: { message: `cancel ${job}`, branch: 'clips',
          sha: f.sha, content: b64(JSON.stringify(list, null, 1)) } });
        break;
      } catch (err) { if (attempt === 3) throw err; await new Promise(r => setTimeout(r, 1500)); }
    }
    pending = pending.filter(p => p.job !== job); store.set('pending', pending);
    const local = index.find(x => x.job === job);
    if (local) local.status = 'cancelled';
    else index.unshift({ job, title: 'Cancelled video', created: Date.now() / 1000, clips: 0, status: 'cancelled', local: true });
    store.set('index', index);
    drawActive(); drawJobs(); toast('Cancelled');
  } catch (e) { toast("Couldn't cancel: " + e.message, 4000); }
}

async function clearJobs(ids, ask = true) {
  if (!ids.length) return;
  if (ask && !confirm(ids.length > 1 ? `Clear ${ids.length} finished videos from this list? Their clips are deleted too.`
    : 'Clear this video from the list? Its clips are deleted too.')) return;
  try {
    for (let attempt = 0; attempt < 4; attempt++) {
      const f = await gh(`${repo()}/contents/index.json?ref=clips`).catch(() => null);
      if (!f) break;
      const list = JSON.parse(unb64(f.content));
      const keep = list.filter(x => !ids.includes(x.job));
      if (keep.length === list.length) break;     // only on this phone
      try {
        await gh(`${repo()}/contents/index.json`, { method: 'PUT', body: { message: `clear ${ids.length} job(s)`,
          branch: 'clips', sha: f.sha, content: b64(JSON.stringify(keep, null, 1)) } });
        break;
      } catch (err) { if (attempt === 3) throw err; await new Promise(r => setTimeout(r, 1500)); }
    }
    index = index.filter(x => !ids.includes(x.job)); store.set('index', index);
    for (const id of ids) delete results[id];
    store.set('results', results);
    $('#jobs').dataset.sig = ''; drawJobs(); toast(ids.length > 1 ? `Cleared ${ids.length} videos` : 'Cleared');
  } catch (e) { toast("Couldn't clear: " + e.message, 4000); }
}

function notePhoneError(p, msg) {
  index.unshift({ job: p.job, title: p.url, created: p.created / 1000, clips: 0, error: msg, local: true, status: 'error' });
  store.set('index', index);
}

async function loadIndex() {
  const text = await gh(`${repo()}/contents/index.json?ref=clips`, { raw: true });
  const cloud = text ? JSON.parse(text) : [];
  const locals = index.filter(j => j.local && !cloud.some(c => c.job === j.job));
  index = [...cloud, ...locals].sort((a, b) => (b.created || 0) - (a.created || 0));
  store.set('index', index);
  $('#cloudState').textContent = 'cloud ready'; $('#cloudState').classList.add('on');
  return index;
}
async function getResult(job, fresh = false) {
  if (results[job] && !fresh) return results[job];
  const text = await gh(`${repo()}/contents/jobs/${job}/result.json?ref=clips`, { raw: true });
  if (!text) return null;
  const res = JSON.parse(text);
  if (!fresh) {                                  // finished results never change, so keep them
    results[job] = res;
    const keep = Object.keys(results).slice(-25); for (const k of Object.keys(results)) if (!keep.includes(k)) delete results[k];
    store.set('results', results);
  }
  return res;
}

// clips tab: jobs in progress first (clips appear one by one), then finished ones ----------------------------
let clipView = store.get('clipView', 'videos');      // 'videos' or 'thumbs' (every video's thumbnails, to save)
async function drawJobs() {
  const box = $('#jobs');
  document.querySelectorAll('#clipView button').forEach(b => b.classList.toggle('on', b.dataset.v === clipView));
  if (clipView === 'thumbs') return drawThumbs(box);
  const live = [...pending.map(p => ({ job: p.job, title: p.url, created: p.created / 1000, status: 'starting', stage: p.stage || 'Starting' })),
    ...activeJobs()];
  const list = [...live, ...finishedJobs()];
  $('#jobsEmpty').classList.toggle('hidden', list.length > 0);
  const sig = list.map(j => `${j.job}:${j.status}:${j.clips}:${j.stage}`).join('|');
  if (box.dataset.sig !== sig) {
    box.dataset.sig = sig;
    box.innerHTML = list.map(j => {
      const working = j.status === 'starting' || ACTIVE.has(j.status);
      const meta = working ? `<span class="live-dot"></span>${esc(stageOf(j))}<button class="cancel" data-cancel="${esc(j.job)}">Cancel</button>`
        : `${j.created ? ago(j.created * 1000) : ''}${j.error ? '' : ` · ${j.clips} clip${j.clips === 1 ? '' : 's'}`}${j.by === 'laptop' ? ' · made on your laptop' : ''}<button class="cancel" data-clear="${esc(j.job)}">Clear</button>`;
      return `<div class="job" data-job="${esc(j.job)}">
        <h3>${esc(j.title || 'Untitled video')}</h3><div class="meta">${meta}</div>
        ${j.status === 'cancelled' ? '<div class="err muted-err">Cancelled</div>' : j.error ? `<div class="err">${esc(j.error)}</div>` : `<div class="thumbs">${working ? skeletons(3) : ''}</div>`}
      </div>`;
    }).join('');
  }
  box.onclick = e => {
    const c = e.target.closest('[data-cancel]'); if (c) return cancelJob(c.dataset.cancel);
    const x = e.target.closest('[data-clear]'); if (x) return clearJobs([x.dataset.clear]);
  };
  $('#clearAllBtn').classList.toggle('hidden', !finishedJobs().length);
  for (const j of list) {
    if (j.error || j.status === 'starting' || j.status === 'cancelled') continue;
    const working = ACTIVE.has(j.status);
    if (working && !j.total) continue;            // moments not picked yet
    getResult(j.job, working).then(res => fillThumbs(box, j, res, working)).catch(() => { });
  }
}
// Thumbnails view: each video's thumbnails with a save button, and one button for all of them. A picture is
// downloaded when it scrolls into view and kept, because the share menu only opens right after a tap.
const pics = new Map();                             // thumbnail path -> Blob
const seen = new IntersectionObserver(es => es.forEach(e => {
  if (e.isIntersecting) { seen.unobserve(e.target); showPic(e.target); }
}), { rootMargin: '300px' });
async function getPic(path) {
  if (!pics.has(path)) {
    const r = await fetch(await mediaUrl(path));
    if (!r.ok) throw new Error('Thumbnail not found');
    pics.set(path, await r.blob());
  }
  return pics.get(path);
}
async function showPic(img) {
  try { img.src = URL.createObjectURL(await getPic(img.dataset.src)); img.onload = () => URL.revokeObjectURL(img.src); }
  catch { img.closest('.pic').classList.add('gone'); }
}
const picFile = (c, blob, n) => new File([blob],
  `${n ? String(n).padStart(2, '0') + ' ' : ''}${(details(c).title || 'thumbnail').replace(/[^\w\- ]+/g, '').slice(0, 50).trim()}.jpg`, { type: 'image/jpeg' });
async function drawThumbs(box) {
  const jobs = [...activeJobs(), ...finishedJobs()].filter(j => j.clips && !j.local);
  $('#clearAllBtn').classList.add('hidden');
  const sig = 'thumbs|' + jobs.map(j => `${j.job}:${j.clips}`).join('|');
  if (box.dataset.sig === sig) return;
  box.dataset.sig = sig;
  $('#jobsEmpty').classList.toggle('hidden', jobs.length > 0);
  box.innerHTML = jobs.map(j => `<div class="job" data-job="${esc(j.job)}"><h3>${esc(j.title || 'Untitled video')}</h3>
      <div class="meta pm">Getting the thumbnails…</div><div class="pics"></div></div>`).join('');
  const lists = {};
  box.onclick = e => {
    const all = e.target.closest('[data-all]'); if (all) return saveAllPics(lists[all.dataset.all], all);
    const p = e.target.closest('.pic'); if (p) saveOnePic(lists[p.closest('.job').dataset.job][+p.dataset.i]);
  };
  for (const j of jobs) {
    getResult(j.job, ACTIVE.has(j.status)).then(res => {
      const el = box.querySelector(`.job[data-job="${j.job}"]`);
      if (!el || box.dataset.sig !== sig) return;
      const clips = lists[j.job] = (res?.clips || []).filter(c => c.thumb);
      const fmt = (res?.options || {}).format, cls = fmt === '1:1' ? 'sq' : fmt === '16:9' ? 'wide' : '';
      el.querySelector('.meta').innerHTML = `<span>${clips.length} thumbnail${clips.length === 1 ? '' : 's'}</span>`
        + (clips.length > 1 ? `<button class="btn primary small" data-all="${esc(j.job)}">Save all</button>` : '');
      el.querySelector('.pics').innerHTML = clips.map((c, i) => `<button class="pic ${cls}" data-i="${i}" aria-label="Save thumbnail">
        <img alt="" data-src="${esc(c.thumb)}"><span><svg viewBox="0 0 24 24"><path d="M12 4v11M7 10l5 5 5-5M5 19h14"/></svg></span></button>`).join('');
      el.querySelectorAll('.pics img').forEach(img => pics.has(img.dataset.src) ? showPic(img) : seen.observe(img));
    }).catch(() => {
      const m = box.querySelector(`.job[data-job="${j.job}"] .meta`); if (m) m.textContent = "Couldn't get the thumbnails. Tap Refresh.";
      if (box.dataset.sig === sig) box.dataset.sig = '';
    });
  }
}
async function sharePics(files, hint) {
  if (!(navigator.canShare && navigator.canShare({ files }))) {
    for (const f of files) {
      const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    }
    return true;
  }
  toast(hint, 3500);
  try { await navigator.share({ files }); return true; } catch (e) { return e.name !== 'NotAllowedError'; }   // false: tap again
}
async function saveOnePic(c) {
  if (!c) return;
  try {
    if (!pics.has(c.thumb)) toast('Getting the thumbnail…');
    if (!await sharePics([picFile(c, await getPic(c.thumb))], 'Pick "Save Image" to put it in Photos')) toast('Ready. Tap it again to save.');
  } catch (e) { toast(e.message); }
}
async function saveAllPics(clips, btn) {
  if (!clips || btn.disabled) return;
  btn.disabled = true;
  let again = false;
  try {
    let left = clips.filter(c => !pics.has(c.thumb));
    while (left.length) {                          // a few at a time, with a counter
      btn.textContent = `${clips.length - left.length} of ${clips.length}…`;
      await Promise.all(left.splice(0, 5).map(c => getPic(c.thumb)));
    }
    again = !await sharePics(clips.map((c, i) => picFile(c, pics.get(c.thumb), i + 1)), `Pick "Save ${clips.length} Images" to put them in Photos`);
    if (again) toast('Ready. Tap the button again to save.');
  } catch (e) { toast("Couldn't get them all: " + e.message, 3500); }
  btn.disabled = false; btn.textContent = again ? 'Save now' : 'Save all';
}
const scoreBox = c => c.manual ? '<div class="score"><small>PICKED</small><b>You</b></div>'   // your own clip has no AI score
  : `<div class="score"><small>SCORE</small><b>${c.score}</b></div>`;
function skeletons(n) { return Array.from({ length: n }, () => '<div class="thumb making"><span>Making…</span></div>').join(''); }
function fillThumbs(box, j, res, working) {
  const el = box.querySelector(`.job[data-job="${j.job}"] .thumbs`);
  if (!el || !res) return;
  const fmt = (res.options || {}).format || '9:16';
  const cls = fmt === '1:1' ? 'sq' : fmt === '16:9' ? 'wide' : '';
  const ready = res.clips.filter(c => c.file);
  const waiting = working ? res.clips.filter(c => !c.file && c.status !== 'error') : [];
  const key = j.job + ':' + ready.length + ':' + waiting.length;
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  el.innerHTML = ready.map((c, i) => `<div class="thumb ${cls}" data-i="${i}"><img alt="" loading="lazy">
      <div class="dur">${mmss(c.duration)}</div>${scoreBox(c)}</div>`).join('')
    + waiting.map(c => `<div class="thumb ${cls} making"><span>Making…</span>${scoreBox(c)}</div>`).join('');
  el.onclick = e => { const t = e.target.closest('.thumb[data-i]'); if (t) openPlayer({ ...res, clips: ready }, +t.dataset.i); };
  [...el.querySelectorAll('img')].forEach(async (img, i) => { if (ready[i].thumb) img.src = await mediaUrl(ready[i].thumb); });
}

// player --------------------------------------------------------------------------------------------------
const video = document.createElement('video');      // one video element, so sound keeps working while swiping
video.playsInline = true; video.loop = true; video.setAttribute('playsinline', '');
const blobs = new Map();                           // clip file -> Blob (ready for Share)
let current = null, observer = null;

function hashtags(c) { return ((edits(c).tags) ?? (c.yt?.hashtags || []).join(' ')).trim(); }
function edits(c) { return store.get('edit.' + c.file, {}); }
function details(c) {
  const e = edits(c), y = c.yt || {};
  return { title: e.title ?? y.title ?? c.title, desc: e.desc ?? y.description ?? '', tags: hashtags(c) };
}

function openPlayer(res, start) {
  const clips = res.clips.filter(c => c.file);
  const slides = $('#slides');
  slides.innerHTML = clips.map((c, i) => `<section class="slide" data-i="${i}">
      <img class="poster" alt="" style="position:absolute;inset:0;width:100%;height:100%;object-fit:contain">
      <div class="info">${scoreBox(c)}
        <b>${esc(details(c).title)}</b>
        <div class="tags">${esc(details(c).tags)}</div></div>
      <div class="actions">
        <button class="act wait" data-a="yt"><span class="ic yt"><svg viewBox="0 0 24 24"><path d="M10 8.5v7l5.5-3.5z" fill="#fff" stroke="none"/></svg></span>YouTube</button>
        <button class="act wait" data-a="save"><span class="ic"><svg viewBox="0 0 24 24"><path d="M12 4v11M7 10l5 5 5-5M5 19h14"/></svg></span>Save</button>
        <button class="act" data-a="tags"><span class="ic"><svg viewBox="0 0 24 24"><path d="M9 4 7 20M17 4l-2 16M4 9h16M3 15h16"/></svg></span>Hashtags</button>
        <button class="act" data-a="info"><span class="ic"><svg viewBox="0 0 24 24"><path d="M5 6h14M5 12h14M5 18h9"/></svg></span>Details</button>
      </div></section>`).join('');
  current = { res, clips };
  $('#player').classList.remove('hidden');
  clips.forEach(async (c, i) => { if (c.thumb) slides.children[i].querySelector('.poster').src = await mediaUrl(c.thumb); });
  observer?.disconnect();
  observer = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting && e.intersectionRatio > 0.6) activate(+e.target.dataset.i); }), { threshold: [0.6] });
  [...slides.children].forEach(s => observer.observe(s));
  slides.scrollTop = slides.clientHeight * start;
  activate(start, true);
  slides.onclick = onAction;
}
async function activate(i, first) {
  if (!current || current.i === i && !first) return;
  current.i = i;
  const c = current.clips[i], slide = $('#slides').children[i];
  slide.insertBefore(video, slide.firstChild);
  const url = await mediaUrl(c.file);
  if (current.i !== i) return;
  video.src = url; video.muted = false;
  video.play().catch(() => { video.muted = true; video.play().catch(() => { }); showSound(); });
  prepare(c, slide);
  if (current.clips[i + 1]) prepare(current.clips[i + 1], $('#slides').children[i + 1]);
}
function showSound() {
  let b = $('#player .sound');
  if (!b) { b = document.createElement('button'); b.className = 'sound'; b.textContent = '🔇 Tap for sound'; $('#player').appendChild(b); }
  b.onclick = () => { video.muted = false; video.play(); b.remove(); };
}
async function prepare(c, slide) {          // download the clip ahead, so Share opens instantly when tapped
  if (blobs.has(c.file)) return ready(slide);
  try {
    const r = await fetch(await mediaUrl(c.file)); const b = await r.blob();
    if (c.thumb && !blobs.has(c.thumb)) {
      const t = await fetch(await mediaUrl(c.thumb)).catch(() => null);
      if (t?.ok) blobs.set(c.thumb, await t.blob());
    }
    blobs.set(c.file, b); ready(slide);
    if (blobs.size > 12) blobs.delete(blobs.keys().next().value);
  } catch { }
}
function ready(slide) { slide?.querySelectorAll('.act.wait').forEach(b => b.classList.remove('wait')); }

async function copy(text, label) {
  try { await navigator.clipboard.writeText(text); toast(`${label} copied`); } catch { toast("Couldn't copy"); }
}
function onAction(e) {
  const b = e.target.closest('.act'); if (!b) return;
  const i = +b.closest('.slide').dataset.i, c = current.clips[i], d = details(c);
  const a = b.dataset.a;
  if (a === 'tags') return copy(d.tags, 'Hashtags');
  if (a === 'info') return openSheet(c);
  if (!blobs.get(c.file)) return toast('Getting the clip ready, try again in a second');
  if (a === 'yt') return openUpload(c);
  shareClip(c, a);
}
function shareClip(c, a) {
  const d = details(c), blob = blobs.get(c.file);
  if (!blob) return toast('Getting the clip ready, try again in a second');
  const name = (d.title || 'clip').replace(/[^\w\- ]+/g, '').slice(0, 50).trim() + '.mp4';
  const file = new File([blob], name || 'clip.mp4', { type: 'video/mp4' });
  if (a === 'yt') navigator.clipboard?.writeText(`${d.title}\n\n${d.desc}\n\n${d.tags}`).catch(() => { });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    navigator.share({ files: [file] }).then(() => {
      if (a === 'yt') toast('Title, description and hashtags are copied — paste them in YouTube', 4500);
    }).catch(() => { });
    if (a === 'yt') toast('Pick YouTube in the share menu. Details are copied.', 3500);
    else toast('Pick "Save Video" to put it in Photos', 3000);
  } else {
    window.open(URL.createObjectURL(blob), '_blank');
    toast('Long-press the video to save it', 3500);
  }
}
// Before YouTube opens: show the thumbnail and how to choose it. Sharing passes only the video on, so the
// thumbnail is also the clip's last frame (core/clipsbranch.py), where YouTube's own picker can reach it.
async function openUpload(c) {
  $('#upTitle').textContent = details(c).title;
  $('#upSteps').innerHTML = (c.cover_end
    ? ['Tap <b>Open YouTube</b> and pick YouTube in the list.',
      'On the last screen, tap the <b>pencil ✎</b> on the small picture.',
      'Slide <b>all the way to the end</b>. This thumbnail is there. Tap Done.']
    : ['This clip was sent before thumbnails were added to the video.',
      'Tap <b>Save thumbnail</b> to keep the picture in Photos.',
      'If your channel can use its own pictures, add it in the <b>YouTube Studio</b> app.'])
    .map(s => `<li>${s}</li>`).join('');
  $('#upGo').onclick = () => shareClip(c, 'yt');
  $('#upSave').onclick = () => shareThumb(c);
  $('#upSave').classList.toggle('hidden', !c.thumb);
  $('#upload').classList.remove('hidden');
  video.pause();
  $('#upPic').removeAttribute('src');
  if (c.thumb) $('#upPic').src = await mediaUrl(c.thumb);
}
function closeUpload() { $('#upload').classList.add('hidden'); if (current) video.play().catch(() => { }); }
function shareThumb(c) {
  const blob = blobs.get(c.thumb);
  if (!blob) return toast('Getting the thumbnail ready, try again in a second');
  const file = new File([blob], 'thumbnail.jpg', { type: 'image/jpeg' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    navigator.share({ files: [file] }).catch(() => { });
    toast('Pick "Save Image" to put it in Photos', 3000);
  } else {
    window.open(URL.createObjectURL(blob), '_blank');
    toast('Long-press the picture to save it', 3500);
  }
}
function closePlayer() {
  video.pause(); video.removeAttribute('src'); video.load();
  observer?.disconnect(); current = null;
  $('#player').classList.add('hidden'); $('#player .sound')?.remove();
}

function openSheet(c) {
  const d = details(c);
  $('#shTitle').value = d.title; $('#shDesc').value = d.desc; $('#shTags').value = d.tags;
  $('#sheetAi').textContent = c.yt?.ai ? `· by ${c.yt.ai.split(' (')[0]}` : '';
  $('#sheet').classList.remove('hidden');
  const save = () => store.set('edit.' + c.file, { title: $('#shTitle').value, desc: $('#shDesc').value, tags: $('#shTags').value });
  ['#shTitle', '#shDesc', '#shTags'].forEach(s => $(s).oninput = save);
  $('#copyTags').onclick = () => copy($('#shTags').value, 'Hashtags');
  $('#copyAll').onclick = () => copy(`${$('#shTitle').value}\n\n${$('#shDesc').value}\n\n${$('#shTags').value}`, 'Title, description and hashtags');
}

// tabs, settings, start -------------------------------------------------------------------------------------
function showTab(name) {
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('hidden', t.id !== 'tab-' + name));
  document.querySelectorAll('.tabbar button').forEach(b => b.classList.toggle('on', b.dataset.tab === name));
  window.scrollTo(0, 0);
  if (name === 'clips') { drawJobs(); loadIndex().then(drawJobs).catch(e => toast(e.message)); }
  if (name === 'settings') checkStatus();
}
async function checkStatus() {
  $('#setRepo').textContent = `${cfg.o}/${cfg.r}`; $('#setStatus').textContent = 'Checking...';
  try { await gh(repo()); $('#setStatus').textContent = '✓ Connected'; }
  catch (e) { $('#setStatus').textContent = e.message; }
}
function showApp() {
  $('#connect').classList.add('hidden'); $('#app').classList.remove('hidden');
  drawOptions(); drawActive(); showTab('create');
  loadIndex().then(drawActive).catch(e => { $('#cloudState').textContent = 'offline'; toast(e.message, 4000); });
  tick();
}
function showConnect() { $('#app').classList.add('hidden'); $('#connect').classList.remove('hidden'); }

document.addEventListener('DOMContentLoaded', () => {
  $('#version').textContent = `ClipIn phone ${VERSION}`;
  $('#connectBtn').onclick = connect;
  wireOptions();
  document.querySelectorAll('.tabbar button').forEach(b => b.onclick = () => showTab(b.dataset.tab));
  $('#clipView').onclick = e => {
    const b = e.target.closest('button'); if (!b || b.dataset.v === clipView) return;
    clipView = b.dataset.v; store.set('clipView', clipView); $('#jobs').dataset.sig = ''; $('#jobs').innerHTML = ''; drawJobs();
  };
  $('#clearAllBtn').onclick = () => clearJobs(finishedJobs().map(j => j.job));
  $('#refreshBtn').onclick = () => loadIndex().then(drawJobs).then(() => toast('Up to date')).catch(e => toast(e.message));
  $('#reconnectBtn').onclick = () => { $('#code').value = ''; showConnect(); };
  $('#updateBtn').onclick = async () => {
    const reg = await navigator.serviceWorker?.getRegistration(); await reg?.update();
    toast('Updating...'); setTimeout(() => location.reload(), 800);
  };
  $('#closePlayer').onclick = closePlayer;
  $('#upClose').onclick = closeUpload;
  $('#upload').onclick = e => { if (e.target.id === 'upload') closeUpload(); };
  $('#closeSheet').onclick = () => $('#sheet').classList.add('hidden');
  $('#sheet').onclick = e => { if (e.target.id === 'sheet') $('#sheet').classList.add('hidden'); };
  document.addEventListener('visibilitychange', () => { if (!document.hidden && cfg) tick(); });
  const code = new URLSearchParams(location.hash.slice(1)).get('code');   // links like ...#code=clipin1.xxx
  if (code) { $('#code').value = code; history.replaceState(null, '', location.pathname); }
  if (cfg) showApp(); else showConnect();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { });
});
