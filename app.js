'use strict';

//======================================================================================================================
//                                                      CONSTANTS
//======================================================================================================================

const DB_NAME = 'drumnotes';
const DB_VERSION = 2;
const BACKUP_SCHEMA = 3;
const IMAGE_MAX_SIDE = 1600;
const IMAGE_QUALITY = 0.85;
const IMAGE_DATA_PREFIX = 'data:image/jpeg;base64,';
const BPM_MIN = 10;
const BPM_MAX = 400;
const BPM_STEP = 5;
const BACKUP_REMIND_DAYS = 14;
const DAY_MS = 86400000;
const DEFAULT_KITS = ['Pad', 'Bungas'];
const DEFAULT_CATEGORIES = ['Rudimenti', 'Laika izjūta', 'Ritmi', 'Dziesmas'];
const RENAMED_CATEGORIES = { 'Subdivīzijas': 'Laika izjūta' };
const SONG_CATEGORY = 'Dziesmas';
const HANDLESS_CATEGORIES = ['Ritmi', 'Dziesmas'];
const SUBDIVISION_LABELS = { '8th': '8d', triplet: 'trioles', '16th': '16d', sextuplet: 'sekstoles' };
const NOTES_PER_BEAT = { '8th': 2, triplet: 3, '16th': 4, sextuplet: 6 };
const SUBDIVISIONS = Object.keys(SUBDIVISION_LABELS);
const DEFAULT_TECHNIQUES = ['Moeller', 'Open-close'];
const CHART_RANGES = [[30, '1 mēn.'], [90, '3 mēn.'], [365, 'Gads'], [0, 'Viss']];

const ICON = {
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
    back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>',
};

//======================================================================================================================
//                                                      DATABASE
//======================================================================================================================

let db;

function openDb() {
    return new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = e => {
            const d = req.result;
            if (e.oldVersion < 1) {
                d.createObjectStore('exercises', { keyPath: 'id' });
                d.createObjectStore('logs', { keyPath: 'id' }).createIndex('exerciseId', 'exerciseId');
                d.createObjectStore('meta', { keyPath: 'key' });
            }
            if (e.oldVersion < 2) d.createObjectStore('images', { keyPath: 'id' }).createIndex('exerciseId', 'exerciseId');
        };
        req.onsuccess = () => {
            req.result.onversionchange = () => req.result.close();
            resolve(req.result);
        };
        req.onerror = () => reject(req.error);
    });
}

function tx(stores, fn) {
    return new Promise((resolve, reject) => {
        const t = db.transaction(stores, 'readwrite');
        fn(t);
        t.oncomplete = () => resolve();
        t.onerror = t.onabort = () => reject(t.error);
    });
}

function read(store, query) {
    return new Promise((resolve, reject) => {
        const req = query(db.transaction(store).objectStore(store));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

const getAll = store => read(store, s => s.getAll());
const imageOf = async exerciseId => (await read('images', s => s.index('exerciseId').getAll(exerciseId)))[0]?.blob ?? null;

function deleteImages(t, exerciseId) {
    const images = t.objectStore('images');
    images.index('exerciseId').getAllKeys(exerciseId).onsuccess = e => e.target.result.forEach(k => images.delete(k));
}

const dbPut = (store, value) => tx([store], t => t.objectStore(store).put(value));

//======================================================================================================================
//                                                       STATE
//======================================================================================================================

/*
    Everything except images is small (years of daily logs stay well under a megabyte), so it lives in memory and
    every change is written through to IndexedDB. Images are read only when an exercise is opened.
*/
const state = { exercises: [], logs: [], meta: {} };
let detailId = null;
let chartRange = 90;
let chartStyle = null;
let detailTechnique = null;
let homeTechnique = null;
let detailImageUrl = null;
let backupImages = null;
let persisted = false;

const currentCategory = c => RENAMED_CATEGORIES[c] ?? c;

/*
    Normalizing fills fields added after the first release, so older records and backups need no IndexedDB migration.
*/
function normalizeExercise(e) {
    const category = currentCategory(e.category ?? DEFAULT_CATEGORIES[0]);
    return { description: null, targetBpm: null, ...e, category,
             usesHand: e.usesHand ?? !HANDLESS_CATEGORIES.includes(category) };
}

function normalizeLog(l) {
    return { ...l, subdivisions: SUBDIVISIONS.filter(s => l.subdivisions?.includes(s)), technique: l.technique ?? null };
}

async function loadAll() {
    const [exercises, logs, meta] = await Promise.all([getAll('exercises'), getAll('logs'), getAll('meta')]);
    state.exercises = exercises.map(normalizeExercise);
    state.logs = logs.map(normalizeLog);
    state.meta = Object.fromEntries(meta.map(m => [m.key, m.value]));
    if (state.meta.lastCategory) state.meta.lastCategory = currentCategory(state.meta.lastCategory);
}

function upsert(list, item) {
    const i = list.findIndex(x => x.id === item.id);
    if (i < 0) list.push(item); else list[i] = item;
}

async function saveExercise(ex, image) {
    /*
        image: undefined keeps the current one, null removes it, a Blob replaces it.
    */
    await tx(['exercises', 'images'], t => {
        t.objectStore('exercises').put(ex);
        if (image === undefined) return;
        deleteImages(t, ex.id);
        if (image) t.objectStore('images').put({ id: crypto.randomUUID(), exerciseId: ex.id, blob: image, createdAt: Date.now() });
    });
    upsert(state.exercises, ex);
}

async function addExercises(list) {
    await tx(['exercises'], t => list.forEach(x => t.objectStore('exercises').add(x)));
    state.exercises.push(...list);
}

async function saveLog(log) {
    await dbPut('logs', log);
    upsert(state.logs, log);
}

async function removeLog(id) {
    await tx(['logs'], t => t.objectStore('logs').delete(id));
    state.logs = state.logs.filter(l => l.id !== id);
}

async function removeExercise(id) {
    const logIds = state.logs.filter(l => l.exerciseId === id).map(l => l.id);
    await tx(['exercises', 'logs', 'images'], t => {
        t.objectStore('exercises').delete(id);
        deleteImages(t, id);
        const logs = t.objectStore('logs');
        logIds.forEach(i => logs.delete(i));
    });
    state.exercises = state.exercises.filter(e => e.id !== id);
    state.logs = state.logs.filter(l => l.exerciseId !== id);
}

async function replaceAll(exercises, logs, images) {
    await tx(['exercises', 'logs', 'images'], t => {
        const e = t.objectStore('exercises'), l = t.objectStore('logs'), i = t.objectStore('images');
        e.clear();
        l.clear();
        i.clear();
        images.forEach(x => i.put(x));
        exercises.forEach(x => e.put(x));
        logs.forEach(x => l.put(x));
    });
    state.exercises = exercises;
    state.logs = logs;
}

async function setMeta(key, value) {
    await dbPut('meta', { key, value });
    state.meta[key] = value;
}

//======================================================================================================================
//                                                      HELPERS
//======================================================================================================================

const $ = (sel, root = document) => root.querySelector(sel);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const collator = new Intl.Collator('lv');
const pad2 = n => String(n).padStart(2, '0');

const fmtToday = new Intl.DateTimeFormat('lv', { weekday: 'long', day: 'numeric', month: 'long' });
const fmtDay = new Intl.DateTimeFormat('lv', { weekday: 'short', day: 'numeric', month: 'long' });
const fmtDayYear = new Intl.DateTimeFormat('lv', { day: 'numeric', month: 'long', year: 'numeric' });
const fmtShort = new Intl.DateTimeFormat('lv', { day: 'numeric', month: 'short' });
const fmtStamp = new Intl.DateTimeFormat('lv', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });

const dateStr = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const timeStr = d => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
const today = () => dateStr(new Date());

function parseDate(s) {
    const [y, m, d] = s.split('-').map(Number);
    return new Date(y, m - 1, d);
}

function addDays(s, n) {
    const d = parseDate(s);
    d.setDate(d.getDate() + n);
    return dateStr(d);
}

const daysAgo = s => Math.round((parseDate(today()) - parseDate(s)) / DAY_MS);

function relDay(s) {
    const n = daysAgo(s);
    if (n === 0) return 'šodien';
    if (n === 1) return 'vakar';
    if (n > 1 && n < 7) return `pirms ${n} d.`;
    return fmtShort.format(parseDate(s));
}

function historyDay(s) {
    const n = daysAgo(s);
    if (n === 0) return 'Šodien';
    if (n === 1) return 'Vakar';
    const d = parseDate(s);
    return cap(d.getFullYear() === new Date().getFullYear() ? fmtDay.format(d) : fmtDayYear.format(d));
}

const topBpm = l => l.bpmTo ?? l.bpmFrom;
const bpmText = l => l.bpmTo != null ? `${l.bpmFrom}–${l.bpmTo}` : String(l.bpmFrom);
const logLabel = (l, target = null) => `${l.hand ? `${l.hand} · ` : ''}${bpmText(l)}${target ? ` / ${target}` : ''} bpm`;
const logOrder = (a, b) => (b.date + b.time).localeCompare(a.date + a.time) || b.createdAt - a.createdAt;
const logsOf = id => state.logs.filter(l => l.exerciseId === id).sort(logOrder);
const exById = id => state.exercises.find(e => e.id === id);

const styleText = (subdivisions, technique) =>
    [subdivisions.map(s => SUBDIVISION_LABELS[s]).join(' + '), technique].filter(Boolean).join(' · ');

const fmtNps = new Intl.NumberFormat('lv', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

function npsText(bpm, subdivisions) {
    if (!subdivisions.length) return '';
    return `${fmtNps.format(bpm * Math.max(...subdivisions.map(s => NOTES_PER_BEAT[s])) / 60)} notis/s`;
}

const techniquesOf = logs => [...new Set(logs.map(l => l.technique).filter(Boolean))].sort(collator.compare);

const filterChips = (action, options, selected) => `<div class="chips filter">${options.map(([value, label]) =>
    `<button class="chip${value === selected ? ' on' : ''}" data-action="${action}" data-value="${esc(value)}">${esc(label)}</button>`).join('')}</div>`;

const techniqueChips = (action, techniques, selected) =>
    filterChips(action, [['', 'Visas tehnikas'], ...techniques.map(x => [x, x])], selected ?? '');

function optionList(field, defaults, items = state.exercises) {
    const extra = [...new Set(items.map(e => e[field]))].filter(v => v && !defaults.includes(v));
    return [...defaults, ...extra.sort(collator.compare)];
}

const targetLabel = category => category === SONG_CATEGORY ? 'Oriģinālais temps' : 'Mērķa temps';

async function shrinkImage(file) {
    const url = URL.createObjectURL(file);
    try {
        const img = new Image();
        img.src = url;
        await img.decode();
        const scale = Math.min(1, IMAGE_MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.naturalWidth * scale);
        canvas.height = Math.round(img.naturalHeight * scale);
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff'; // JPEG has no alpha: transparent areas would turn black
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        return await new Promise((resolve, reject) =>
            canvas.toBlob(b => b ? resolve(b) : reject(Error('toBlob')), 'image/jpeg', IMAGE_QUALITY));
    } finally {
        URL.revokeObjectURL(url);
    }
}

const blobToDataUrl = blob => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
});

const dataUrlToBlob = async url => (await fetch(url)).blob();

let toastTimer;

function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}

//======================================================================================================================
//                                                        HOME
//======================================================================================================================

function render() {
    renderHome();
    if (detailId) renderDetail();
}

function renderHome() {
    const t = today();
    const active = state.exercises.filter(e => !e.archived);
    const doneIds = new Set(state.logs.filter(l => l.date === t).map(l => l.exerciseId));
    const doneCount = active.filter(e => doneIds.has(e.id)).length;

    $('#today-date').textContent = cap(fmtToday.format(new Date()));
    $('#today-summary').textContent = active.length ? `Šodien izpildīti ${doneCount} no ${active.length}` : '';

    let html = backupBanner();
    if (!active.length) {
        html += `<div class="empty"><p>Vēl nav neviena vingrinājuma.</p>
            <button class="primary" data-action="add-exercise">Pievienot vingrinājumu</button></div>`;
    }
    const activeIds = new Set(active.map(e => e.id));
    const techniques = techniquesOf(state.logs.filter(l => activeIds.has(l.exerciseId)));
    if (!techniques.includes(homeTechnique)) homeTechnique = null;
    if (techniques.length) html += techniqueChips('home-technique', techniques, homeTechnique);
    const matching = homeTechnique && new Set(state.logs.filter(l => l.technique === homeTechnique).map(l => l.exerciseId));
    const shown = matching ? active.filter(e => matching.has(e.id)) : active;

    for (const category of optionList('category', DEFAULT_CATEGORIES)) {
        const items = shown.filter(e => e.category === category).sort((a, b) => collator.compare(a.name, b.name));
        if (!items.length) continue;
        html += `<div class="group-title">${esc(category)}</div><div class="card">${items.map(e => homeRow(e, t)).join('')}</div>`;
    }
    $('#home').innerHTML = html;
}

function homeRow(ex, t) {
    const logs = logsOf(ex.id);
    const todays = logs.filter(l => l.date === t);
    const done = todays.length > 0;
    let sub = 'Vēl nav spēlēts';
    if (done) sub = `Šodien · ${todays.slice().reverse().map(l => logLabel(l, ex.targetBpm)).join(', ')}`;
    else if (logs.length) sub = `${cap(relDay(logs[0].date))} · ${logLabel(logs[0], ex.targetBpm)}`;

    return `<button class="row" data-action="log" data-id="${ex.id}">
        <div class="row-main"><div class="row-title">${esc(ex.name)}<span class="tag">${esc(ex.kit)}</span></div><div class="row-sub${done ? ' done' : ''}">${sub}</div></div>
        <span class="check${done ? ' on' : ''}">${ICON.check}</span></button>`;
}

function backupBanner() {
    if (!state.logs.length) return '';
    const last = state.meta.lastBackup;
    const days = last ? Math.floor((Date.now() - last) / DAY_MS) : null;
    if (days !== null && days < BACKUP_REMIND_DAYS) return '';
    const text = days === null ? 'Rezerves kopija vēl nav veidota' : `Pēdējā rezerves kopija pirms ${days} d.`;
    return `<button class="banner" data-action="settings">${text}<span>Eksportēt</span></button>`;
}

//======================================================================================================================
//                                                       DETAIL
//======================================================================================================================

function openDetail(id) {
    detailId = id;
    chartStyle = null;
    detailTechnique = homeTechnique;
    setDetailImage(null);
    renderDetail();
    loadDetailImage();
    const el = $('#detail');
    el.scrollTop = 0;
    el.classList.add('open');
}

function setDetailImage(blob) {
    if (detailImageUrl) URL.revokeObjectURL(detailImageUrl);
    detailImageUrl = blob && URL.createObjectURL(blob);
}

async function loadDetailImage() {
    const id = detailId;
    const blob = await imageOf(id);
    if (id !== detailId || (!blob && !detailImageUrl)) return;
    setDetailImage(blob);
    renderDetail();
}

function openViewer() {
    const viewer = document.createElement('div');
    viewer.className = 'viewer';
    viewer.innerHTML = `<div class="viewer-scroll"><img src="${detailImageUrl}" alt=""></div>
        <button class="viewer-close">Aizvērt</button>`;
    $('img', viewer).onclick = e => {
        const box = $('.viewer-scroll', viewer), rect = e.target.getBoundingClientRect();
        const x = (e.clientX - rect.left) / rect.width, y = (e.clientY - rect.top) / rect.height;
        viewer.classList.toggle('zoomed');
        box.scrollLeft = x * box.scrollWidth - box.clientWidth / 2;
        box.scrollTop = y * box.scrollHeight - box.clientHeight / 2;
    };
    $('.viewer-close', viewer).onclick = () => viewer.remove();
    document.body.append(viewer);
}

function closeDetail() {
    detailId = null;
    $('#detail').classList.remove('open');
}

function renderDetail() {
    const ex = exById(detailId);
    if (!ex) return closeDetail();
    const logs = logsOf(ex.id);
    const max = logs.length ? Math.max(...logs.map(topBpm)) : '–';
    const days = new Set(logs.map(l => l.date)).size;

    const logStyle = l => {
        const text = [styleText(l.subdivisions, l.technique), npsText(topBpm(l), l.subdivisions)].filter(Boolean).join(' · ');
        return text && `<div class="row-sub">${esc(text)}</div>`;
    };
    let history = '', day = null;
    for (const l of logs) {
        if (l.date !== day) {
            history += `${day ? '</div>' : ''}<div class="group-title">${esc(historyDay(l.date))}</div><div class="card">`;
            day = l.date;
        }
        history += `<button class="row compact" data-action="edit-log" data-id="${l.id}">
            <div class="row-main"><div class="row-title">${logLabel(l)}</div>${logStyle(l)}${l.note ? `<div class="row-sub">${esc(l.note)}</div>` : ''}</div>
            <span class="row-time">${l.time}</span></button>`;
    }
    if (day) history += '</div>';

    $('#detail').innerHTML = `
        <div class="topbar">
            <button class="back" data-action="close-detail">${ICON.back}Saraksts</button>
            <button class="link right" data-action="edit-exercise" data-id="${ex.id}">Labot</button>
        </div>
        <div class="large-title"><h1>${esc(ex.name)}</h1><div class="subtitle">${esc(ex.category)} · ${esc(ex.kit)}${ex.archived ? ' · arhivēts' : ''}</div></div>
        <button class="desc desc-btn${ex.description ? '' : ' empty'}" data-action="edit-desc" data-id="${ex.id}">${ex.description ? esc(ex.description) : '+ Pievienot aprakstu'}</button>
        ${detailImageUrl ? `<button class="detail-image" data-action="view-image" aria-label="Atvērt attēlu"><img src="${detailImageUrl}" alt=""></button>` : ''}
        <div class="stats">
            <div class="stat"><div class="stat-val">${days}</div><div class="stat-lbl">dienas</div></div>
            <div class="stat"><div class="stat-val">${max}${ex.targetBpm ? `<small> / ${ex.targetBpm}</small>` : ''}</div><div class="stat-lbl">maks. bpm</div></div>
            <div class="stat"><div class="stat-val small">${logs.length ? cap(relDay(logs[0].date)) : '–'}</div><div class="stat-lbl">pēdējo reizi</div></div>
        </div>
        <div class="pad"><button class="primary" data-action="log" data-id="${ex.id}">Ielogot</button></div>
        <div class="group-title">Temps</div>
        <div class="card chart-card">${progressCard(logs, ex.targetBpm)}</div>
        ${history || '<p class="muted">Vēl nav ierakstu.</p>'}`;
}

function progressCard(logs, target) {
    /*
        Tempos of different subdivisions are not comparable, so each combination gets its own curve, one at a time.
    */
    const styleKey = l => l.subdivisions.join('+');
    const techniques = techniquesOf(logs);
    if (!techniques.includes(detailTechnique)) detailTechnique = null;
    const pool = detailTechnique ? logs.filter(l => l.technique === detailTechnique) : logs;
    const styles = new Map(pool.map(l => [styleKey(l), l.subdivisions]));
    if (!styles.has(chartStyle)) chartStyle = pool.length ? styleKey(pool[0]) : null;
    const shown = pool.filter(l => styleKey(l) === chartStyle);
    const subdivisions = styles.get(chartStyle) ?? [];

    const ranges = CHART_RANGES.map(([d, label]) =>
        `<button data-action="chart-range" data-days="${d}" class="${d === chartRange ? 'on' : ''}">${label}</button>`).join('');
    const styleOptions = [...styles].map(([key, subs]) => [key, styleText(subs, null) || 'Bez subdivīzijas']);
    const best = shown.length ? Math.max(...shown.map(topBpm)) : 0;
    const summary = subdivisions.length
        ? `<div class="chart-summary">${styleText(subdivisions, null)} · maks. ${best} bpm · ${npsText(best, subdivisions)}</div>` : '';

    return `${techniques.length ? techniqueChips('detail-technique', techniques, detailTechnique) : ''}
        ${styles.size > 1 ? filterChips('chart-style', styleOptions, chartStyle) : ''}
        <div class="segmented">${ranges}</div>${summary}${chartSvg(shown, chartRange, target)}`;
}

function niceStep(span) {
    for (const s of [5, 10, 20, 25, 50, 100]) if (span / s <= 4) return s;
    return 200;
}

function chartSvg(logs, rangeDays, target) {
    /*
        One point per day: the line follows the day's top tempo, a soft bar spans the day's lowest to highest.
    */
    const end = today();
    const start = rangeDays ? addDays(end, -rangeDays) : null;
    const byDay = new Map();
    for (const l of logs) {
        if (start && l.date < start) continue;
        const hi = topBpm(l);
        const d = byDay.get(l.date);
        byDay.set(l.date, d ? { lo: Math.min(d.lo, l.bpmFrom), hi: Math.max(d.hi, hi) } : { lo: l.bpmFrom, hi });
    }
    if (!byDay.size) return '<div class="chart-empty">Šajā periodā nav ierakstu</div>';

    const points = [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    const x1 = parseDate(end).getTime();
    const x0 = Math.min(parseDate(start ?? points[0][0]).getTime(), x1 - 7 * DAY_MS);
    const lo = Math.min(...points.map(p => p[1].lo), target ?? Infinity);
    const hi = Math.max(...points.map(p => p[1].hi), target ?? -Infinity);
    const step = niceStep(hi - lo);
    let y0 = Math.floor(lo / step) * step, y1 = Math.ceil(hi / step) * step;
    if (y0 === y1) { y0 -= step; y1 += step; }

    const W = 340, H = 180, L = 30, R = 8, T = 8, B = 22;
    const sx = s => (L + (parseDate(s).getTime() - x0) / (x1 - x0) * (W - L - R)).toFixed(1);
    const sy = v => (T + (y1 - v) / (y1 - y0) * (H - T - B)).toFixed(1);

    let svg = '';
    for (let v = y0; v <= y1; v += step) {
        svg += `<line class="grid" x1="${L}" x2="${W - R}" y1="${sy(v)}" y2="${sy(v)}"/>`;
        svg += `<text class="tick" x="${L - 6}" y="${sy(v)}" text-anchor="end" dominant-baseline="middle">${v}</text>`;
    }
    const startLabel = start ?? dateStr(new Date(x0));
    svg += `<text class="tick" x="${L}" y="${H - 4}">${fmtShort.format(parseDate(startLabel))}</text>`;
    svg += `<text class="tick" x="${W - R}" y="${H - 4}" text-anchor="end">${fmtShort.format(parseDate(end))}</text>`;
    if (target) svg += `<line class="target" x1="${L}" x2="${W - R}" y1="${sy(target)}" y2="${sy(target)}"/>`;
    for (const [d, p] of points) {
        if (p.lo !== p.hi) svg += `<line class="span" x1="${sx(d)}" x2="${sx(d)}" y1="${sy(p.lo)}" y2="${sy(p.hi)}"/>`;
    }
    if (points.length > 1) svg += `<polyline class="line" points="${points.map(([d, p]) => `${sx(d)},${sy(p.hi)}`).join(' ')}"/>`;
    for (const [d, p] of points) svg += `<circle class="dot" cx="${sx(d)}" cy="${sy(p.hi)}" r="3"/>`;

    return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Tempa progress">${svg}</svg>`;
}

//======================================================================================================================
//                                                       SHEETS
//======================================================================================================================

function openSheet(html, mount) {
    const root = $('#sheet-root');
    root.innerHTML = `<div class="backdrop"></div><div class="sheet" role="dialog" aria-modal="true">${html}</div>`;
    const sheet = $('.sheet', root);
    $('.backdrop', root).onclick = closeSheet;
    sheet.querySelectorAll('[data-close]').forEach(b => b.onclick = closeSheet);
    mount?.(sheet);
    void root.offsetHeight; // commit the off-screen position so the slide-in transition runs
    root.classList.add('sheet-open');
    document.body.classList.add('locked');
}

function closeSheet() {
    const root = $('#sheet-root');
    root.classList.remove('sheet-open');
    document.body.classList.remove('locked');
    document.activeElement?.blur();
    setTimeout(() => { if (!root.classList.contains('sheet-open')) root.innerHTML = ''; }, 320);
}

const stepper = (name, value) => `<div class="stepper" data-name="${name}">
    <button type="button" data-step="${-BPM_STEP}">−${BPM_STEP}</button>
    <input type="number" inputmode="numeric" pattern="[0-9]*" min="${BPM_MIN}" max="${BPM_MAX}" value="${value}" aria-label="BPM">
    <button type="button" data-step="${BPM_STEP}">+${BPM_STEP}</button></div>`;

const clampBpm = v => Math.min(BPM_MAX, Math.max(BPM_MIN, v));

function readBpm(sheet, name) {
    const v = Number($(`.stepper[data-name=${name}] input`, sheet).value);
    return Number.isInteger(v) && v >= BPM_MIN && v <= BPM_MAX ? v : null;
}

function openLogSheet(exId, logId = null) {
    const ex = exById(exId);
    const editing = logId ? state.logs.find(l => l.id === logId) : null;
    const history = logsOf(exId);
    const src = editing ?? history[0];
    const now = new Date();
    const t = dateStr(now);
    const isRange = src?.bpmTo != null;
    const from = src?.bpmFrom ?? ex.targetBpm ?? 60;
    const to = src?.bpmTo ?? from + 20;
    const todays = editing ? [] : history.filter(l => l.date === t);
    const OTHER_HAND = { L: 'R', R: 'L' };
    const todayHand = todays.find(l => l.hand)?.hand;
    let hand = !ex.usesHand ? editing?.hand ?? null
        : editing ? editing.hand ?? null : todayHand ? OTHER_HAND[todayHand] : history[0]?.hand ?? null;

    let subdivisions = src?.subdivisions ?? [];
    const techniques = optionList('technique', DEFAULT_TECHNIQUES, state.logs);

    openSheet(`
        <div class="sheet-head">
            <button class="link" data-close>Atcelt</button>
            <h2>${esc(ex.name)}</h2>
            ${editing ? '<span class="link"></span>' : `<button class="link right" data-action="detail" data-id="${ex.id}">Vēsture</button>`}
        </div>
        ${ex.description && !editing ? `<p class="desc clamp">${esc(ex.description)}</p>` : ''}
        ${todays.length ? `<div class="today-note">Šodien jau: ${todays.map(l => `${l.time} · ${logLabel(l)}`).join(', ')}</div>` : ''}
        ${ex.usesHand ? `<div class="field-label">Vadošā roka</div>
        <div class="segmented" id="hand">
            ${[['', '—'], ['L', 'L'], ['R', 'R']].map(([v, label]) =>
                `<button type="button" data-hand="${v}" class="${(hand ?? '') === v ? 'on' : ''}">${label}</button>`).join('')}
        </div>` : ''}
        <div class="segmented${ex.usesHand ? ' spaced' : ''}" id="mode">
            <button type="button" data-mode="single" class="${isRange ? '' : 'on'}">Temps</button>
            <button type="button" data-mode="range" class="${isRange ? 'on' : ''}">Diapazons</button>
        </div>
        <div class="field-label split"><span id="from-label">${isRange ? 'No' : 'BPM'}</span>${ex.targetBpm
            ? `<span>${targetLabel(ex.category)}: ${ex.targetBpm}</span>` : ''}</div>
        ${stepper('from', from)}
        <div id="to-wrap" ${isRange ? '' : 'hidden'}><div class="field-label">Līdz</div>${stepper('to', to)}</div>
        <div class="card form-card">
            <button type="button" class="form-row style-row" id="style-toggle" aria-expanded="false">
                <span>Subdivīzija, tehnika</span><span class="style-value" id="style-value"></span></button>
            <div class="style-panel" id="style-panel" hidden>
                <div class="chips" id="subdivisions">${SUBDIVISIONS.map(s =>
                    `<button type="button" class="chip${subdivisions.includes(s) ? ' on' : ''}" data-value="${s}">${SUBDIVISION_LABELS[s]}</button>`).join('')}</div>
                <div class="field-label">Tehnika</div>
                ${chipGroup('technique', techniques, src?.technique, 'Tehnikas nosaukums')}
            </div>
            <div class="form-row"><span>Datums</span><span class="dt">
                <input type="date" id="f-date" value="${editing?.date ?? t}" max="${t}">
                <input type="time" id="f-time" value="${editing?.time ?? timeStr(now)}">
            </span></div>
        </div>
        <input class="text-input" id="f-note" placeholder="Dienas piezīme" maxlength="500" enterkeyhint="done" value="${esc(editing?.note ?? '')}">
        <button class="primary" id="f-save">${editing ? 'Saglabāt izmaiņas' : 'Saglabāt'}</button>
        ${editing ? '<button class="danger-btn" id="f-delete">Dzēst ierakstu</button>' : ''}
    `, sheet => {
        let range = isRange;
        const mode = $('#mode', sheet);
        mode.onclick = e => {
            const b = e.target.closest('button');
            if (!b) return;
            range = b.dataset.mode === 'range';
            mode.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
            $('#to-wrap', sheet).hidden = !range;
            $('#from-label', sheet).textContent = range ? 'No' : 'BPM';
        };
        const handEl = $('#hand', sheet);
        if (handEl) handEl.onclick = e => {
            const b = e.target.closest('button');
            if (!b) return;
            hand = b.dataset.hand || null;
            handEl.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
        };
        sheet.querySelectorAll('[data-step]').forEach(b => b.onclick = () => {
            const input = $('input', b.parentElement);
            input.value = clampBpm((parseInt(input.value, 10) || 60) + Number(b.dataset.step));
        });

        const showStyle = () => {
            $('#style-value', sheet).textContent = styleText(subdivisions, technique.get()) || '—';
        };
        const technique = bindChipGroup(sheet, 'technique', src?.technique ?? null, showStyle, true);
        technique.input.onkeydown = e => { if (e.key === 'Enter') e.target.blur(); };
        showStyle();
        $('#style-toggle', sheet).onclick = e => {
            const panel = $('#style-panel', sheet);
            panel.hidden = !panel.hidden;
            e.currentTarget.setAttribute('aria-expanded', String(!panel.hidden));
        };
        $('#subdivisions', sheet).onclick = e => {
            const b = e.target.closest('.chip');
            if (!b) return;
            b.classList.toggle('on');
            subdivisions = SUBDIVISIONS.filter(s => $(`#subdivisions [data-value="${s}"]`, sheet).classList.contains('on'));
            showStyle();
        };
        $('#f-note', sheet).onkeydown = e => { if (e.key === 'Enter') e.target.blur(); };

        $('#f-save', sheet).onclick = async () => {
            const a = readBpm(sheet, 'from'), b = range ? readBpm(sheet, 'to') : null;
            if (a === null || (range && b === null)) return toast(`BPM jābūt no ${BPM_MIN} līdz ${BPM_MAX}`);
            const bpmFrom = range ? Math.min(a, b) : a;
            const bpmTo = range && a !== b ? Math.max(a, b) : null;
            const note = $('#f-note', sheet).value.trim();
            const log = {
                id: editing?.id ?? crypto.randomUUID(),
                exerciseId: exId,
                date: $('#f-date', sheet).value || t,
                time: ($('#f-time', sheet).value || timeStr(new Date())).slice(0, 5),
                bpmFrom,
                bpmTo,
                hand,
                subdivisions,
                technique: techniques.find(x => nameKey(x) === nameKey(technique.get())) ?? (technique.get() || null),
                note: note || null,
                createdAt: editing?.createdAt ?? Date.now(),
            };
            await saveLog(log);
            closeSheet();
            render();
            toast(editing ? 'Saglabāts' : `✓ ${ex.name} · ${logLabel(log)}`);
        };

        if (editing) $('#f-delete', sheet).onclick = async () => {
            if (!confirm('Dzēst šo ierakstu?')) return;
            await removeLog(editing.id);
            closeSheet();
            render();
        };
    });
}

const chipGroup = (id, options, selected, placeholder) => `
    <div class="chips" id="${id}">
        ${options.map(o => `<button type="button" class="chip${o === selected ? ' on' : ''}" data-value="${esc(o)}">${esc(o)}</button>`).join('')}
        <button type="button" class="chip add" data-add>+ Cits</button>
    </div>
    <input class="text-input" id="${id}-new" placeholder="${placeholder}" autocomplete="off" enterkeyhint="done" hidden>`;

function bindChipGroup(sheet, id, initial, onChange, optional = false) {
    const chips = $(`#${id}`, sheet), input = $(`#${id}-new`, sheet);
    let value = initial;
    chips.onclick = e => {
        const b = e.target.closest('.chip');
        if (!b) return;
        const adding = b.hasAttribute('data-add');
        if (!adding) input.value = '';
        if (optional && b.classList.contains('on')) {
            b.classList.remove('on');
            value = null;
            return onChange?.(value);
        }
        chips.querySelectorAll('.chip').forEach(c => c.classList.toggle('on', c === b && !adding));
        value = adding ? null : b.dataset.value;
        input.hidden = !adding;
        if (adding) input.focus();
        if (!adding || optional) onChange?.(value);
    };
    input.oninput = () => onChange?.(input.value.trim());
    return { get: () => value ?? input.value.trim(), input };
}

function openExerciseSheet(exId = null, focusDesc = false) {
    const ex = exId ? exById(exId) : null;
    const categories = optionList('category', DEFAULT_CATEGORIES);
    const kits = optionList('kit', DEFAULT_KITS);
    const category = ex?.category ?? state.meta.lastCategory ?? categories[0];
    const kit = ex?.kit ?? state.meta.lastKit ?? kits[0];
    const usesHand = ex?.usesHand ?? !HANDLESS_CATEGORIES.includes(category);

    openSheet(`
        <div class="sheet-head">
            <button class="link" data-close>Atcelt</button>
            <h2>${ex ? 'Labot vingrinājumu' : 'Jauns vingrinājums'}</h2>
            <button class="link right strong" id="ex-save">Saglabāt</button>
        </div>
        ${ex ? '' : `<div class="card import-card"><button class="row compact" data-action="import-json"><div class="row-main">
            <div class="row-title">Importēt no JSON</div></div></button></div>`}
        <input class="text-input" id="ex-name" placeholder="Nosaukums" autocomplete="off" enterkeyhint="done" value="${esc(ex?.name ?? '')}">
        <textarea class="text-input" id="ex-desc" rows="4" placeholder="Apraksts — kas tas par vingrinājumu (nav obligāts)">${esc(ex?.description ?? '')}</textarea>
        <input type="file" id="ex-image-file" accept="image/*" hidden>
        <div class="image-field" id="ex-image"></div>
        <div class="field-label">Tips</div>
        ${chipGroup('cat', categories, category, 'Tipa nosaukums')}
        <div class="field-label">Nepieciešamais komplekts</div>
        ${chipGroup('kit', kits, kit, 'Komplekta nosaukums')}
        <div class="card form-card">
            <label class="form-row"><span id="target-label">${targetLabel(category)}</span>
                <input type="number" class="inline-num" id="ex-target" inputmode="numeric" pattern="[0-9]*" placeholder="— bpm"
                       min="${BPM_MIN}" max="${BPM_MAX}" value="${ex?.targetBpm ?? ''}"></label>
            <label class="form-row"><span>Vadošā roka (L/R)</span>
                <input type="checkbox" class="switch" id="ex-hand" ${usesHand ? 'checked' : ''}></label>
        </div>
        ${ex ? `<button class="danger-btn" id="ex-archive">${ex.archived ? 'Atjaunot no arhīva' : 'Arhivēt'}</button>` : ''}
    `, sheet => {
        const name = $('#ex-name', sheet), target = $('#ex-target', sheet), handSwitch = $('#ex-hand', sheet);
        const imageFile = $('#ex-image-file', sheet), imageField = $('#ex-image', sheet);
        let image;

        const showImage = blob => {
            imageField.innerHTML = blob
                ? `<img alt=""><div class="row-actions"><button type="button" data-pick>Mainīt attēlu</button>
                   <button type="button" class="danger" data-clear>Noņemt</button></div>`
                : '<button type="button" class="link" data-pick>+ Pievienot attēlu</button>';
            if (!blob) return;
            const img = $('img', imageField);
            img.onload = () => URL.revokeObjectURL(img.src);
            img.src = URL.createObjectURL(blob);
        };
        showImage(null);
        if (ex) imageOf(ex.id).then(blob => { if (blob && image === undefined) showImage(blob); });
        imageField.onclick = e => {
            if (e.target.closest('[data-pick]')) imageFile.click();
            if (e.target.closest('[data-clear]')) showImage(image = null);
        };
        imageFile.onchange = async () => {
            const file = imageFile.files[0];
            imageFile.value = '';
            if (!file) return;
            try { showImage(image = await shrinkImage(file)); } catch { toast('Neizdevās nolasīt attēlu'); }
        };

        let handTouched = !!ex;
        handSwitch.onchange = () => { handTouched = true; };

        const cat = bindChipGroup(sheet, 'cat', category, value => {
            $('#target-label', sheet).textContent = targetLabel(value);
            if (!handTouched) handSwitch.checked = !HANDLESS_CATEGORIES.includes(value);
        });
        const kitGroup = bindChipGroup(sheet, 'kit', kit);

        const save = async () => {
            const n = name.value.trim(), c = cat.get(), k = kitGroup.get();
            if (!n) return name.focus();
            if (!c) return cat.input.focus();
            if (!k) return kitGroup.input.focus();
            const targetBpm = target.value.trim() === '' ? null : Number(target.value);
            if (targetBpm !== null && !(Number.isInteger(targetBpm) && targetBpm >= BPM_MIN && targetBpm <= BPM_MAX)) {
                target.focus();
                return toast(`Temps jābūt no ${BPM_MIN} līdz ${BPM_MAX}`);
            }
            await saveExercise({
                id: ex?.id ?? crypto.randomUUID(),
                name: n,
                category: c,
                kit: k,
                description: $('#ex-desc', sheet).value.trim() || null,
                targetBpm,
                usesHand: handSwitch.checked,
                archived: ex?.archived ?? false,
                createdAt: ex?.createdAt ?? Date.now(),
            }, image);
            if (ex && detailId === ex.id) loadDetailImage();
            await setMeta('lastCategory', c);
            await setMeta('lastKit', k);
            closeSheet();
            render();
            if (!ex) toast(`Pievienots: ${n}`);
        };
        $('#ex-save', sheet).onclick = save;
        name.onkeydown = cat.input.onkeydown = kitGroup.input.onkeydown = target.onkeydown =
            e => { if (e.key === 'Enter') save(); };

        if (ex) $('#ex-archive', sheet).onclick = async () => {
            await saveExercise({ ...ex, archived: !ex.archived });
            closeSheet();
            if (!ex.archived) closeDetail();
            render();
        };
        if (focusDesc) {
            const desc = $('#ex-desc', sheet);
            desc.focus();
            desc.setSelectionRange(desc.value.length, desc.value.length);
        } else if (!ex) name.focus();
    });
}

function openSettingsSheet() {
    prepareBackupImages();
    const last = state.meta.lastBackup;
    const archived = state.exercises.filter(e => e.archived).sort((a, b) => collator.compare(a.name, b.name));

    openSheet(`
        <div class="sheet-head"><span class="link"></span><h2>Dati</h2><button class="link right strong" data-close>Gatavs</button></div>
        <div class="card">
            <button class="row" data-action="export"><div class="row-main">
                <div class="row-title">Eksportēt rezerves kopiju</div>
                <div class="row-sub">${last ? `Pēdējā: ${fmtStamp.format(new Date(last))}` : 'Vēl nav veidota'}</div>
            </div></button>
            <button class="row" id="import-btn"><div class="row-main">
                <div class="row-title">Atjaunot no kopijas</div>
                <div class="row-sub">Aizstāj visus pašreizējos datus</div>
            </div></button>
        </div>
        <div class="card form-card">
            <button class="row" data-action="reload"><div class="row-main">
                <div class="row-title">Pārlādēt lietotni</div>
                <div class="row-sub">Ielādē jaunāko versiju, dati paliek</div>
            </div></button>
        </div>
        <input type="file" id="import-file" accept=".json,application/json" hidden>
        <p class="footnote">${state.exercises.length} vingrinājumi · ${state.logs.length} ieraksti${persisted ? ' · krātuve aizsargāta pret automātisku dzēšanu' : ''}</p>
        ${archived.length ? `<div class="group-title">Arhivētie</div><div class="card">${archived.map(e => `
            <div class="row compact"><div class="row-main"><div class="row-title">${esc(e.name)}</div>
                <div class="row-sub">${esc(e.category)} · ${esc(e.kit)} · ${logsOf(e.id).length} ieraksti</div></div>
                <div class="row-actions"><button data-restore="${e.id}">Atjaunot</button><button class="danger" data-remove="${e.id}">Dzēst</button></div>
            </div>`).join('')}</div>` : ''}
    `, sheet => {
        const file = $('#import-file', sheet);
        $('#import-btn', sheet).onclick = () => file.click();
        file.onchange = () => file.files[0] && importFile(file.files[0]);
        sheet.querySelectorAll('[data-restore]').forEach(b => b.onclick = async () => {
            await saveExercise({ ...exById(b.dataset.restore), archived: false });
            render();
            openSettingsSheet();
        });
        sheet.querySelectorAll('[data-remove]').forEach(b => b.onclick = async () => {
            const ex = exById(b.dataset.remove);
            if (!confirm(`Neatgriezeniski dzēst "${ex.name}" un visus tā ierakstus?`)) return;
            await removeExercise(ex.id);
            render();
            openSettingsSheet();
        });
    });
}

//======================================================================================================================
//                                                       BACKUP
//======================================================================================================================

async function prepareBackupImages() {
    backupImages = null;
    try {
        backupImages = await Promise.all((await getAll('images')).map(async ({ blob, ...rest }) =>
            ({ ...rest, data: await blobToDataUrl(blob) })));
    } catch (err) {
        toast(`Neizdevās sagatavot attēlus: ${err.message}`);
    }
}

function exportData() {
    /*
        Not async up to navigator.share(): iOS rejects share() unless it runs in the same task as the tap.
        That is why the images are read beforehand, when the data sheet opens.
    */
    if (!backupImages) return toast('Attēli vēl tiek sagatavoti, mēģini vēlreiz');
    const data = { app: 'drumnotes', schema: BACKUP_SCHEMA, exportedAt: new Date().toISOString(),
                   exercises: state.exercises, logs: state.logs,
                   images: backupImages.filter(i => exById(i.exerciseId)) };
    const now = new Date();
    const name = `drumnotes-${dateStr(now)}-${timeStr(now).replace(':', '')}.json`;
    const file = new File([JSON.stringify(data, null, 1)], name, { type: 'application/json' });

    const done = async () => {
        await setMeta('lastBackup', Date.now());
        render();
        toast('Rezerves kopija izveidota');
    };

    if (navigator.canShare?.({ files: [file] })) {
        navigator.share({ files: [file] }).then(done, err => { if (err.name !== 'AbortError') toast(`Kļūda: ${err.message}`); });
    } else {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(file);
        a.download = name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        done();
    }
}

function validBackup(d) {
    const isDate = s => /^\d{4}-\d\d-\d\d$/.test(s);
    const isTime = s => /^\d\d:\d\d$/.test(s);
    return d?.app === 'drumnotes' && d.schema <= BACKUP_SCHEMA && Array.isArray(d.exercises) && Array.isArray(d.logs)
        && d.exercises.every(e => typeof e.id === 'string' && typeof e.name === 'string' && typeof e.kit === 'string'
            && (e.description == null || typeof e.description === 'string')
            && (e.category === undefined || typeof e.category === 'string')
            && (e.targetBpm == null || Number.isInteger(e.targetBpm))
            && (e.usesHand === undefined || typeof e.usesHand === 'boolean'))
        && d.logs.every(l => typeof l.id === 'string' && typeof l.exerciseId === 'string' && isDate(l.date)
            && isTime(l.time) && Number.isInteger(l.bpmFrom) && (l.bpmTo === null || Number.isInteger(l.bpmTo))
            && [undefined, null, 'L', 'R'].includes(l.hand)
            && (l.subdivisions === undefined || (Array.isArray(l.subdivisions) && l.subdivisions.every(s => SUBDIVISIONS.includes(s))))
            && (l.technique == null || typeof l.technique === 'string'))
        && (d.images === undefined || (Array.isArray(d.images) && d.images.every(i => typeof i.id === 'string'
            && typeof i.exerciseId === 'string' && typeof i.data === 'string' && i.data.startsWith(IMAGE_DATA_PREFIX))));
}

async function importFile(file) {
    let data;
    try { data = JSON.parse(await file.text()); } catch { return toast('Nevar nolasīt failu'); }
    if (!validBackup(data)) return toast('Fails nav derīga rezerves kopija');
    let images;
    try {
        images = await Promise.all((data.images ?? []).map(async ({ data: url, ...rest }) => ({ ...rest, blob: await dataUrlToBlob(url) })));
    } catch { return toast('Kopijā ir bojāts attēls'); }
    const imageCount = await read('images', s => s.count());

    const when = data.exportedAt ? fmtStamp.format(new Date(data.exportedAt)) : 'nezināma datuma';
    if (!confirm(`Aizstāt pašreizējos datus (${state.exercises.length} vingr., ${state.logs.length} ier., ${imageCount} att.) `
               + `ar kopiju no ${when} (${data.exercises.length} vingr., ${data.logs.length} ier., ${images.length} att.)?`)) return;

    await replaceAll(data.exercises.map(normalizeExercise), data.logs.map(normalizeLog), images);
    closeSheet();
    closeDetail();
    render();
    toast('Dati atjaunoti');
}

//======================================================================================================================
//                                                      JSON IMPORT
//======================================================================================================================

const nameKey = name => name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('lv');

function parseAdditions(text) {
    /*
        Tolerates a code fence or prose around the JSON. Returns null when the text is not an additions document.
    */
    let d;
    try { d = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); } catch { return null; }
    return d?.app === 'drumnotes' && d.type === 'additions' && Array.isArray(d.exercises) && d.exercises.length ? d.exercises : null;
}

function validAddition(e) {
    const filled = v => typeof v === 'string' && v.trim() !== '';
    return filled(e?.name) && filled(e.category) && filled(e.kit)
        && (e.description == null || typeof e.description === 'string')
        && (e.targetBpm == null || (Number.isInteger(e.targetBpm) && e.targetBpm >= BPM_MIN && e.targetBpm <= BPM_MAX))
        && (e.usesHand == null || typeof e.usesHand === 'boolean');
}

function openJsonSheet() {
    openSheet(`
        <div class="sheet-head"><button class="link" data-close>Atcelt</button><h2>Importēt no JSON</h2>
            <button class="link right strong" id="json-next">Tālāk</button></div>
        <textarea class="text-input" id="json-text" rows="10" placeholder="Ielīmē JSON šeit"
                  autocapitalize="off" autocorrect="off" spellcheck="false"></textarea>
    `, sheet => {
        const text = $('#json-text', sheet);
        $('#json-next', sheet).onclick = () => previewAdditions(text.value);
        text.focus();
    });
}

function previewAdditions(text) {
    const items = parseAdditions(text);
    if (!items) return toast('Tekstā nav derīga vingrinājumu JSON');
    const bad = items.findIndex(e => !validAddition(e));
    if (bad >= 0) return toast(`Kļūda ${bad + 1}. vingrinājumā`);

    const taken = new Set(state.exercises.map(e => nameKey(e.name)));
    const fresh = [], skipped = [];
    const now = Date.now();
    items.forEach((e, i) => {
        const key = nameKey(e.name);
        if (taken.has(key)) return skipped.push(e);
        taken.add(key);
        fresh.push(normalizeExercise({
            id: crypto.randomUUID(),
            name: e.name.trim(),
            category: e.category.trim(),
            kit: e.kit.trim(),
            description: e.description?.trim() || null,
            targetBpm: e.targetBpm ?? null,
            usesHand: e.usesHand,
            archived: false,
            createdAt: now + i,
        }));
    });
    openAdditionsSheet(fresh, skipped);
}

function openAdditionsSheet(fresh, skipped) {
    const card = (title, list, sub) => list.length ? `<div class="group-title">${title}</div><div class="card">${list.map(e => `
        <div class="row compact"><div class="row-main"><div class="row-title">${esc(e.name)}</div>
            <div class="row-sub">${esc(sub(e))}</div></div></div>`).join('')}</div>` : '';

    openSheet(`
        <div class="sheet-head"><button class="link" data-close>Atcelt</button><h2>Importēt no JSON</h2><span class="link"></span></div>
        ${card('Tiks pievienoti', fresh, e => [e.category, e.kit, e.targetBpm && `${e.targetBpm} bpm`].filter(Boolean).join(' · '))}
        ${card('Izlaisti', skipped, () => 'Šāds nosaukums jau ir')}
        ${fresh.length ? `<button class="primary" id="add-save">Pievienot (${fresh.length})</button>` : ''}
    `, sheet => {
        const save = $('#add-save', sheet);
        if (save) save.onclick = async () => {
            save.disabled = true;
            await addExercises(fresh);
            closeSheet();
            render();
            toast(`Pievienoti: ${fresh.length}`);
        };
    });
}

//======================================================================================================================
//                                                       EVENTS
//======================================================================================================================

const actions = {
    'log': id => openLogSheet(id),
    'edit-log': id => openLogSheet(state.logs.find(l => l.id === id).exerciseId, id),
    'detail': id => { closeSheet(); openDetail(id); },
    'close-detail': closeDetail,
    'add-exercise': () => openExerciseSheet(),
    'edit-exercise': id => openExerciseSheet(id),
    'edit-desc': id => openExerciseSheet(id, true),
    'view-image': openViewer,
    'settings': openSettingsSheet,
    'export': exportData,
    'reload': () => location.reload(),
    'import-json': openJsonSheet,
    'home-technique': (_, el) => { homeTechnique = el.dataset.value || null; renderHome(); },
    'detail-technique': (_, el) => { detailTechnique = el.dataset.value || null; chartStyle = null; renderDetail(); },
    'chart-style': (_, el) => { chartStyle = el.dataset.value; renderDetail(); },
    'chart-range': (_, el) => { chartRange = Number(el.dataset.days); renderDetail(); },
};

document.addEventListener('click', e => {
    const el = e.target.closest('[data-action]');
    if (el) actions[el.dataset.action]?.(el.dataset.id, el);
});

document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && db) render(); });

//======================================================================================================================
//                                                       STARTUP
//======================================================================================================================

async function init() {
    db = await openDb();
    await loadAll();
    render();
    navigator.storage?.persist?.().then(p => { persisted = p; });
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
}

init().catch(err => {
    $('#home').innerHTML = `<p class="muted">Neizdevās atvērt datubāzi: ${esc(err.message)}</p>`;
});
