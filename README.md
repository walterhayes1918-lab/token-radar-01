# Token Launch Radar

[![make.fun](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/walterhayes1918-lab/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/walterhayes1918-lab/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01)

Which pre-token protocol is worth farming next? This entry for make.fun's
[token-radar-01](https://make.fun/bounty/token-radar-01) bounty reads the sealed
DefiLlama snapshot, separates the protocols that record no token from the ones
whose token already trades, and ranks every clean pre-token protocol by what
its launch would be worth — each with a concrete, costed farm plan.

## The board

- **197 protocols ranked** — the whole clean pre-token universe in the snapshot,
  not just the 40-protocol watchlist above the $50M floor. The watchlist is
  covered 40/40 (checked in code before anything is written); the other 157 are
  the early protocols below the floor that a radar exists to find.
- **416 live protocols set aside** — never ranked; they are the comp set.
- **145 wrapped / staked / bridged / exchange products excluded** — a wrapped
  product of a traded token is not a token that does not exist yet.

## The value model

```
implied_value = TVL x comp_ratio x growth_factor x age_factor x breadth_factor
```

- **comp_ratio** — median market-cap/TVL of the *live* protocols in the same
  DefiLlama category (each live ratio first winsorised to [0.01, 1.00]: a launch
  priced above its own TVL is already generous), shrunk toward the global
  median by n/(n+12) and clamped to [0.02, 0.60]. The shrinkage is deliberately
  hard — 84 of the 197 board rows sit in categories with fewer than three live
  comps, so a single outlier must not price them; every row carries its comp_n
  so the evidence behind each price is visible. No live comp → global median.
- **growth_factor** — `1 + clamp(change_7d, -30, +30)/200`: half of the last
  seven days' TVL move is assumed to persist. Range [0.85, 1.15].
- **age_factor** — `0.85 + 0.15 x min(1, days_listed/1095)`: three years running
  with no token is proven, not stale; a fresh listing is discounted. [0.85, 1.00].
- **breadth_factor** — `1 + 0.02 x min(chains - 1, 10)`: distribution across
  chains is worth up to +20% at launch.

No hardcoded names and no airdrop flags: every input is a snapshot field, and
every number on the dashboard can be recomputed from the snapshot alone. The
detail view shows each protocol's factor breakdown multiplied out.

The board ranks by implied value; the dashboard also sorts by **pool per $10k
farmed** — if 5% of supply went to farmers split by TVL share, what a $10k
position maps to. Small protocols beat giants on that column, which is the
farmer's actual decision.

## Farm plans

Five steps per protocol, generated from its category (what the core action
is), its first chain (where, and what gas costs there) and its size (a position
sized to the protocol). Every step names a dollar amount and a duration, and
the last step is always the risk check.

## Run it

Node 22.18+, standard library only, no network:

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
# then open out/dashboard/index.html
```

`main.ts` writes `board.json`, `data.js`, `dashboard/`, `screenshots/` and
`dossier.json` (via `vendor/makefun-board.ts`) to the output directory. Two
runs on the same snapshot write identical bytes: no clock, no randomness, slug
tie-breaks everywhere.

The dashboard is a static Bento Grid page (Inter + JetBrains Mono, subsetted
and bundled locally) with search, category/chain filters, five sort orders, a
log–log size-vs-value scatter, and a detail drawer per protocol.

## Caveats

"Records no token" is DefiLlama's record as of the snapshot, not proof that no
token exists, and implied value is this radar's claim about a launch that may
never happen — not a prediction and not financial advice.

MIT licensed.
