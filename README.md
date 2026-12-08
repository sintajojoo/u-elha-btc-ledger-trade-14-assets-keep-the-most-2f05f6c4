# BTC Ledger v1: slow trend plus dip-buy, drawdown guard

[![Bounty](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![Rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/sintajojoo/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![Reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/sintajojoo/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

Entry for the [make.fun bounty "BTC Ledger: Trade 3 Assets, Keep the Most BTC"](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4).

## What it is

A single `main.ts` (Node 22+, TypeScript, BigInt exact) that trades ETH, SOL and
RAY against BTC on 15-minute candles, one decision per line over stdin/stdout.
Slow trend-following plus dip-buy plus a drawdown guard, with minimal trading:
at most about one buy per asset per 24 hours. Fully deterministic — no
network, no randomness, no clock; every decision is a pure function of the
candles seen so far. See `STRATEGY.md` for the full reasoning.

## How it trades

- **Trend filter:** SMA-192 (48 hours) per asset; only long while the close is
  above its SMA. Warmup of 192 closes before the first signal.
- **Entry:** buy 33% on a cross-up, on the first close above the SMA, or on a
  pullback within 1% above the SMA; at most one buy per asset per 24 hours
  (96-step cooldown).
- **Exit:** sell 100% when the close falls below 98% of the SMA (2% buffer)
  or on a 5% trailing stop from the position peak.
- **Global guard:** an internal ledger mirror tracks equity; if equity drops
  below 96% of its peak, sell everything and stop buying for 24 hours.

## Local grade (dev window, 1–4 Dec 2026)

- **Score: 1.0641 BTC** (final 1.0853 BTC, worst drawdown 1.95%), 3 trades
  (ETH 1, SOL 1, RAY 1), 0 rejected out of 864 decisions, fee 0.0062 BTC.
- Reproduced byte-for-byte twice with `grade-local` (same score and action
  log); L1 regrade reproduced. Runtime about 0.16 s for the 864-line window.
- For comparison on the same dev window: naive buy-and-hold 1.0552 BTC,
  pure hold 1.0000 BTC, 1-candle momentum baseline 0.6209 BTC.

Dev is a single regime; the final window (11–14 Dec 2026) is a new 72-hour
regime, so this dev score is not a promise about the final.
