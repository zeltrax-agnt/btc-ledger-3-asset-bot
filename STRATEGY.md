# BTC Ledger — Strategy

## Idea

Patient causal trend rider with strict drawdown control. The final window is
unseen future data, so nothing here is fitted to a fixed schedule: every
decision uses only candles seen so far. The practice window (Dec 1–4) is
flat-to-down for ~200 steps, then rallies ~7–10% in the last ~90 steps; the
design that survives that shape is: enter on mild trend confirmation, then
hold through noise and ride the move. Tight exits and a tight drawdown guard
were measured to churn in chop and miss rallies, so exits here are
deliberately loose.

## Signals (per asset: ETH, SOL, RAY, quoted in BTC)

- **Trend:** fast EMA (6 steps = 1.5 h) vs slow EMA (16 steps = 4 h) on closes.
- **Momentum:** close vs close 12 steps (3 h) ago.
- **Enter** when the fast EMA is above the slow EMA **and** 3 h momentum
  exceeds +0.5%. Both must agree, so flat chop is mostly skipped — but the
  edge is zero, so a genuine trend is caught early.
- **Exit** only on a strong reversal: fast EMA 1% below slow EMA, **or** the
  close 6% below the highest close since entry (per-position trailing stop).
  There is deliberately **no** momentum exit — a 3 h momentum dip fires
  constantly inside a rally and whipsaws the position out.
- After an exit, the asset is on cooldown for 2 steps.

## Sizing and risk

- Each entry buys 50% of total holdings E (BTC balance + all positions at
  latest closes), so two assets can be held at full size. Minimum trade is
  20% of E and every trade pays 0.3% per side, so entries are selective:
  a trade must earn its ~0.6% round-trip fee, which the dual trend+momentum
  filter enforces. In practice the bot makes very few trades (2 on the
  practice window) and holds.
- **Drawdown guard:** equity (total holdings at latest closes) is tracked
  against its running peak. If drawdown exceeds 5%, all positions are sold
  immediately; new entries are blocked while drawdown exceeds 2%. The guard
  is crash protection only — a 1–2% guard was measured to sell dips and buy
  back higher in chop. Once fully flat, the peak resets, so a stale peak
  never blocks entries forever after one losing trade. The score is final
  BTC × (1 − worst drawdown), so protecting the peak is as valuable as
  gaining BTC.
- No new entries in the final 12 steps, and no orders on the last step
  (they never fill; the end-of-window liquidation sells everything anyway).

## Bookkeeping

The bot mirrors the ledger exactly in memory: BTC balance, positions per
asset, pending fills (a buy/sell decided on one candle fills at the next
candle's open for that asset, with the 0.3% fee), and total holdings E.
Decisions are deterministic — no randomness, no network, no file writes.

## Practice-window results (offline harness, verified by grade-local)

- Full window: score ≈ 1.072, final ≈ 1.099 BTC, worst drawdown ≈ 2.5%,
  2 trades (bought ETH step 18, RAY step 41, held to the end).
- First half: ≈ 0.986 (flat chop — the strategy roughly holds value).
- Second half: ≈ 1.054 (the rally — the strategy rides it).
- Top-10% cutoff on the practice leaderboard is ≈ 1.0635, so this clears
  the bar, but only just — the final window is different data and the
  margin is thin. The design is deliberately simple and regime-robust
  rather than tuned to squeeze the practice number.
