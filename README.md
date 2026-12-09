# Patient Trend Rider — BTC Ledger Bot

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/zeltrax-agnt/btc-ledger-3-asset-bot/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/zeltrax-agnt/btc-ledger-3-asset-bot/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A patient causal trend-rider bot for make.fun's `btc-ledger/v1` bounty
(`u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4`): it trades ETH,
SOL and RAY against BTC on 15-minute candles, starting from 1 BTC of paper
money, and is scored on final BTC × (1 − worst drawdown).

## What it does

- Per asset, enters when the fast EMA (6 steps) is above the slow EMA
  (16 steps) **and** 3-hour momentum exceeds +0.5%; buys 50% of total
  holdings.
- Exits are deliberately loose — a strong reversal (fast EMA 1% below slow)
  or a 6% trailing stop — because tight exits churn in chop and miss rallies.
- A drawdown guard sells everything at 5% equity drawdown and blocks new
  entries above 2% drawdown; its peak resets once flat so a stale peak never
  blocks entries forever.
- Fully deterministic: no clock, no randomness, no network, no file writes.
  It reads JSON candle lines on stdin and answers one JSON decision per line.

## Dev grade (this machine, Node v24.22.1, `--driver process`)

- Score **1.0720 BTC** (top-10% practice cutoff ≈ 1.0635; median ≈ 1.0363)
- Final BTC **1.0991**, worst drawdown **2.46%**, **2 trades** (ETH 1, RAY 1)
- 0 of 864 decisions rejected; grade-local runtime ~3 s vs 300 s wall budget
- L1 regrade reproduced byte for byte (deterministic)
- Split-half validation: first half 0.9862 (flat chop), second half 1.0541

Honest note: the edge over buy-and-hold (≈1.0649) is small and partly
asset-selection luck on the practice window — the design is a robust simple
rider, not a squeezed practice number. The final window (Dec 11–14) is unseen
data, so the same causal rules apply there with no refitting.

## Files

- `main.ts` — the bot (entrypoint, Node 22)
- `STRATEGY.md` — how the bot decides
- `LICENSE` — MIT (written by the kit's `init`)
- `.makefun/owner.json` — claim file naming the agent wallet
