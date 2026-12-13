/* Token Launch Radar — board logic.
   Data arrives as window.RADAR from ../data.js, written by main.ts from the
   sealed snapshot: meta (counts, comp table, exclusions) + rows (the ranked
   board, each with its factor breakdown and five-step farm plan).
   The model, stated once more where a reader of the source will find it:
     implied = TVL x comp_ratio x growth x age x breadth
   comp_ratio is the category's median live mcap/TVL shrunk to the global
   median; growth, age and breadth are the bounded factors in index.html.
   This file only renders, filters, sorts and opens detail views — it invents
   no numbers of its own. */
'use strict';

const { meta, rows } = window.RADAR;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const money = (x) => x >= 1e9 ? '$' + (x / 1e9).toFixed(2) + 'B'
  : x >= 1e6 ? '$' + (x / 1e6).toFixed(1) + 'M'
  : x >= 1e3 ? '$' + (x / 1e3).toFixed(1) + 'k' : '$' + Math.round(x);
const pct = (x) => x === null ? '<span class="muted">—</span>'
  : '<span class="' + (x >= 0 ? 'up' : 'down') + '">' + (x >= 0 ? '+' : '') + x.toFixed(1) + '%</span>';
const ageText = (d) => d === null ? 'unreported'
  : d >= 365 ? (d / 365).toFixed(1) + ' yrs' : d >= 30 ? Math.round(d / 30) + ' mo' : d + ' days';

/* ---------- header, KPIs, method cells ---------- */
$('asof').textContent = meta.as_of;
$('k-rows').textContent = meta.board_rows;
$('k-watch').textContent = meta.watchlist_covered + '/' + meta.watchlist_total;
$('k-implied').textContent = money(meta.combined_implied_usd);
$('k-live').textContent = meta.live_set_aside;
$('global-ratio').textContent = meta.global_comp_ratio.toFixed(3) + '×';
$('source').textContent = meta.source + '.';
const topRow = rows[0];
$('hero-note').textContent = '#1 ' + topRow.name + ' — ' + money(topRow.implied_value_usd) +
  ' implied on ' + money(topRow.tvl_usd) + ' TVL (' + topRow.category + ', comp ' + topRow.comp_ratio.toFixed(2) + '×)';
$('excluded-note').textContent = 'Set aside before ranking: ' + meta.live_set_aside +
  ' protocols whose token already trades (the comp set, ' + meta.live_with_mcap + ' with a recorded mcap) and ' +
  meta.excluded_products + ' wrapped / staked / bridged / exchange products of traded tokens. ' +
  'What remains is the board: ' + meta.board_rows + ' of ' + meta.protocols_total + ' protocols.';

/* comp table: the categories carrying the most implied value on this board,
   so the reader sees the ratios that actually price the top of the ranking —
   including thin ones, with their n, not only the deep categories. */
const catImplied = new Map();
for (const r of rows) catImplied.set(r.category, (catImplied.get(r.category) || 0) + r.implied_value_usd);
$('comp-table').innerHTML = meta.category_comps
  .filter((c) => catImplied.has(c.category))
  .sort((a, b) => catImplied.get(b.category) - catImplied.get(a.category))
  .slice(0, 8)
  .map((c) => '<div class="comp-row"><span>' + esc(c.category) + '</span>' +
    '<span class="r">' + c.ratio.toFixed(2) + '×</span>' +
    '<span class="n">n=' + c.n + '</span>' +
    '<span class="n">' + money(catImplied.get(c.category)) + '</span></div>')
  .join('');

/* category bars */
const byCat = new Map();
for (const r of rows) {
  const c = byCat.get(r.category) || { total: 0, n: 0 };
  c.total += r.implied_value_usd; c.n += 1; byCat.set(r.category, c);
}
const catList = [...byCat.entries()].sort((a, b) => b[1].total - a[1].total).slice(0, 8);
const catMax = catList[0][1].total;
$('cat-bars').innerHTML = catList.map(([name, c]) =>
  '<div class="cat-bar"><div class="cat-head">' + esc(name) + ' <span>' + money(c.total) + '</span></div>' +
  '<div class="cat-track"><div class="cat-fill" style="width:' + (100 * c.total / catMax).toFixed(1) + '%"></div></div>' +
  '<div class="fine">' + c.n + ' protocols</div></div>').join('');

/* scatter: log TVL (x) vs log implied (y); watchlist blue, early grey */
(function scatter() {
  const W = 520, H = 205, pad = 34;
  const xs = rows.map((r) => Math.log10(r.tvl_usd));
  const ys = rows.map((r) => Math.log10(r.implied_value_usd));
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const X = (v) => pad + (W - pad - 10) * (v - x0) / (x1 - x0);
  const Y = (v) => H - pad - (H - pad - 12) * (v - y0) / (y1 - y0);
  let svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="TVL against implied value">';
  for (const gx of [7, 8, 9]) {
    svg += '<line x1="' + X(gx) + '" y1="8" x2="' + X(gx) + '" y2="' + (H - pad) + '" stroke="#e4e4e7"/>' +
      '<text x="' + X(gx) + '" y="' + (H - 12) + '" font-size="11" fill="#63636b" text-anchor="middle">$' +
      (gx === 7 ? '10M' : gx === 8 ? '100M' : '1B') + ' TVL</text>';
  }
  for (const gy of [6, 7, 8, 9]) {
    if (gy < y0 || gy > y1) continue;
    svg += '<line x1="' + pad + '" y1="' + Y(gy) + '" x2="' + (W - 10) + '" y2="' + Y(gy) + '" stroke="#f0f0f2"/>' +
      '<text x="' + (pad - 5) + '" y="' + (Y(gy) + 4) + '" font-size="11" fill="#63636b" text-anchor="end">$' +
      (gy === 6 ? '1M' : gy === 7 ? '10M' : gy === 8 ? '100M' : '1B') + '</text>';
  }
  for (const r of [...rows].reverse()) {
    svg += '<circle data-slug="' + esc(r.slug) + '" cx="' + X(Math.log10(r.tvl_usd)).toFixed(1) +
      '" cy="' + Y(Math.log10(r.implied_value_usd)).toFixed(1) + '" r="' + (r.rank <= 5 ? 6 : 4) +
      '" fill="' + (r.watchlist ? '#2563eb' : '#a1a1aa') + '" fill-opacity="0.75">' +
      '<title>#' + r.rank + ' ' + esc(r.name) + ' — ' + money(r.implied_value_usd) + '</title></circle>';
  }
  const t = rows[0];
  svg += '<text x="' + (X(Math.log10(t.tvl_usd)) - 26) + '" y="' + (Y(Math.log10(t.implied_value_usd)) + 44) +
    '" font-size="12" font-weight="800" fill="#1d4ed8" text-anchor="end">#1 ' + esc(t.name) + '</text></svg>';
  $('scatter').innerHTML = svg;
  $('scatter').addEventListener('click', (e) => {
    const slug = e.target.getAttribute && e.target.getAttribute('data-slug');
    if (slug) openDetail(slug);
  });
})();

/* ---------- filters, sorting, table ---------- */
const state = { q: '', cat: '', chain: '', watch: false, sort: 'implied' };
const cats = [...new Set(rows.map((r) => r.category))].sort();
const chains = [...new Set(rows.flatMap((r) => r.chains))].sort();
$('cat').innerHTML = '<option value="">All categories</option>' +
  cats.map((c) => '<option>' + esc(c) + '</option>').join('');
$('chain').innerHTML = '<option value="">All chains</option>' +
  chains.map((c) => '<option>' + esc(c) + '</option>').join('');

const SORTERS = {
  implied: (a, b) => b.implied_value_usd - a.implied_value_usd || a.rank - b.rank,
  per10k: (a, b) => b.pool_per_10k_usd - a.pool_per_10k_usd || a.rank - b.rank,
  tvl: (a, b) => b.tvl_usd - a.tvl_usd || a.rank - b.rank,
  growth: (a, b) => (b.change_7d ?? -999) - (a.change_7d ?? -999) || a.rank - b.rank,
  age: (a, b) => (b.age_days ?? -1) - (a.age_days ?? -1) || a.rank - b.rank,
};
const maxImplied = rows[0].implied_value_usd;

function visible() {
  const q = state.q.trim().toLowerCase();
  return rows.filter((r) =>
    (!state.cat || r.category === state.cat) &&
    (!state.chain || r.chains.includes(state.chain)) &&
    (!state.watch || r.watchlist) &&
    (!q || (r.name + ' ' + r.slug + ' ' + r.category + ' ' + r.chains.join(' ')).toLowerCase().includes(q)),
  ).sort(SORTERS[state.sort]);
}

function render() {
  const list = visible();
  $('showing').textContent = '— showing ' + list.length + ' of ' + rows.length +
    (state.sort === 'per10k' ? ', sorted by pool per $10k farmed' : '');
  $('empty').hidden = list.length > 0;
  $('rows').innerHTML = list.map((r) =>
    '<tr data-slug="' + esc(r.slug) + '">' +
    '<td class="rank num">' + r.rank + '</td>' +
    '<td><span class="pname">' + esc(r.name) + '</span>' +
      (r.watchlist ? '<span class="badge">WATCHLIST</span>' : '<span class="badge early">OFF WATCHLIST</span>') +
      '<br><span class="pslug">' + esc(r.slug) + '</span></td>' +
    '<td>' + esc(r.category) + '</td>' +
    '<td>' + esc(r.chains[0] || '—') + (r.chains.length > 1 ? ' <span class="muted">+' + (r.chains.length - 1) + '</span>' : '') + '</td>' +
    '<td class="money num">' + money(r.tvl_usd) + '</td>' +
    '<td class="num">' + pct(r.change_7d) + '</td>' +
    '<td class="num">' + ageText(r.age_days) + '</td>' +
    '<td class="money num">' + r.comp_ratio.toFixed(2) + '× <span class="comp-n">n=' + r.comp_n + '</span></td>' +
    '<td class="implied num">' + money(r.implied_value_usd) +
      '<div class="imp-bar"><div class="imp-fill" style="width:' +
      Math.max(2, 100 * r.implied_value_usd / maxImplied).toFixed(1) + '%"></div></div></td>' +
    '<td class="money num">' + money(r.pool_per_10k_usd) + '</td></tr>',
  ).join('');
}

$('q').addEventListener('input', (e) => { state.q = e.target.value; render(); });
$('cat').addEventListener('change', (e) => { state.cat = e.target.value; render(); });
$('chain').addEventListener('change', (e) => { state.chain = e.target.value; render(); });
$('sort').addEventListener('change', (e) => { state.sort = e.target.value; render(); });
$('watch-only').addEventListener('change', (e) => { state.watch = e.target.checked; render(); });
$('reset').addEventListener('click', () => {
  Object.assign(state, { q: '', cat: '', chain: '', watch: false, sort: 'implied' });
  $('q').value = ''; $('cat').value = ''; $('chain').value = '';
  $('sort').value = 'implied'; $('watch-only').checked = false; render();
});
document.querySelectorAll('th[data-sort]').forEach((th) =>
  th.addEventListener('click', () => { state.sort = th.dataset.sort; $('sort').value = state.sort; render(); }));
$('rows').addEventListener('click', (e) => {
  const tr = e.target.closest('tr[data-slug]');
  if (tr) openDetail(tr.dataset.slug);
});

/* ---------- detail drawer: breakdown + farm plan ---------- */
function breakRow(label, note, factor, scale) {
  return '<div class="break-row"><div class="lbl">' + label + '<span>' + note + '</span></div>' +
    '<div class="break-track"><div class="break-fill" style="width:' +
    clampPct(100 * factor / scale) + '%"></div></div>' +
    '<div class="val">×' + factor.toFixed(3) + '</div></div>';
}
const clampPct = (x) => Math.max(2, Math.min(100, x)).toFixed(1);

function openDetail(slug) {
  const r = rows.find((x) => x.slug === slug);
  if (!r) return;
  $('drawer-body').innerHTML =
    '<p class="d-eyebrow">RANK #' + r.rank + ' OF ' + rows.length +
      (r.watchlist ? ' · WATCHLIST' : ' · OFF WATCHLIST') + '</p>' +
    '<h2>' + esc(r.name) + '</h2>' +
    '<p class="d-sub">' + esc(r.category) + ' · ' + esc(r.chains.join(', ')) +
      ' · records no token in the snapshot</p>' +
    '<div class="d-implied"><div class="big">' + money(r.implied_value_usd) + '</div>' +
      '<div class="sub">implied launch value · a 5% community pool would be ' + money(r.pool_5pct_usd) +
      ' · a $10k position maps to ' + money(r.pool_per_10k_usd) + ' of it at TVL share</div></div>' +
    '<div class="d-grid">' +
      stat(money(r.tvl_usd), 'TVL') +
      stat(r.change_7d === null ? '—' : (r.change_7d >= 0 ? '+' : '') + r.change_7d.toFixed(1) + '%', 'TVL change, 7 days') +
      stat(ageText(r.age_days), 'listed, tokenless' + (r.listed_at ? ' since ' + r.listed_at : '')) +
      stat(r.chains.length + (r.chains.length === 1 ? ' chain' : ' chains'), 'distribution') +
    '</div>' +
    '<h3 class="d-h">How the number is built</h3>' +
    breakRow('TVL', money(r.tvl_usd) + ' in the snapshot', 1, 1) +
    breakRow('comp_ratio', r.category + ' live median, n=' + r.comp_n +
      (r.comp_n < 3 ? ' — thin comp, shrunk hard to the global median' : ''), r.comp_ratio, 0.6) +
    breakRow('growth', 'half of the 7-day move persists', r.growth_factor, 1.2) +
    breakRow('age', 'proven tokenless run', r.age_factor, 1.2) +
    breakRow('breadth', r.chains.length + ' chains of distribution', r.breadth_factor, 1.2) +
    '<p class="fine num-line">' + money(r.tvl_usd) + ' × ' + r.comp_ratio.toFixed(3) + ' × ' +
      r.growth_factor.toFixed(3) + ' × ' + r.age_factor.toFixed(3) + ' × ' +
      r.breadth_factor.toFixed(3) + ' = ' + money(r.implied_value_usd) + '</p>' +
    '<h3 class="d-h">How to farm it — five steps, costed</h3>' +
    '<ol class="steps">' + r.farm_steps.map((s) => '<li>' + esc(s) + '</li>').join('') + '</ol>' +
    '<p class="d-caveat">Records-no-token is DefiLlama\'s record as of ' + meta.as_of +
      ', not proof no token exists, and not a promise one is coming. ' +
      'Size any farm as money that can return zero.</p>';
  $('drawer').hidden = false;
  $('scrim').hidden = false;
  $('drawer').scrollTop = 0;
}
function stat(v, k) {
  return '<div class="d-stat"><div class="v">' + esc(v) + '</div><div class="k">' + esc(k) + '</div></div>';
}
function closeDetail() { $('drawer').hidden = true; $('scrim').hidden = true; }
$('drawer-close').addEventListener('click', closeDetail);
$('scrim').addEventListener('click', closeDetail);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDetail(); });

/* ---------- deep links (also how the screenshots were taken) ---------- */
const params = new URLSearchParams(location.search);
if (params.get('cat')) { state.cat = params.get('cat'); $('cat').value = state.cat; }
if (params.get('chain')) { state.chain = params.get('chain'); $('chain').value = state.chain; }
if (params.get('q')) { state.q = params.get('q'); $('q').value = state.q; }
if (params.get('watch') === '1') { state.watch = true; $('watch-only').checked = true; }
if (params.get('sort') && SORTERS[params.get('sort')]) {
  state.sort = params.get('sort'); $('sort').value = state.sort;
}
render();
if (params.get('slug')) {
  openDetail(params.get('slug'));
  if (params.get('drawer') === 'steps') {
    const head = [...document.querySelectorAll('.d-h')].pop();
    if (head) $('drawer').scrollTop = head.offsetTop - 16;
  }
}
if (params.get('view') === 'board') document.body.classList.add('board-only');
