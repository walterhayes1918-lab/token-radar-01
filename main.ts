// TOKEN LAUNCH RADAR — make.fun bounty token-radar-01 (Node 22, standard library only).
//
// Reads the sealed DefiLlama snapshot (/input/snapshot.json, or --input <file|dir>),
// separates the protocols that record no token from the ones whose token already
// trades, values every clean pre-token protocol from the snapshot's own figures,
// and writes /output/board.json, /output/data.js, dashboard/, screenshots/ and
// /output/dossier.json (buildDossier from vendor/makefun-board.ts).
//
// THE VALUE MODEL (stated on the dashboard and in the README; every number below
// can be recomputed from the snapshot alone):
//
//   implied_value = TVL x comp_ratio x growth_factor x age_factor x breadth_factor
//
//   comp_ratio    Median market-cap / TVL of the LIVE protocols in the same
//                 DefiLlama category (only those with a recorded mcap; each
//                 live ratio first winsorised to [0.01, 1.00] — a launch
//                 priced above its own TVL is already generous — then
//                 shrunk toward the global median by n/(n+12), because
//                 most categories are thin: on this snapshot 84 of the 197
//                 board rows sit in categories with fewer than three live
//                 comps, and a single capped outlier must not price them.
//                 Clamped to [0.02, 0.60]. A category with no live comp
//                 uses the global median, and every row carries comp_n so
//                 a reader can see how much evidence priced it.
//   growth_factor 1 + clamp(change_7d, -30, +30) / 200, i.e. half of the last
//                 seven days' TVL move is assumed to persist; 1.00 when the
//                 snapshot reports no change. Range [0.85, 1.15].
//   age_factor    0.85 + 0.15 x min(1, days_listed / 1095): a protocol that has
//                 run three years with no token is proven, not stale; a fresh
//                 listing is discounted for unproven TVL. 0.92 when listed_at
//                 is unreported. Range [0.85, 1.00].
//   breadth_factor 1 + 0.02 x min(chains - 1, 10): distribution across chains is
//                 worth up to +20% at launch. Range [1.00, 1.20].
//
// UNIVERSE: every protocol that records no token (gecko_id and symbol both null)
// and is not a wrapped / staked / bridged product of a token that already
// trades — the watchlist's own exclusion rule (category, version-marker names,
// wrapped/staked/staking words, exchange prefixes) applied WITHOUT the $50M
// floor. The 40-protocol watchlist is therefore a subset of the board, and the
// board also ranks the early protocols below the floor that a radar exists to
// find. Live protocols are never ranked; they are the comp set, counted and
// set aside on the dashboard.
//
// FARM PLANS: five concrete steps per protocol, generated from its category
// (what the core action is), its first chain (where, and what gas costs there),
// and its size (a position sized to the protocol, never a slogan). Every step
// names a dollar amount and a time.
//
// Determinism: no clock, no randomness, no network. Dates derive from the
// snapshot's as_of; every sort has a slug tie-break; two runs write identical
// bytes.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';

interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

const here = fileURLToPath(new URL('.', import.meta.url));
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
const round2 = (x: number): number => Math.round(x * 100) / 100;
const round4 = (x: number): number => Math.round(x * 10000) / 10000;

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

function money(x: number): string {
  const trim = (s: string): string => s.replace(/\.0+$/, '');
  if (x >= 1e9) return `$${trim((x / 1e9).toFixed(2))}B`;
  if (x >= 1e6) return `$${trim((x / 1e6).toFixed(1))}M`;
  if (x >= 1e3) return `$${trim((x / 1e3).toFixed(1))}k`;
  return `$${Math.round(x)}`;
}

/* ---------------- universe: who is pre-token, who is set aside ------------- */

const PRODUCT_CATEGORIES = new Set([
  'Bridge', 'Canonical Bridge', 'Cross Chain Bridge', 'Liquid Staking',
  'Liquid Restaking', 'Restaked BTC', 'CEX',
]);
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
const VERSION_SUFFIX = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const PRODUCT_WORD = /\b(wrapped|staked|staking)\b/i;

function recordsToken(p: Protocol): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

/** Why a no-token protocol is still not a launch candidate, or null if clean. */
function productReason(p: Protocol): string | null {
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return `${p.category} product`;
  if (VERSION_SUFFIX.test(p.name)) return 'versioned relaunch of a tokened protocol';
  if (PRODUCT_WORD.test(p.name)) return 'wrapped/staked product of a traded token';
  if (EXCHANGE_PREFIXES.some((e) => p.name.startsWith(e))) return 'exchange product';
  return null;
}

/* ---------------- the comp set: what live tokens are worth per TVL -------- */

interface Comp { ratio: number; n: number; raw: number }

function buildComps(protocols: Protocol[]): { global: Comp; byCategory: Map<string, Comp> } {
  const live = protocols.filter((p) => recordsToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const winsorised = (p: Protocol): number => clamp(p.mcap_usd! / p.tvl_usd, 0.01, 1.0);
  const globalRaw = median(live.map(winsorised));
  const global: Comp = { ratio: clamp(globalRaw, 0.02, 0.6), n: live.length, raw: globalRaw };
  const buckets = new Map<string, number[]>();
  for (const p of live) {
    const key = p.category ?? 'Uncategorised';
    const list = buckets.get(key) ?? [];
    list.push(winsorised(p));
    buckets.set(key, list);
  }
  const byCategory = new Map<string, Comp>();
  for (const [key, ratios] of [...buckets.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const raw = median(ratios);
    const w = ratios.length / (ratios.length + 12); // thin categories borrow the global median, hard
    byCategory.set(key, { ratio: clamp(w * raw + (1 - w) * globalRaw, 0.02, 0.6), n: ratios.length, raw });
  }
  return { global, byCategory };
}

/* ---------------- farm plans: concrete, costed, timed --------------------- */

// What "using the protocol" means, per category: [core action, second action, watch-out].
const PLAYBOOK: Record<string, [string, string, string]> = {
  'Risk Curators': ['deposit into its highest-TVL curated vault', 'add a second vault on a different underlying market', 'curator vaults can reallocate; check the vault timelock before sizing up'],
  'Onchain Capital Allocator': ['deposit into its flagship allocator vault', 'split across two strategies so both allocation paths see your wallet', 'allocator shares may have a withdrawal queue; test a small exit first'],
  'Dexs': ['provide liquidity in its deepest pool', 'trade through the pool weekly in both directions, not just LP', 'impermanent loss is the real cost; prefer stable or correlated pairs'],
  'Lending': ['supply its largest market and borrow a small amount against it', 'open a second position in a different collateral market', 'keep health factor above 1.5; a liquidation erases the farm'],
  'Yield': ['deposit into its main yield vault', 'compound manually once a week so activity is spread over time', 'headline APY is often incentive-subsidised and decays; track the base rate'],
  'Yield Aggregator': ['deposit into its largest strategy vault', 'add a second strategy on another chain if it has one', 'aggregator layers add contract risk on top of the underlying protocol'],
  'RWA': ['buy or deposit into its flagship tokenised-asset product', 'hold through at least one distribution or redemption cycle', 'RWA products may be permissioned or region-gated; confirm eligibility first'],
  'Derivatives': ['open a small, delta-hedged position and keep margin topped up', 'trade a second market so volume is not single-pair', 'funding payments bleed a passive position; size for the funding, not the notional'],
  'CDP': ['mint its stablecoin against collateral and keep the vault healthy', 'use the minted stablecoin in one partner pool', 'depeg and liquidation risk sit with you, not the protocol'],
  'Basis Trading': ['deposit into its delta-neutral basis vault', 'add a second tranche or a manual hedged position beside it', 'basis compresses in calm markets; the yield is not a fixed rate'],
  'Restaking': ['restake through its operator set and delegate', 'spread across two operators or AVS categories', 'slashing conditions are new and untested; cap the share of your stack'],
  'Collateral Markets': ['deposit collateral and delegate it to its operators', 'add a second collateral type when supported', 'withdrawal delays are measured in weeks, not blocks'],
  'Chain': ['bridge in and use its native apps weekly', 'hold a balance and transact across several distinct contracts', 'a chain with no token may still never issue one; cap total exposure'],
  'Payments': ['route real payments through it weekly', 'keep a working balance rather than a parked lump', 'payment volume, not balance, is what a snapshot would measure'],
  'Prediction Market': ['trade its most liquid markets with small, regular tickets', 'provide liquidity on one long-dated market', 'resolution disputes can lock capital; read the rules per market'],
  'Insurance': ['buy cover or underwrite a small policy', 'renew once so the record spans two policy periods', 'underwriting capital can be claimed against; treat it as at-risk'],
  'Stablecoin Wrapper': ['wrap and hold its stablecoin in a partner pool', 'use it as collateral in one lending market', 'wrapper risk stacks on the underlying stablecoin risk'],
  'CeDeFi': ['deposit into its flagship earn product', 'keep a second product line active in parallel', 'custody terms decide what you actually own; read them before depositing'],
  'Governance Incentives': ['lock or delegate through its incentive programme', 'vote or claim on schedule so the record is continuous', 'incentive programmes end; do not chase a rate that is about to stop'],
  'Staking Pool': ['stake through its pool and keep the receipt token', 'add a second validator or pool for breadth', 'unbonding periods lock capital; check the exit clock first'],
  'Liquidity Manager': ['deposit into its managed liquidity vault', 'add a second pair with different volatility', 'manager fees compound against you in flat markets'],
  'CDP Manager': ['open a managed CDP position and keep its collateral ratio conservative', 'add a second collateral type so both vault paths see your wallet', 'a manager automates rebalancing, not liquidation risk; watch the ratio yourself'],
  'OTC Marketplace': ['settle one small OTC trade end to end', 'repeat with a second counterparty or asset pair', 'counterparty and settlement risk are the product; verify escrow before sending'],
  'Farm': ['stake into its main farm pool', 'add a second pool and harvest on a weekly cadence', 'farm yields are emissions, not revenue; they decay as TVL arrives'],
  'Anchor BTC': ['mint or hold its anchored BTC product in a partner pool', 'use it as collateral in one lending market', 'the anchor is only as good as its redemption path; test a small exit'],
  'Leveraged Farming': ['open a small leveraged farm position with a wide liquidation buffer', 'add a second pool at lower leverage for comparison', 'leverage turns a yield farm into a liquidation clock; size for the buffer'],
  'Crypto Card Issuer': ['fund the card and make real weekly payments with it', 'keep a working balance across two statement cycles', 'card programmes are region-gated and can be withdrawn; confirm eligibility'],
  'Dual-Token Stablecoin': ['hold both sides of its dual-token system in a partner pool', 'mint or redeem once so the full cycle is on record', 'dual-token pegs depend on the volatile side holding value in stress'],
  'Decentralized BTC': ['mint or hold its decentralised BTC and use it in one DeFi market', 'test the redemption path with a small amount', 'bridge and signer risk sit behind the BTC wrapper; read the custody model'],
  'Uncollateralized Lending': ['supply its main pool, or borrow only with a repayment record in mind', 'open a second position in a different borrower market', 'no collateral means defaults are socialised across suppliers'],
  'Indexes': ['buy its flagship index product and hold through a rebalance', 'add a second index with a different theme', 'index fees and rebalancing slippage compound quietly against you'],
  'Interest Rate Derivatives': ['open a small fixed-vs-floating rate position', 'trade a second tenor so the record is not single-market', 'rate positions bleed margin when the curve moves; size for variation margin'],
};
const DEFAULT_PLAY: [string, string, string] = [
  'use its core product with a real position, not a dust test',
  'repeat the core action on a second market, pool or chain it supports',
  'no points programme is recorded in the snapshot; treat any launch as unannounced',
];

// Rough round-trip gas for a deposit + weekly touch, by chain family (USD).
function gasBudget(chain: string): number {
  if (chain === 'Ethereum') return 60;
  if (chain === 'Bitcoin') return 25;
  if (['Solana', 'Base', 'Arbitrum', 'Optimism', 'Polygon', 'Binance', 'Tron'].includes(chain)) return 6;
  return 12;
}

/** A position sized to the protocol: visible in its TVL, never dominant. */
function positionSize(tvl: number): number {
  if (tvl >= 5e8) return 10000;
  if (tvl >= 1e8) return 5000;
  if (tvl >= 5e7) return 2500;
  if (tvl >= 2e7) return 1000;
  return 500;
}

function farmSteps(p: Protocol, implied: number): string[] {
  const chain = p.chains[0] ?? 'its main chain';
  const play = PLAYBOOK[p.category ?? ''] ?? DEFAULT_PLAY;
  const size = positionSize(p.tvl_usd);
  const gas = gasBudget(chain);
  const poolShare = implied * 0.05 * (size / Math.max(p.tvl_usd, 1));
  return [
    `Fund a fresh wallet on ${chain} with ${money(size + gas)} (position plus ~$${gas} gas budget); bridging or buying in takes 10-30 minutes, and a clean wallet keeps this farm's record separate.`,
    `Within the first week, ${play[0]} on ${p.name} with ${money(size)} — about ${size / p.tvl_usd >= 0.0001 ? `${((size / p.tvl_usd) * 100).toFixed(2)}%` : `${((size / p.tvl_usd) * 10000).toFixed(2)} bps`} of its ${money(p.tvl_usd)} TVL: a real position a snapshot can see, still small enough to exit in one transaction.`,
    `In week two, ${play[1]} with a further ${money(Math.round(size / 2))}, then touch the position once a week for 8-12 weeks; sustained use over months is what launch snapshots reward.`,
    `Hold at least 60-90 days and check monthly for a points programme, quest page or snapshot notice (15 minutes a month); if a 5% community pool were split by TVL share, this position maps to roughly ${money(poolShare)} of implied value.`,
    `Risk check before sizing up: ${play[2]}. Cap total exposure at ${money(size * 2)} until ${p.name} confirms a token; records-no-token is not a promise of one.`,
  ];
}

/* ---------------- scoring -------------------------------------------------- */

interface Row {
  rank: number; slug: string; name: string; category: string;
  chains: string[]; tvl_usd: number; change_7d: number | null;
  listed_at: string | null; age_days: number | null;
  comp_ratio: number; comp_n: number; growth_factor: number;
  age_factor: number; breadth_factor: number;
  implied_value_usd: number; watchlist: boolean;
  pool_5pct_usd: number; pool_per_10k_usd: number;
  farm_steps: string[];
}

function scoreAll(snap: Snapshot): { rows: Row[]; meta: Record<string, unknown> } {
  const { global, byCategory } = buildComps(snap.protocols);
  const watch = new Set(snap.watchlist);
  const asOf = Date.parse(`${snap.as_of}T00:00:00Z`);
  const live = snap.protocols.filter(recordsToken);
  const noToken = snap.protocols.filter((p) => !recordsToken(p));
  const excluded = noToken.filter((p) => productReason(p) !== null);
  const clean = noToken.filter((p) => productReason(p) === null);

  const scored = clean.map((p) => {
    const comp = byCategory.get(p.category ?? 'Uncategorised') ?? global;
    const growth = p.change_7d === null ? 1 : 1 + clamp(p.change_7d, -30, 30) / 200;
    const ageDays = p.listed_at === null ? null : Math.max(0, Math.round((asOf - Date.parse(`${p.listed_at}T00:00:00Z`)) / 86400000));
    const age = ageDays === null ? 0.92 : 0.85 + 0.15 * Math.min(1, ageDays / 1095);
    const breadth = 1 + 0.02 * Math.min(Math.max(p.chains.length - 1, 0), 10);
    const implied = Math.max(1, Math.round(p.tvl_usd * comp.ratio * growth * age * breadth));
    return { p, comp, growth, ageDays, age, breadth, implied };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : 1));

  const rows: Row[] = scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category ?? 'Uncategorised',
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    listed_at: s.p.listed_at,
    age_days: s.ageDays,
    comp_ratio: round4(s.comp.ratio),
    comp_n: s.comp.n,
    growth_factor: round4(s.growth),
    age_factor: round4(s.age),
    breadth_factor: round4(s.breadth),
    implied_value_usd: s.implied,
    watchlist: watch.has(s.p.slug),
    pool_5pct_usd: Math.round(s.implied * 0.05),
    pool_per_10k_usd: round2(s.implied * 0.05 * (10000 / Math.max(s.p.tvl_usd, 1))),
    farm_steps: farmSteps(s.p, s.implied),
  }));

  const excludedByReason: Record<string, number> = {};
  for (const p of excluded) {
    const r = productReason(p)!;
    excludedByReason[r] = (excludedByReason[r] ?? 0) + 1;
  }
  const meta = {
    as_of: snap.as_of,
    source: snap.source,
    floor_usd: snap.floor_usd,
    protocols_total: snap.protocols.length,
    live_set_aside: live.length,
    live_with_mcap: global.n,
    no_token_total: noToken.length,
    excluded_products: excluded.length,
    excluded_by_reason: excludedByReason,
    board_rows: rows.length,
    watchlist_total: snap.watchlist.length,
    watchlist_covered: rows.filter((r) => r.watchlist).length,
    global_comp_ratio: round4(global.ratio),
    category_comps: [...byCategory.entries()]
      .map(([category, c]) => ({ category, ratio: round4(c.ratio), raw_median: round4(c.raw), n: c.n }))
      .sort((a, b) => b.n - a.n || (a.category < b.category ? -1 : 1)),
    combined_implied_usd: rows.reduce((a, r) => a + r.implied_value_usd, 0),
    combined_tvl_usd: rows.reduce((a, r) => a + r.tvl_usd, 0),
  };
  return { rows, meta };
}

/** The gate's board rules, checked before anything is written. */
function boardIssue(rows: Row[], snap: Snapshot): string | null {
  if (rows.length < 100 || rows.length > 4000) return `rows=${rows.length}`;
  const slugs = new Set(snap.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  let prev = Infinity;
  for (const r of rows) {
    if (!slugs.has(r.slug) || seen.has(r.slug)) return `slug ${r.slug}`;
    seen.add(r.slug);
    if (r.implied_value_usd <= 0 || r.implied_value_usd > prev) return `value order at ${r.slug}`;
    prev = r.implied_value_usd;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `steps ${r.slug}`;
    for (const s of r.farm_steps) if (s.trim().length < 20 || s.trim().length > 600) return `step length ${r.slug}`;
  }
  for (const slug of snap.watchlist) if (!seen.has(slug)) return `watchlist missing ${slug}`;
  return null;
}

/* ---------------- run ------------------------------------------------------ */

const inputArg = arg('input', process.env.MAKEFUN_INPUT_DIR ?? '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
const snap = JSON.parse(readFileSync(inputFile, 'utf8')) as Snapshot;
const { rows, meta } = scoreAll(snap);
const issue = boardIssue(rows, snap);
if (issue !== null) {
  process.stderr.write(`token radar: board fails the gate: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ meta, rows })}\n`);
writeFileSync(join(out, 'data.js'), `window.RADAR=${JSON.stringify({ meta, rows })};\n`);

function copyDir(from: string, to: string): string[] {
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from).sort()) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

const dash = copyDir(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyDir(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3 || shots.length > 4) {
  process.stderr.write(`token radar: screenshots/ holds ${shots.length} images, need 3-4\n`);
  process.exit(1);
}
writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: { max_files: 400, max_bytes: 4_194_304 } }),
);
process.stdout.write(
  `token radar: ${rows.length} pre-token protocols ranked, watchlist ${String(meta.watchlist_covered)}/${String(meta.watchlist_total)} covered, ` +
    `${String(meta.live_set_aside)} live set aside, ${String(meta.excluded_products)} products excluded\n` +
    `token radar: wrote board.json, data.js, dashboard/ (${dash.length} files), screenshots/ (${shots.length}), dossier.json to ${out}\n`,
);
