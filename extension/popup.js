/* Popup logic for GitHub Stars Compare (MV3) */

const els = {
  tokenInput: document.getElementById('tokenInput'),
  toggleToken: document.getElementById('toggleToken'),
  saveToken: document.getElementById('saveToken'),
  refresh: document.getElementById('refresh'),
  range: document.getElementById('range'),
  xMode: document.getElementById('xMode'),
  metric: document.getElementById('metric'),
  xModeToggle: document.getElementById('xModeToggle'),
  metricToggle: document.getElementById('metricToggle'),
  themeToggle: document.getElementById('themeToggle'),
  repoList: document.getElementById('repoList'),
  canvas: document.getElementById('chart'),
  uplotEl: document.getElementById('uplot'),
  starSvg: document.getElementById('starSvg'),
  chkTimeline: document.getElementById('chkTimeline'),
  chkDark: document.getElementById('chkDark'),
  repoSearch: document.getElementById('repoSearch'),
  searchDropdown: document.getElementById('searchDropdown'),
  loading: document.getElementById('loading'),
  legend: document.getElementById('legend'),
  status: document.getElementById('status'),
  exportPNG: document.getElementById('exportPNG'),
  exportSVG: document.getElementById('exportSVG'),
  presetName: document.getElementById('presetName'),
  savePreset: document.getElementById('savePreset'),
  presetSelect: document.getElementById('presetSelect'),
  loadPreset: document.getElementById('loadPreset'),
  deletePreset: document.getElementById('deletePreset'),
  exportLogs: document.getElementById('exportLogs'),
  clearLogs: document.getElementById('clearLogs'),
  openSettings: document.getElementById('openSettings'),
  tokenModal: document.getElementById('tokenModal'),
};

const STORAGE_KEYS = {
  token: 'gh_token',
  repos: 'repos',
  cache: 'stars_cache',
  logs: 'debug_logs',
  theme: 'theme_pref',
};

const SYNC_KEYS = {
  repos: 'repos', // sync list of repos
  presets: 'presets', // { name: string: string[] repos }
  cacheAgg: 'stars_cache_agg', // aggregated monthly cache { repo: {pairs:[[key,count],...], updatedAt:number} }
};

// Parameters aligned to star-history approach
const DEFAULT_PER_PAGE = 30;
const DEFAULT_MAX_REQUEST_AMOUNT = 15;

async function getStorage(keys) {
  return new Promise((resolve) => chrome.storage.local.get(keys, resolve));
}

async function setStorage(obj) {
  return new Promise((resolve) => chrome.storage.local.set(obj, resolve));
}

async function getSync(keys) {
  return new Promise((resolve) => chrome.storage.sync.get(keys, resolve));
}

async function setSync(obj) {
  return new Promise((resolve) => chrome.storage.sync.set(obj, resolve));
}

function setStatus(msg) {
  if (!els.status) return;
  els.status.textContent = msg || '';
}

// ---------- Logging -----------
async function appendLog(entry) {
  try {
    const st = await getStorage([STORAGE_KEYS.logs]);
    const logs = st[STORAGE_KEYS.logs] || [];
    logs.push({ t: new Date().toISOString(), ...entry });
    // Keep bounded
    if (logs.length > 2000) logs.splice(0, logs.length - 2000);
    await setStorage({ [STORAGE_KEYS.logs]: logs });
  } catch (e) {
    console.warn('Falha ao registrar log:', e);
  }
}

async function exportLogs() {
  const st = await getStorage([STORAGE_KEYS.logs]);
  const logs = st[STORAGE_KEYS.logs] || [];
  const blob = new Blob([logs.map(l => JSON.stringify(l)).join('\n') + '\n'], { type: 'text/plain' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = 'stars-compare-logs.txt';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function clearLogs() {
  await setStorage({ [STORAGE_KEYS.logs]: [] });
  setStatus('Logs limpos.');
  setTimeout(() => setStatus(''), 1000);
}

function normalizeRepo(input) {
  if (!input) return null;
  let s = input.trim();
  try {
    if (s.startsWith('http')) {
      const u = new URL(s);
      if (u.hostname !== 'github.com') return null;
      const parts = u.pathname.split('/').filter(Boolean);
      if (parts.length < 2) return null;
      return `${parts[0]}/${parts[1]}`;
    }
  } catch {}
  if (s.includes('#')) s = s.split('#')[0];
  const parts = s.split('/').filter(Boolean);
  if (parts.length >= 2) return `${parts[0]}/${parts[1]}`;
  return null;
}

function repoToColor(repo) {
  // Simple deterministic color from string hash
  let hash = 0;
  for (let i = 0; i < repo.length; i++) {
    hash = ((hash << 5) - hash + repo.charCodeAt(i)) | 0;
  }
  const hue = Math.abs(hash) % 360;
  return `hsl(${hue},70%,55%)`;
}

function monthKey(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function monthsBetween(start, end) {
  const keys = [];
  const d = new Date(start.getFullYear(), start.getMonth(), 1);
  const last = new Date(end.getFullYear(), end.getMonth(), 1);
  while (d <= last) {
    keys.push(monthKey(d));
    d.setMonth(d.getMonth() + 1);
  }
  return keys;
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function parseLinkHeader(header) {
  if (!header) return {};
  const links = {};
  const parts = header.split(',');
  for (const p of parts) {
    const m = p.match(/<([^>]+)>;\s*rel="([^"]+)"/);
    if (m) links[m[2]] = m[1];
  }
  return links;
}

async function fetchStars(repo, token, sinceDate = null, onProgress = null, cutoffDate = null) {
  // Returns array of ISO strings for starred_at
  const headers = {
    Accept: 'application/vnd.github.v3.star+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) headers['Authorization'] = `token ${token}`;
  const perPage = 100;
  let url = `https://api.github.com/repos/${repo}/stargazers?per_page=${perPage}`;
  const stars = [];
  const MAX_PAGES = 100; // evita travar em repositórios gigantes (≈10k stars)
  let pageCount = 0;
  let lastTotalPages = null;

  while (url) {
    pageCount++;
    if (pageCount > MAX_PAGES) {
      await appendLog({ level: 'warn', repo, msg: 'Limite de páginas alcançado', pageCount, MAX_PAGES });
      break;
    }

    if (onProgress) onProgress({ repo, page: pageCount, total: lastTotalPages });
    await appendLog({ level: 'info', repo, msg: 'Buscando página', url });
    const res = await fetch(url, { headers });
    if (res.status === 404) throw new Error(`Repositório não encontrado: ${repo}`);
    if (res.status === 401) throw new Error('Token inválido ou expirado.');
    if (res.status === 403) {
      const reset = res.headers.get('x-ratelimit-reset');
      const when = reset ? new Date(Number(reset) * 1000).toLocaleString() : 'desconhecido';
      throw new Error(`Limite de API atingido. Tente após ${when}.`);
    }
    if (!res.ok) throw new Error(`Falha ao buscar stargazers: ${res.status}`);
    const data = await res.json();
    let pageHasNewerThanCutoff = false;
    for (const item of data) {
      if (item && item.starred_at) {
        const t = new Date(item.starred_at);
        if (cutoffDate && t >= cutoffDate) pageHasNewerThanCutoff = true;
        if (sinceDate && t < sinceDate) {
          // We can stop early if results sorted ascending? They are sorted by starred_at desc by default? Actually GitHub returns by starred date ascending (oldest first) for stargazers? Not guaranteed. So we can't early break.
        }
        stars.push(item.starred_at);
      } else if (item && item.starred_at === undefined) {
        // Fallback: if API didn’t return starred_at (shouldn’t happen with header), we skip
      }
    }
    if (cutoffDate && !pageHasNewerThanCutoff) {
      await appendLog({ level: 'info', repo, msg: 'Interrompendo por cutoff', cutoff: cutoffDate.toISOString(), page: pageCount });
      break;
    }
    const link = res.headers.get('link');
    const links = parseLinkHeader(link);
    if (links.last) {
      try {
        const u = new URL(links.last);
        const p = u.searchParams.get('page');
        if (p) lastTotalPages = Number(p);
      } catch {}
    }
    url = links.next || null;
    // Avoid long loops freezing UI: yield
    await new Promise((r) => setTimeout(r, 0));
  }
  await appendLog({ level: 'info', repo, msg: 'Coleta finalizada', pages: pageCount, stars: stars.length });
  return stars;
}

// ---------- Star-History sampling method ----------
function parseLastPageFromLink(linkHeader) {
  if (!linkHeader) return 1;
  const reg = /next.*[?&]page=(\d*).*last/;
  const m = reg.exec(linkHeader);
  if (m && m[1] && Number.isInteger(Number(m[1]))) return Number(m[1]);
  return 1;
}

async function getRepoStargazersPage(repo, token, page) {
  let url = `https://api.github.com/repos/${repo}/stargazers?per_page=${DEFAULT_PER_PAGE}`;
  if (page !== undefined) url += `&page=${page}`;
  const headers = {
    Accept: 'application/vnd.github.v3.star+json',
  };
  if (token) headers['Authorization'] = `token ${token}`;
  const res = await fetch(url, { headers });
  return res;
}

async function getRepoStargazersCount(repo, token) {
  const headers = { Accept: 'application/vnd.github.v3.star+json' };
  if (token) headers['Authorization'] = `token ${token}`;
  const res = await fetch(`https://api.github.com/repos/${repo}`, { headers });
  if (!res.ok) throw new Error(`Falha ao obter contagem de estrelas: ${res.status}`);
  const data = await res.json();
  return data.stargazers_count;
}

async function getRepoStarRecordsSampled(repo, token, maxRequestAmount = DEFAULT_MAX_REQUEST_AMOUNT) {
  // 1) Initial request to get Link header and determine pageCount
  const firstRes = await getRepoStargazersPage(repo, token);
  if (firstRes.status === 404) throw new Error(`Repositório não encontrado: ${repo}`);
  if (firstRes.status === 401) throw new Error('Token inválido ou expirado.');
  if (firstRes.status === 403) throw new Error('Rate limit atingido.');
  const link = firstRes.headers.get('link') || '';
  const pageCount = parseLastPageFromLink(link);
  const firstData = await firstRes.json();
  if (pageCount === 1 && Array.isArray(firstData) && firstData.length === 0) {
    const err = new Error('Sem histórico de estrelas');
    err.status = 501; // mimic
    throw err;
  }

  // 2) Build request pages SAME as star-history
  const requestPages = [];
  if (pageCount < maxRequestAmount) {
    for (let p = 1; p <= pageCount; p++) requestPages.push(p);
  } else {
    for (let i = 1; i <= maxRequestAmount; i++) {
      requestPages.push(Math.round((i * pageCount) / maxRequestAmount) - 1);
    }
    if (!requestPages.includes(1)) {
      requestPages[0] = 1;
    }
  }

  // 4) Fetch pages in parallel
  const pagePromises = requestPages.map((p) => getRepoStargazersPage(repo, token, p));
  const resArray = await Promise.all(pagePromises);
  const jsonArray = await Promise.all(resArray.map((r) => r.json()));

  // 5) Build records map EXACTLY like star-history
  const starRecordsMap = new Map();
  if (requestPages.length < maxRequestAmount) {
    const starRecordsData = [];
    jsonArray.forEach((data) => {
      const arr = Array.isArray(data) ? data : [];
      starRecordsData.push(...arr);
    });
    for (let i = 0; i < starRecordsData.length; ) {
      const item = starRecordsData[i];
      const dateStr = new Date(item.starred_at).toISOString().slice(0, 10);
      const count = i + 1;
      starRecordsMap.set(dateStr, count);
      i += Math.floor(starRecordsData.length / maxRequestAmount) || 1;
    }
  } else {
    jsonArray.forEach((data, index) => {
      const arr = Array.isArray(data) ? data : [];
      if (arr.length > 0) {
        const starRecord = arr[0];
        const dateStr = new Date(starRecord.starred_at).toISOString().slice(0, 10);
        const pageNum = requestPages[index];
        const approxCount = DEFAULT_PER_PAGE * (pageNum - 1);
        starRecordsMap.set(dateStr, approxCount);
      }
    });
  }

  // 6) Append current total
  const total = await getRepoStargazersCount(repo, token);
  const nowStr = new Date().toISOString().slice(0, 10);
  starRecordsMap.set(nowStr, total);

  // 7) Convert to array and enforce non-decreasing
  const starRecords = [];
  starRecordsMap.forEach((count, date) => starRecords.push({ date, count }));
  // sort by date asc
  starRecords.sort((a, b) => new Date(a.date) - new Date(b.date));
  for (let i = 1; i < starRecords.length; i++) {
    if (starRecords[i].count < starRecords[i - 1].count) {
      starRecords[i].count = starRecords[i - 1].count;
    }
  }
  return starRecords;
}

function recordsToMonthlyPairs(starRecords) {
  if (!starRecords || starRecords.length === 0) return [];
  const start = new Date(starRecords[0].date);
  const end = new Date();
  const keys = monthsBetween(start, end);
  const pairs = [];
  let idx = 0;
  for (const k of keys) {
    const [year, month] = k.split('-');
    const monthEnd = new Date(Number(year), Number(month), 0, 23, 59, 59, 999); // last day of month
    while (idx + 1 < starRecords.length && new Date(starRecords[idx + 1].date) <= monthEnd) idx++;
    const count = idx < starRecords.length ? starRecords[idx].count : 0;
    pairs.push([k, count]);
  }
  return pairs;
}

function aggregateMonthly(starDates, rangeMonths) {
  if (!starDates || starDates.length === 0) return { keys: [], counts: [] };
  const dates = starDates.map((s) => new Date(s)).sort((a, b) => a - b);
  const first = dates[0];
  const last = new Date();
  let keys = monthsBetween(first, last);
  if (rangeMonths !== 'max') {
    const n = Number(rangeMonths) || 60;
    keys = keys.slice(-n);
  }
  const bucket = new Map(keys.map((k) => [k, 0]));
  for (const d of dates) {
    const key = monthKey(d);
    if (bucket.has(key)) bucket.set(key, bucket.get(key) + 1);
  }
  // cumulative
  const counts = [];
  let acc = 0;
  for (const k of keys) {
    acc += bucket.get(k) || 0;
    counts.push(acc);
  }
  return { keys, counts };
}

function aggregateMonthlyFromAggPairs(pairs, rangeMonths) {
  if (!pairs || pairs.length === 0) return { keys: [], counts: [] };
  const keys = pairs.map(p => p[0]);
  const counts = pairs.map(p => p[1]);
  if (rangeMonths === 'max') return { keys, counts };
  const n = Number(rangeMonths) || 60;
  return { keys: keys.slice(-n), counts: counts.slice(-n) };
}

function padNum(n, width) {
  const s = String(n);
  return s.length >= width ? s : '0'.repeat(width - s.length) + s;
}

function derivative(arr) {
  const out = [];
  for (let i = 0; i < arr.length; i++) {
    const prev = i === 0 ? 0 : arr[i - 1];
    out.push(Math.max(0, arr[i] - prev));
  }
  return out;
}

function toDailyTimelineFromRecords(starRecords) {
  if (!starRecords || starRecords.length === 0) return { x: [], y: [] };
  const first = new Date(starRecords[0].date);
  const last = new Date();
  const days = Math.max(1, Math.floor((last - first) / (24 * 3600 * 1000)) + 1);
  const x = Array.from({ length: days }, (_, i) => i);
  const y = new Array(days).fill(0);
  let idx = 0;
  for (const rec of starRecords) {
    const d = new Date(rec.date);
    const dayIndex = Math.max(0, Math.min(days - 1, Math.floor((d - first) / (24 * 3600 * 1000))));
    const val = rec.count;
    for (let i = idx; i <= dayIndex; i++) y[i] = val;
    idx = Math.max(idx, dayIndex);
  }
  for (let i = idx + 1; i < days; i++) y[i] = y[idx];
  return { x, y };
}

function drawChart(canvas, series) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  if (!series || series.length === 0) return;

  // unify x-axis keys
  const allKeys = new Set();
  for (const s of series) for (const k of s.keys) allKeys.add(k);
  const keys = Array.from(allKeys).sort();
  // reindex series counts to unified keys; don't extend beyond series domain
  for (const s of series) {
    const map = new Map(s.keys.map((k, i) => [k, s.counts[i]]));
    const keySet = new Set(s.keys);
    const firstIdx = s.keys.length ? keys.findIndex((k) => keySet.has(k)) : -1;
    const lastIdx = s.keys.length ? keys.reduce((acc, k, i) => (keySet.has(k) ? i : acc), -1) : -1;
    let lastVal = 0;
    let seen = false;
    const newCounts = [];
    keys.forEach((k, i) => {
      if (firstIdx === -1 || i < firstIdx || i > lastIdx) {
        newCounts.push(null);
        return;
      }
      if (map.has(k)) {
        lastVal = map.get(k);
        seen = true;
        newCounts.push(lastVal);
      } else {
        newCounts.push(seen ? lastVal : null);
      }
    });
    s._counts = newCounts;
  }
  const maxYRaw = Math.max(1, ...series.map((s) => Math.max(...s._counts.filter((v) => v != null))));
  const maxY = maxYRaw * 1.05; // headroom to avoid clipping top points

  // layout
  const padL = 44, padR = 10, padT = 10, padB = 28;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const xFor = (i) => padL + (i / Math.max(1, keys.length - 1)) * plotW;
  const yFor = (v) => padT + (1 - v / maxY) * plotH;

  // axes
  ctx.strokeStyle = '#2a2f3a';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padL, padT);
  ctx.lineTo(padL, H - padB);
  ctx.lineTo(W - padR, H - padB);
  ctx.stroke();

  // y ticks (4)
  ctx.fillStyle = '#a0a0a0';
  ctx.font = '11px system-ui';
  const steps = 4;
  for (let i = 0; i <= steps; i++) {
    const v = Math.round((i * maxY) / steps);
    const y = yFor(v);
    ctx.strokeStyle = '#1a1e29';
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(W - padR, y);
    ctx.stroke();
    ctx.fillStyle = '#a0a0a0';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(v), padL - 6, y);
  }

  // x ticks monthly at reasonable density
  const maxLabels = 10;
  const step = Math.max(1, Math.floor(keys.length / maxLabels));
  for (let i = 0; i < keys.length; i += step) {
    const x = xFor(i);
    ctx.strokeStyle = '#1a1e29';
    ctx.beginPath();
    ctx.moveTo(x, padT);
    ctx.lineTo(x, H - padB);
    ctx.stroke();
    ctx.fillStyle = '#a0a0a0';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(keys[i], x, H - padB + 6);
  }

  // lines (skip null segments)
  ctx.lineWidth = 2;
  for (const s of series) {
    ctx.strokeStyle = s.color;
    let drawing = false;
    ctx.beginPath();
    for (let i = 0; i < keys.length; i++) {
      const v = s._counts[i];
      if (v == null) { drawing = false; continue; }
      const x = xFor(i);
      const y = yFor(v);
      if (!drawing) { ctx.moveTo(x, y); drawing = true; }
      else { ctx.lineTo(x, y); }
    }
    ctx.stroke();
  }

  // points and hover data
  lastPoints = [];
  const MAX_POINTS_DRAW = 1200;
  let pointCount = 0;
  for (const s of series) {
    for (let i = 0; i < keys.length; i++) {
      const v = s._counts[i];
      if (v == null) continue;
      const x = xFor(i);
      const y = yFor(v);
      if (pointCount < MAX_POINTS_DRAW) {
        ctx.fillStyle = s.color;
        ctx.beginPath();
        ctx.arc(x, y, 2, 0, Math.PI * 2);
        ctx.fill();
        pointCount++;
      }
      lastPoints.push({ x, y, repo: s.repo, color: s.color, key: keys[i], value: v });
    }
  }

  lastScales = { keys };
}

let lastSeriesDrawn = null; // for export + tooltip
let lastKeys = null;
let lastPoints = [];
let lastComputedOutSeries = [];
let hiddenRepos = new Set();
let currentXMode = 'date';
let currentMetric = 'cumulative';
let uplotChart = null;
let systemDarkMql = null;
let searchTimer = null;
let searchIndex = -1;

function renderRepoList(repos) {
  els.repoList.innerHTML = '';
  for (const repo of repos) {
    const li = document.createElement('li');
    const left = document.createElement('div');
    left.className = 'repo-row';
    const sw = document.createElement('span');
    sw.className = 'swatch';
    sw.style.background = repoToColor(repo);
    const txt = document.createElement('span');
    txt.textContent = repo;
    left.append(sw, txt);
    const removeBtn = document.createElement('button');
    removeBtn.textContent = 'Remover';
    removeBtn.addEventListener('click', async () => {
      const st = await getStorage([STORAGE_KEYS.repos]);
      const list = (st[STORAGE_KEYS.repos] || []).filter((r) => r !== repo);
      await setStorage({ [STORAGE_KEYS.repos]: list });
      await setSync({ [SYNC_KEYS.repos]: list });
      renderRepoList(list);
      await renderChart();
    });
    li.append(left, removeBtn);
    els.repoList.appendChild(li);
  }
}

async function addCurrentRepo() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.url) return alert('Não foi possível obter a aba atual.');
  const repo = normalizeRepo(tab.url);
  if (!repo) return alert('A aba atual não parece ser um repositório.');
  const st = await getStorage([STORAGE_KEYS.repos]);
  const list = st[STORAGE_KEYS.repos] || [];
  if (!list.includes(repo)) list.push(repo);
  await setStorage({ [STORAGE_KEYS.repos]: list });
  await setSync({ [SYNC_KEYS.repos]: list });
  renderRepoList(list);
  await renderChart();
}

async function autoAddCurrentRepo() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.url) return;
    const repo = normalizeRepo(tab.url);
    if (!repo) return;
    const st = await getStorage([STORAGE_KEYS.repos]);
    const list = st[STORAGE_KEYS.repos] || [];
    if (!list.includes(repo)) {
      list.push(repo);
      await setStorage({ [STORAGE_KEYS.repos]: list });
      await setSync({ [SYNC_KEYS.repos]: list });
      renderRepoList(list);
    }
  } catch (e) {
    // silencioso
  }
}

async function loadTokenToUI() {
  const st = await getStorage([STORAGE_KEYS.token]);
  els.tokenInput.value = st[STORAGE_KEYS.token] || '';
  try {
    const hasToken = (els.tokenInput.value || '').trim().length > 0;
    if (els.tokenModal) {
      if (hasToken) els.tokenModal.classList.add('hidden');
      else els.tokenModal.classList.remove('hidden');
    }
  } catch {}
}

async function saveTokenFromUI() {
  const val = els.tokenInput.value.trim();
  await setStorage({ [STORAGE_KEYS.token]: val });
  setStatus('Token salvo.');
  setTimeout(() => setStatus(''), 1500);
  if (val && els.tokenModal) {
    els.tokenModal.classList.add('hidden');
  }
  if (val) {
    // prosseguir fluxo após configurar token
    await autoAddCurrentRepo();
    renderChart();
  }
}

async function ensureTokenOrPrompt() {
  const st = await getStorage([STORAGE_KEYS.token]);
  const token = (st[STORAGE_KEYS.token] || '').trim();
  if (!token) {
    if (els.tokenModal) {
      els.tokenModal.classList.remove('hidden');
    }
    setStatus('Informe seu token do GitHub para continuar.');
    return false;
  }
  return true;
}

async function renderChart() {
  const st = await getStorage([STORAGE_KEYS.repos, STORAGE_KEYS.cache, STORAGE_KEYS.token]);
  const reposAll = st[STORAGE_KEYS.repos] || [];
  const cache = st[STORAGE_KEYS.cache] || {};
  const token = st[STORAGE_KEYS.token] || '';
  const range = 'max';
  const xMode = currentXMode;
  const metric = currentMetric;

  // Using Star-History frontend inside iframe; token will be handled there if needed

  if (els.legend) renderLegend(reposAll);

  const repos = reposAll.filter(r => !hiddenRepos.has(r));

  if (repos.length === 0) {
    els.legend.innerHTML = '';
    if (els.starSvg) els.starSvg.src = '';
    setStatus('Adicione repositórios para comparar.');
    return;
  }

  setStatus('Buscando dados de estrelas...');
  await appendLog({ level: 'info', msg: 'RenderChart iniciado', repos, range });
  // sempre máximo, sem cutoff
  let cutoffDate = null;
  const outSeries = [];
  for (const repo of repos) {
    try {
      const res = await tryUseAggSyncOrFetch(
        repo,
        token,
        range,
        (p) => {
          const hint = p.total ? `${p.page}/${p.total}` : `${p.page}`;
          setStatus(`Baixando ${repo}: página ${hint}...`);
        },
        cutoffDate
      );
      if (xMode === 'date') {
        const vals = metric === 'derivative' ? derivative(res.counts) : res.counts;
        outSeries.push({ repo, color: repoToColor(repo), keys: res.keys, counts: vals });
      } else if (xMode === 'timeline_months') {
        const width = Math.max(2, String(Math.max(0, res.counts.length - 1)).length);
        const keysTL = res.counts.map((_, i) => `m${padNum(i, width)}`);
        const vals = metric === 'derivative' ? derivative(res.counts) : res.counts;
        outSeries.push({ repo, color: repoToColor(repo), keys: keysTL, counts: vals });
      } else if (xMode === 'timeline_days') {
        let starRecords = res.starRecords;
        if (!starRecords) {
          starRecords = await getRepoStarRecordsSampled(repo, token, DEFAULT_MAX_REQUEST_AMOUNT);
        }
        const tl = toDailyTimelineFromRecords(starRecords);
        const width = Math.max(2, String(Math.max(0, tl.x.length - 1)).length);
        const keysTL = tl.x.map(i => `d${padNum(i, width)}`);
        const vals = metric === 'derivative' ? derivative(tl.y) : tl.y;
        outSeries.push({ repo, color: repoToColor(repo), keys: keysTL, counts: vals });
      }
    } catch (e) {
      console.error(e);
      await appendLog({ level: 'error', repo, msg: e.message, stack: String(e.stack || '') });
      setStatus(`Erro em ${repo}: ${e.message}`);
    }
  }

  // Render via Star-History SVG API for minimal UI
  const typeParam = (els.chkTimeline && els.chkTimeline.checked) ? 'Timeline' : 'Date';
  const themeParam = (els.chkDark && els.chkDark.checked) ? '&theme=dark' : '';
  const url = `https://api.star-history.com/svg?repos=${encodeURIComponent(repos.join(','))}&type=${typeParam}${themeParam}`;
  if (els.starSvg) {
    if (els.loading) els.loading.classList.remove('hidden');
    els.starSvg.onload = () => { if (els.loading) els.loading.classList.add('hidden'); };
    els.starSvg.onerror = () => { if (els.loading) els.loading.classList.add('hidden'); };
    if (els.starSvg.src !== url) {
      els.starSvg.src = url;
    } else {
      // force reload if same URL
      els.starSvg.src = url + `&ts=${Date.now()}`;
    }
  }
  lastComputedOutSeries = [];
  setStatus('');
}

function renderLegend(repos) {
  if (!els.legend) return;
  els.legend.innerHTML = '';
  for (const repo of repos) {
    const item = document.createElement('div');
    item.className = 'legend-item';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = !hiddenRepos.has(repo);
    cb.addEventListener('change', async () => {
      if (cb.checked) hiddenRepos.delete(repo); else hiddenRepos.add(repo);
      await renderChart();
    });
    const lbl = document.createElement('span');
    lbl.className = 'label';
    lbl.textContent = repo;
    lbl.title = 'Mostrar/ocultar';
    lbl.addEventListener('click', () => cb.click());
    const rm = document.createElement('button');
    rm.className = 'remove';
    rm.textContent = '×';
    rm.title = 'Remover repositório';
    rm.addEventListener('click', async () => {
      const st = await getStorage([STORAGE_KEYS.repos]);
      const list = (st[STORAGE_KEYS.repos] || []).filter(r => r !== repo);
      await setStorage({ [STORAGE_KEYS.repos]: list });
      await setSync({ [SYNC_KEYS.repos]: list });
      hiddenRepos.delete(repo);
      renderLegend(list);
      await renderChart();
    });
    item.append(cb, lbl, rm);
    els.legend.appendChild(item);
  }
}

// --------- Search Autocomplete ----------
function hideDropdown() {
  if (els.searchDropdown) els.searchDropdown.classList.add('hidden');
  searchIndex = -1;
}

function onSearchInput() {
  const q = (els.repoSearch.value || '').trim();
  if (searchTimer) clearTimeout(searchTimer);
  if (q.length < 2) { if (els.searchDropdown) els.searchDropdown.innerHTML = ''; hideDropdown(); return; }
  searchTimer = setTimeout(() => doSearch(q), 250);
}

function onSearchKey(e) {
  const list = els.searchDropdown;
  if (!list || list.classList.contains('hidden')) return;
  const items = Array.from(list.querySelectorAll('li'));
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    if (items.length === 0) return;
    searchIndex = (searchIndex + 1) % items.length;
    updateActive(items);
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    if (items.length === 0) return;
    searchIndex = (searchIndex - 1 + items.length) % items.length;
    updateActive(items);
  } else if (e.key === 'Enter') {
    e.preventDefault();
    if (items[searchIndex]) items[searchIndex].click();
  } else if (e.key === 'Escape') {
    hideDropdown();
  }
}

function updateActive(items) {
  items.forEach((li, idx) => li.classList.toggle('active', idx === searchIndex));
}

async function doSearch(query) {
  try {
    const st = await getStorage([STORAGE_KEYS.token]);
    const token = st[STORAGE_KEYS.token] || '';
    const headers = token ? { Authorization: `token ${token}` } : {};
    const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(query)}&per_page=7`;
    const res = await fetch(url, { headers });
    if (!res.ok) throw new Error('Falha na busca');
    const data = await res.json();
    const items = Array.isArray(data.items) ? data.items : [];
    renderDropdown(items);
  } catch (e) {
    renderDropdown([]);
  }
}

function renderDropdown(items) {
  if (!els.searchDropdown) return;
  els.searchDropdown.innerHTML = '';
  for (const it of items) {
    const li = document.createElement('li');
    const wrap = document.createElement('div');
    wrap.style.display = 'flex';
    wrap.style.flexDirection = 'column';
    const name = document.createElement('div');
    name.className = 'repo-name';
    name.textContent = it.full_name || `${it.owner?.login || ''}/${it.name || ''}`;
    const desc = document.createElement('div');
    desc.className = 'repo-desc';
    desc.textContent = (it.description || '').trim();
    wrap.append(name, desc);
    li.append(wrap);
    li.addEventListener('click', async () => {
      const repo = (it.full_name || '').toLowerCase();
      if (repo) {
        await addRepo(repo);
        els.repoSearch.value = '';
        hideDropdown();
      }
    });
    els.searchDropdown.appendChild(li);
  }
  if (items.length > 0) {
    els.searchDropdown.classList.remove('hidden');
    searchIndex = -1;
  } else {
    hideDropdown();
  }
}

async function addRepo(repo) {
  const st = await getStorage([STORAGE_KEYS.repos]);
  const list = st[STORAGE_KEYS.repos] || [];
  if (!list.includes(repo)) list.push(repo);
  await setStorage({ [STORAGE_KEYS.repos]: list });
  await setSync({ [SYNC_KEYS.repos]: list });
  hiddenRepos.delete(repo);
  renderLegend(list);
  await renderChart();
}

// -------- Toolbar icon from popup (fallback) --------
async function applyActionIconFromPopup() {
  const sizes = [16, 32, 48, 128];
  const images = {};
  for (const sz of sizes) {
    images[sz] = drawStarImageData(sz);
  }
  try {
    await chrome.action.setIcon({ imageData: images });
  } catch (e) {
    // ignore
  }
}

function drawStarImageData(size) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, size, size);
  const cx = size / 2;
  const cy = size / 2;
  const spikes = 5;
  const outer = size * 0.45;
  const inner = size * 0.20;
  ctx.beginPath();
  let rot = Math.PI / 2 * 3;
  let x = cx;
  let y = cy - outer;
  ctx.moveTo(x, y);
  for (let i = 0; i < spikes; i++) {
    x = cx + Math.cos(rot) * outer;
    y = cy + Math.sin(rot) * outer;
    ctx.lineTo(x, y);
    rot += Math.PI / 5;

    x = cx + Math.cos(rot) * inner;
    y = cy + Math.sin(rot) * inner;
    ctx.lineTo(x, y);
    rot += Math.PI / 5;
  }
  ctx.lineTo(cx, cy - outer);
  ctx.closePath();
  ctx.fillStyle = '#FFD54A';
  ctx.strokeStyle = '#F5C30B';
  ctx.lineWidth = Math.max(1, Math.floor(size * 0.06));
  ctx.fill();
  ctx.stroke();
  return ctx.getImageData(0, 0, size, size);
}

function redrawFromCache() {
  if (!lastComputedOutSeries) return;
  const filtered = lastComputedOutSeries.filter(s => !hiddenRepos.has(s.repo));
  renderUPlot(filtered);
  lastSeriesDrawn = filtered.map(s => ({ repo: s.repo, color: s.color, _counts: s._counts }));
  lastKeys = Array.from(new Set(filtered.flatMap(s => s.keys))).sort();
  // rebuild legend with toggles
  els.legend.innerHTML = '';
  for (const s of lastComputedOutSeries) {
    const item = document.createElement('div');
    item.className = 'legend-item' + (hiddenRepos.has(s.repo) ? ' muted' : '');
    item.title = 'Clique para mostrar/ocultar';
    const sw = document.createElement('span');
    sw.className = 'swatch';
    sw.style.background = s.color;
    const t = document.createElement('span');
    t.textContent = s.repo;
    item.append(sw, t);
    item.addEventListener('click', () => {
      if (hiddenRepos.has(s.repo)) hiddenRepos.delete(s.repo); else hiddenRepos.add(s.repo);
      redrawFromCache();
    });
    els.legend.appendChild(item);
  }
}

function unifyKeys(series) {
  const all = new Set();
  for (const s of series) for (const k of s.keys) all.add(k);
  const keys = Array.from(all).sort();
  return keys;
}

function renderUPlot(series) {
  if (!els.uplotEl || typeof uPlot === 'undefined') return;
  const themeMode = getEffectiveTheme();
  const colors = themeMode === 'dark'
    ? { axis: '#a0a0a0', grid: '#1a1e29', ticks: '#2a2f3a', font: '#a0a0a0' }
    : { axis: '#333333', grid: '#e5e7eb', ticks: '#9ca3af', font: '#374151' };
  // Build unified domain keys
  const keys = unifyKeys(series);
  // Map keys to numeric x-axis depending on mode
  let xVals;
  if (currentXMode === 'date') {
    xVals = keys.map((k) => {
      const [y, m] = k.split('-');
      return new Date(Number(y), Number(m) - 1, 1).getTime(); // milliseconds for uPlot time
    });
  } else {
    // timeline labels like mNNN/dNNN → use index order
    xVals = keys.map((_, i) => i);
  }
  // Build y series aligned to keys, with nulls outside domain
  const ySeries = series.map((s) => {
    const map = new Map(s.keys.map((k, i) => [k, s.counts[i]]));
    const kset = new Set(s.keys);
    const firstIdx = s.keys.length ? keys.findIndex((k) => kset.has(k)) : -1;
    const lastIdx = s.keys.length ? keys.reduce((acc, k, i) => (kset.has(k) ? i : acc), -1) : -1;
    let last = 0; let seen = false;
    return keys.map((k, i) => {
      if (firstIdx === -1 || i < firstIdx || i > lastIdx) return null;
      if (map.has(k)) { last = map.get(k); seen = true; return last; }
      return seen ? last : null;
    });
  });

  // uPlot expects data as [x, y1, y2, ...]
  const data = [xVals, ...ySeries];

  // Destroy previous chart if any
  if (uplotChart) {
    try { uplotChart.destroy(); } catch {}
    uplotChart = null;
  }

  const width = Math.max(520, Math.floor(els.uplotEl.clientWidth || 720));
  const height = 240;

  const seriesCfg = [{ label: currentXMode === 'date' ? 'Data' : 'Índice' }];
  for (let i = 0; i < series.length; i++) {
    seriesCfg.push({
      label: series[i].repo,
      stroke: series[i].color,
      width: 2,
      points: { show: true, size: 3 },
      show: !hiddenRepos.has(series[i].repo),
    });
  }

  const opts = {
    width,
    height,
    scales: {
      x: { time: currentXMode === 'date' },
      y: { auto: true },
    },
    axes: [
      {
        scale: 'x',
        stroke: colors.axis,
        grid: { show: true, stroke: colors.grid, width: 1 },
        ticks: { stroke: colors.ticks, width: 1 },
        font: '12px system-ui',
        values: currentXMode === 'date'
          ? (u, splits) => splits.map(t => {
              const d = new Date(t);
              const yy = d.getFullYear();
              const mm = String(d.getMonth() + 1).padStart(2, '0');
              return `${yy}-${mm}`;
            })
          : null,
      },
      {
        scale: 'y',
        stroke: colors.axis,
        grid: { show: true, stroke: colors.grid, width: 1 },
        ticks: { stroke: colors.ticks, width: 1 },
        font: '12px system-ui',
      },
    ],
    series: seriesCfg,
    legend: { show: false },
    cursor: {
      focus: { prox: 32 },
      bind: {
        mousemove: (u, targ, handler) => handler,
      },
    },
    hooks: {
      setCursor: [
        (u) => {
          const idx = u.cursor.idx;
          if (idx == null || idx < 0) { hideTooltip(); return; }
          const left = u.posToVal(u.cursor.left, 'x');
          // Build tooltip content from visible series at idx
          let lines = [];
          let any = false;
          for (let si = 1; si < u.series.length; si++) {
            if (u.series[si].show === false) continue;
            const v = u.data[si][idx];
            if (v == null) continue;
            any = true;
            const label = u.series[si].label;
            lines.push(`${label}: ${v}`);
          }
          if (!any) { hideTooltip(); return; }
          const ts = u.data[0][idx];
          const xLabel = currentXMode === 'date' ? new Date(ts).toISOString().slice(0,10) : String(idx);
          const html = `${xLabel}<br>${lines.join('<br>')}`;
          const bbox = els.uplotEl.getBoundingClientRect();
          const px = u.cursor.left;
          const py = u.cursor.top;
          showTooltip(px, py, html);
        }
      ],
    },
  };

  uplotChart = new uPlot(opts, data, els.uplotEl);
}

function applyThemeClass(mode) {
  // mode: 'dark' | 'light'
  const root = document.documentElement;
  if (mode === 'light') root.classList.add('theme-light');
  else root.classList.remove('theme-light');
}

function getEffectiveTheme() {
  // returns 'dark' or 'light'
  const pref = (window._themePref || 'system');
  if (pref === 'dark') return 'dark';
  if (pref === 'light') return 'light';
  // system
  const m = systemDarkMql || window.matchMedia('(prefers-color-scheme: dark)');
  return m.matches ? 'dark' : 'light';
}

async function loadThemePref() {
  const st = await getStorage([STORAGE_KEYS.theme]);
  const pref = st[STORAGE_KEYS.theme] || 'system';
  window._themePref = pref;
  updateThemeToggleLabel();
  const eff = getEffectiveTheme();
  applyThemeClass(eff);
}

async function cycleTheme() {
  const cur = window._themePref || 'system';
  const next = cur === 'system' ? 'dark' : cur === 'dark' ? 'light' : 'system';
  window._themePref = next;
  await setStorage({ [STORAGE_KEYS.theme]: next });
  updateThemeToggleLabel();
  applyThemeClass(getEffectiveTheme());
  redrawFromCache();
}

function updateThemeToggleLabel() {
  if (!els.themeToggle) return;
  const pref = window._themePref || 'system';
  els.themeToggle.textContent = pref === 'system' ? 'Sistema' : (pref === 'dark' ? 'Escuro' : 'Claro');
}

function cycleXMode() {
  const next = currentXMode === 'date' ? 'timeline_months' : currentXMode === 'timeline_months' ? 'timeline_days' : 'date';
  currentXMode = next;
  if (els.xModeToggle) {
    els.xModeToggle.textContent = next === 'date' ? 'Data (calendário)' : next === 'timeline_months' ? 'Linha do tempo (meses)' : 'Linha do tempo (dias)';
  }
  renderChart();
}

function toggleMetric() {
  currentMetric = currentMetric === 'cumulative' ? 'derivative' : 'cumulative';
  if (els.metricToggle) {
    els.metricToggle.textContent = currentMetric === 'cumulative' ? 'Cumulativo' : 'Derivada';
  }
  renderChart();
}

function showTooltip(x, y, content) {
  if (!els.tooltip) return;
  els.tooltip.innerHTML = content;
  els.tooltip.style.left = `${x}px`;
  els.tooltip.style.top = `${y}px`;
  els.tooltip.classList.remove('hidden');
}

function hideTooltip() {
  if (!els.tooltip) return;
  els.tooltip.classList.add('hidden');
}

function onCanvasMove(ev) {
  if (!lastPoints || lastPoints.length === 0) return hideTooltip();
  const rect = els.canvas.getBoundingClientRect();
  const scaleX = els.canvas.width / rect.width;
  const scaleY = els.canvas.height / rect.height;
  const x = (ev.clientX - rect.left) * scaleX;
  const y = (ev.clientY - rect.top) * scaleY;
  // find nearest point within radius
  let best = null;
  let bestDist2 = 100; // ~10px radius (in canvas units)
  for (const p of lastPoints) {
    const dx = p.x - x;
    const dy = p.y - y;
    const d2 = dx * dx + dy * dy;
    if (d2 < bestDist2) { best = p; bestDist2 = d2; }
  }
  if (best) {
    // Convert canvas coords back to CSS px for positioning tooltip
    const cssX = best.x / scaleX;
    const cssY = best.y / scaleY;
    showTooltip(cssX, cssY, `${best.repo}<br>${best.key}: ${best.value}`);
  } else {
    hideTooltip();
  }
}

function initEvents() {
  if (els.toggleToken && els.tokenInput) {
    els.toggleToken.addEventListener('click', () => {
      els.tokenInput.type = els.tokenInput.type === 'password' ? 'text' : 'password';
    });
  }
  if (els.saveToken) els.saveToken.addEventListener('click', saveTokenFromUI);
  if (els.refresh) els.refresh.addEventListener('click', renderChart);
  if (els.range) els.range.addEventListener('change', renderChart);
  if (els.chkTimeline) els.chkTimeline.addEventListener('change', renderChart);
  if (els.chkDark) els.chkDark.addEventListener('change', renderChart);
  if (els.repoSearch) {
    els.repoSearch.addEventListener('input', onSearchInput);
    els.repoSearch.addEventListener('keydown', onSearchKey);
    els.repoSearch.addEventListener('focus', () => {
      if (els.searchDropdown && els.searchDropdown.children.length > 0) els.searchDropdown.classList.remove('hidden');
    });
    els.repoSearch.addEventListener('blur', () => setTimeout(hideDropdown, 100));
  }
  // uPlot handles mouse events; tooltip managed via hooks
  if (els.exportPNG) els.exportPNG.addEventListener('click', exportPNG);
  if (els.exportSVG) els.exportSVG.addEventListener('click', exportSVG);
  if (els.savePreset) els.savePreset.addEventListener('click', onSavePreset);
  if (els.loadPreset) els.loadPreset.addEventListener('click', onLoadPreset);
  if (els.deletePreset) els.deletePreset.addEventListener('click', onDeletePreset);
  if (els.exportLogs) els.exportLogs.addEventListener('click', exportLogs);
  if (els.clearLogs) els.clearLogs.addEventListener('click', clearLogs);
  if (els.openSettings && els.tokenModal) {
    els.openSettings.addEventListener('click', () => {
      els.tokenModal.classList.toggle('hidden');
    });
  }
}

async function init() {
  initEvents();
  await loadTokenToUI();
  const st = await getStorage([STORAGE_KEYS.repos]);
  // Prefer synced repos if available
  const syn = await getSync([SYNC_KEYS.repos, SYNC_KEYS.presets, SYNC_KEYS.cacheAgg]);
  const repos = syn[SYNC_KEYS.repos] || st[STORAGE_KEYS.repos] || [];
  await setStorage({ [STORAGE_KEYS.repos]: repos });
  if (els.repoList) renderRepoList(repos);
  if (els.presetSelect) loadPresetsToUI(syn[SYNC_KEYS.presets] || {});
  if (els.range) els.range.value = 'max';
  if (els.chkTimeline) els.chkTimeline.checked = false;
  // Theme
  systemDarkMql = window.matchMedia('(prefers-color-scheme: dark)');
  try {
    systemDarkMql.addEventListener('change', () => {
      if ((window._themePref || 'system') === 'system') {
        applyThemeClass(getEffectiveTheme());
        if (els.chkDark) els.chkDark.checked = getEffectiveTheme() === 'dark';
        renderChart();
      }
    });
  } catch {}
  await loadThemePref();
  if (els.chkDark) els.chkDark.checked = getEffectiveTheme() === 'dark';
  try { await applyActionIconFromPopup(); } catch {}
  // Token optional when using SVG API
  await autoAddCurrentRepo();
  renderChart();
}

init().catch((e) => {
  console.error(e);
  setStatus(`Falha ao inicializar: ${e.message}`);
});

// -------- Export ---------
function download(filename, url) {
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function exportPNG() {
  const url = els.canvas.toDataURL('image/png');
  download('stars-compare.png', url);
}

function escapeXML(s) {
  return s.replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
}

function exportSVG() {
  if (!lastSeriesDrawn || !lastKeys) return alert('Nada para exportar ainda.');
  const W = els.canvas.width;
  const H = els.canvas.height;
  const padL = 44, padR = 10, padT = 10, padB = 28;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const maxY = Math.max(1, ...lastSeriesDrawn.map(s => Math.max(...s._counts))) * 1.05;
  const xFor = (i) => padL + (i / Math.max(1, lastKeys.length - 1)) * plotW;
  const yFor = (v) => padT + (1 - v / maxY) * plotH;

  const parts = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`);
  parts.push(`<rect width="100%" height="100%" fill="#0f1115"/>`);
  // axes
  parts.push(`<path d="M ${padL} ${padT} V ${H - padB} H ${W - padR}" stroke="#2a2f3a" fill="none" stroke-width="1"/>`);
  // y grid + labels
  const steps = 4;
  for (let i = 0; i <= steps; i++) {
    const v = Math.round((i * maxY) / steps);
    const y = yFor(v);
    parts.push(`<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="#1a1e29" stroke-width="1"/>`);
    parts.push(`<text x="${padL - 6}" y="${y}" fill="#a0a0a0" font-size="11" text-anchor="end" dominant-baseline="middle">${v}</text>`);
  }
  // x grid + labels
  const maxLabels = 10;
  const step = Math.max(1, Math.floor(lastKeys.length / maxLabels));
  for (let i = 0; i < lastKeys.length; i += step) {
    const x = xFor(i);
    parts.push(`<line x1="${x}" y1="${padT}" x2="${x}" y2="${H - padB}" stroke="#1a1e29" stroke-width="1"/>`);
    parts.push(`<text x="${x}" y="${H - padB + 6}" fill="#a0a0a0" font-size="11" text-anchor="middle">${escapeXML(lastKeys[i])}</text>`);
  }
  // lines (split segments on nulls)
  for (const s of lastSeriesDrawn) {
    let seg = [];
    for (let i = 0; i < lastKeys.length; i++) {
      const v = s._counts[i];
      if (v == null) {
        if (seg.length >= 2) {
          parts.push(`<polyline fill="none" stroke="${s.color}" stroke-width="2" points="${seg.join(' ')}"/>`);
        }
        seg = [];
        continue;
      }
      seg.push(`${xFor(i)},${yFor(v)}`);
    }
    if (seg.length >= 2) {
      parts.push(`<polyline fill="none" stroke="${s.color}" stroke-width="2" points="${seg.join(' ')}"/>`);
    }
  }
  parts.push(`</svg>`);
  const blob = new Blob([parts.join('')], { type: 'image/svg+xml' });
  const url = URL.createObjectURL(blob);
  download('stars-compare.svg', url);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// -------- Presets (sync) --------
function loadPresetsToUI(presets) {
  els.presetSelect.innerHTML = '';
  const names = Object.keys(presets || {}).sort();
  for (const n of names) {
    const opt = document.createElement('option');
    opt.value = n; opt.textContent = n;
    els.presetSelect.appendChild(opt);
  }
}

async function onSavePreset() {
  const name = (els.presetName.value || '').trim();
  if (!name) return alert('Informe um nome para o preset.');
  const st = await getStorage([STORAGE_KEYS.repos]);
  const repos = st[STORAGE_KEYS.repos] || [];
  const syn = await getSync([SYNC_KEYS.presets]);
  const presets = syn[SYNC_KEYS.presets] || {};
  presets[name] = repos;
  await setSync({ [SYNC_KEYS.presets]: presets });
  loadPresetsToUI(presets);
  setStatus('Preset salvo.');
  setTimeout(() => setStatus(''), 1200);
}

async function onLoadPreset() {
  const name = els.presetSelect.value;
  if (!name) return;
  const syn = await getSync([SYNC_KEYS.presets]);
  const presets = syn[SYNC_KEYS.presets] || {};
  const repos = presets[name] || [];
  await setStorage({ [STORAGE_KEYS.repos]: repos });
  await setSync({ [SYNC_KEYS.repos]: repos });
  renderRepoList(repos);
  renderChart();
}

async function onDeletePreset() {
  const name = els.presetSelect.value;
  if (!name) return;
  const syn = await getSync([SYNC_KEYS.presets]);
  const presets = syn[SYNC_KEYS.presets] || {};
  delete presets[name];
  await setSync({ [SYNC_KEYS.presets]: presets });
  loadPresetsToUI(presets);
}

// -------- Sync aggregated cache --------
function buildAggPairs(keys, counts, limit = 60) {
  const n = keys.length;
  const start = Math.max(0, n - limit);
  const pairs = [];
  for (let i = start; i < n; i++) pairs.push([keys[i], counts[i]]);
  return pairs;
}

async function tryUseAggSyncOrFetch(repo, token, range, onProgress, cutoffDate) {
  // Try sync aggregated cache first
  const syn = await getSync([SYNC_KEYS.cacheAgg]);
  const agg = syn[SYNC_KEYS.cacheAgg] || {};
  const entry = agg[repo];
  if (entry && Array.isArray(entry.pairs)) {
    const { keys, counts } = aggregateMonthlyFromAggPairs(entry.pairs, range);
    return { keys, counts, usedSync: true };
  }
  // Fallback: use star-history sampling method and convert to monthly aggregated pairs
  const sampledRecords = await getRepoStarRecordsSampled(repo, token, DEFAULT_MAX_REQUEST_AMOUNT);
  const pairs = recordsToMonthlyPairs(sampledRecords);
  const keys = pairs.map(p => p[0]);
  const counts = pairs.map(p => p[1]);
  // Update sync aggregated (last 60 months)
  try {
    const limitedPairs = buildAggPairs(keys, counts, 60);
    agg[repo] = { pairs: limitedPairs, updatedAt: Date.now() };
    await setSync({ [SYNC_KEYS.cacheAgg]: agg });
  } catch (e) {
    console.warn('Falha ao salvar cache agregado no sync:', e);
  }
  return { keys, counts, usedSync: false, starRecords: sampledRecords };
}
