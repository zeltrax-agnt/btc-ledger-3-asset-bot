// BTC Ledger bot — causal multi-asset trend follower with drawdown control.
//
// Reads one candle line per asset on stdin, answers one JSON decision per line.
// Strategy (see STRATEGY.md): per-asset fast/slow EMA trend + momentum filter,
// capped positions, per-position trailing stop, and an equity-drawdown guard
// that de-risks to BTC. No network, no randomness, no file writes.

import * as readline from "node:readline";

// ---- tunable parameters (tuned on the practice window, validated on halves) ----
// Patient trend rider: enter on mild trend confirmation, then HOLD through
// noise. Exits are deliberately loose — tight exits and a tight drawdown
// guard were measured to churn in chop and miss rallies (sweeps 1-4).
// The drawdown guard is crash protection only, not chop protection.
const FAST_SPAN = 6; // steps (1.5h) — fast EMA
const SLOW_SPAN = 16; // steps (4h) — slow EMA
const MOM_LOOKBACK = 12; // steps (3h) — momentum window
const ENTRY_EDGE = 0; // fast above slow by any amount confirms the trend
const MOM_MIN = 0.005; // 3h momentum must exceed +0.5% to enter
const EXIT_EDGE = -0.01; // fast 1% below slow -> exit (strong reversal only)
const MOM_EXIT = -1; // momentum exit DISABLED (it whipsawed in chop)
const TRAIL_STOP = 0.06; // exit if close falls 6% below peak since entry
const TARGET_PCT = 50; // target position size, % of total holdings E
const MAX_ASSETS = 3; // max assets held at once
const COOLDOWN = 2; // steps to wait after an exit before re-entering same asset
const DD_GUARD = 0.05; // de-risk everything if equity drawdown exceeds 5%
const DD_BLOCK = 0.02; // block new entries if drawdown exceeds 2%
const LAST_ENTRY_STEP = 276; // no new entries in the final 12 steps
const LAST_STEP = 287; // no orders on the final step (they never fill)

const SCALE = 1000000000000n; // pBTC per BTC / per whole unit
const ASSETS = ["ETH", "SOL", "RAY"] as const;
type Asset = (typeof ASSETS)[number];

interface Candle {
  asset: Asset;
  t: number;
  open: bigint;
  high: bigint;
  low: bigint;
  close: bigint;
}

interface AssetState {
  closes: number[]; // close prices as floats (pBTC per unit)
  emaFast: number | null;
  emaSlow: number | null;
  posQty: bigint; // units in 1e-12
  peakSinceEntry: number; // highest close seen while holding
  cooldownUntil: number; // step index
  pendingBuySpend: bigint; // pBTC reserved by unfilled buys
  pendingSellQty: bigint; // units reserved by unfilled sells
}

const state = new Map<Asset, AssetState>();
for (const a of ASSETS) {
  state.set(a, {
    closes: [],
    emaFast: null,
    emaSlow: null,
    posQty: 0n,
    peakSinceEntry: 0,
    cooldownUntil: -1,
    pendingBuySpend: 0n,
    pendingSellQty: 0n,
  });
}

let btcBal: bigint = SCALE; // 1 BTC in pBTC
const latestClose = new Map<Asset, bigint>();
for (const a of ASSETS) latestClose.set(a, 0n);

let step = -1; // current 15-min step index (increments on first line of a step)
let lastT = -1;
let equityPeak = 1.0; // in BTC

function totalHoldings(): bigint {
  let e = btcBal;
  for (const a of ASSETS) {
    const q = state.get(a)!.posQty;
    if (q > 0n) e += (q * latestClose.get(a)!) / SCALE;
  }
  return e;
}

function equityNow(): number {
  return Number(totalHoldings()) / 1e12;
}

function emaUpdate(prev: number | null, price: number, span: number): number {
  const k = 2 / (span + 1);
  return prev === null ? price : price * k + prev * (1 - k);
}

function decide(c: Candle): { action: string; pct?: number } {
  const s = state.get(c.asset)!;
  const price = Number(c.close);

  // --- process fills for this asset at this candle's open ---
  // (fills happen before this step's first line; the first line of the asset
  // at a new step is when its pending orders fill at this open)
  // We handle fills lazily: pending orders were recorded with the open they
  // will fill at = the next candle's open, which is this line's open.
  // Apply them now, before deciding on this line.
  if (s.pendingBuySpend > 0n) {
    const spend = s.pendingBuySpend;
    const qty = ((spend * 9970n) / 10000n) * SCALE / BigInt(c.open);
    if (qty > 0n) {
      btcBal -= spend;
      s.posQty += qty;
      s.peakSinceEntry = Math.max(s.peakSinceEntry, price);
    }
    s.pendingBuySpend = 0n;
  }
  if (s.pendingSellQty > 0n) {
    const qty = s.pendingSellQty > s.posQty ? s.posQty : s.pendingSellQty;
    if (qty > 0n) {
      s.posQty -= qty;
      btcBal += ((qty * BigInt(c.open)) / SCALE) * 9970n / 10000n;
    }
    s.pendingSellQty = 0n;
  }

  // --- update indicators ---
  s.closes.push(price);
  if (s.closes.length > 200) s.closes.shift();
  s.emaFast = emaUpdate(s.emaFast, price, FAST_SPAN);
  s.emaSlow = emaUpdate(s.emaSlow, price, SLOW_SPAN);
  if (s.posQty > 0n && price > s.peakSinceEntry) s.peakSinceEntry = price;

  // --- equity / drawdown guard (valued at latest closes incl. this line) ---
  const eq = equityNow();
  if (eq > equityPeak) equityPeak = eq;
  // Once flat, the peak resets: the guard protects open positions, and a
  // stale all-time peak must not block entries forever after one losing trade.
  const anyPosition = ASSETS.some((a) => state.get(a)!.posQty > 0n || state.get(a)!.pendingBuySpend > 0n);
  if (!anyPosition) equityPeak = eq;
  const dd = equityPeak > 0 ? 1 - eq / equityPeak : 0;

  const hold = { action: "hold" };
  if (step >= LAST_STEP) return hold;

  const E = totalHoldings();
  const posValue = (s.posQty * c.close) / SCALE; // pBTC at latest close
  const held = ASSETS.filter((a) => state.get(a)!.posQty > 0n).length;

  // Drawdown guard: de-risk everything.
  if (dd >= DD_GUARD && s.posQty > 0n) {
    s.cooldownUntil = step + COOLDOWN;
    s.pendingSellQty = s.posQty;
    return { action: "sell", pct: 100 };
  }

  // Need enough history for the slow EMA + momentum.
  if (s.closes.length < SLOW_SPAN + 2 || s.emaFast === null || s.emaSlow === null) return hold;

  const mom = s.closes.length > MOM_LOOKBACK
    ? price / s.closes[s.closes.length - 1 - MOM_LOOKBACK] - 1
    : 0;
  const trend = s.emaFast / s.emaSlow - 1;

  const wantLong = trend > ENTRY_EDGE && mom > MOM_MIN;
  const wantExit =
    trend < EXIT_EDGE ||
    mom < MOM_EXIT ||
    (s.posQty > 0n && s.peakSinceEntry > 0 && price < s.peakSinceEntry * (1 - TRAIL_STOP));

  // --- exits ---
  if (s.posQty > 0n && wantExit) {
    s.cooldownUntil = step + COOLDOWN;
    s.pendingSellQty = s.posQty;
    return { action: "sell", pct: 100 };
  }

  // --- entries ---
  if (
    s.posQty === 0n &&
    s.pendingBuySpend === 0n &&
    wantLong &&
    step <= LAST_ENTRY_STEP &&
    step > s.cooldownUntil &&
    dd < DD_BLOCK &&
    held < MAX_ASSETS
  ) {
    // Buy TARGET_PCT of E, but never more than the free BTC balance allows.
    const spend = (E * BigInt(TARGET_PCT)) / 100n;
    const reserved = ASSETS.reduce((sum, a) => sum + state.get(a)!.pendingBuySpend, 0n);
    if (spend > 0n && spend <= btcBal - reserved) {
      s.pendingBuySpend = spend;
      return { action: "buy", pct: TARGET_PCT };
    }
  }

  return hold;
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line: string) => {
  let c: Candle;
  try {
    const raw = JSON.parse(line);
    c = {
      asset: raw.asset,
      t: raw.t,
      open: BigInt(raw.open),
      high: BigInt(raw.high),
      low: BigInt(raw.low),
      close: BigInt(raw.close),
    };
  } catch {
    process.stdout.write('{"action":"hold"}\n');
    return;
  }
  if (c.t !== lastT) {
    step += 1;
    lastT = c.t;
  }
  latestClose.set(c.asset, c.close);
  const ans = decide(c);
  process.stdout.write(JSON.stringify(ans) + "\n");
});
