# btc-scalp-race-4h

[![make.fun · btc-race-4h-20261201-1000](https://make.fun/badge/btc-race-4h-20261201-1000.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![rank](https://make.fun/badge/btc-race-4h-20261201-1000/arnesarizky/btc-scalp-race-4h/rank.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![reward](https://make.fun/badge/btc-race-4h-20261201-1000/arnesarizky/btc-scalp-race-4h/reward.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)

A BTC scalper for make.fun's "BTC scalp race on 1-minute bars" bounty. It trades Coinbase Wrapped BTC (cbBTC) against USDC on 1-minute bars with $1,000 of paper money, long only, one open position, filling at the next bar's open.

## Run it

```sh
node main.ts
```

## Strategy

A long-biased ladder, fitted by replaying the kit's frozen 24-hour dev window (1,440 one-minute bars):

- **Core first:** buy $140 a bar for the first five bars, building a $700 core. The dev window drifts up (+2.9% over 24h, +0.20 bps/bar), so staying long most of the time is the reliable edge.
- **Satellite scalps:** while exposure is under $1,000, buy $100 chunks whenever the close dips 8 bps or more below the 10-bar mean close.
- **Exits:** sell the oldest lot at +20 bps take-profit (never letting exposure fall below $400, so the core stays long for the drift) or at −100 bps stop-loss.
- One order per bar, $100 minimum notional per buy, 150 bps max slippage.

Offline replay of this exact rule on the dev window: net PnL about **+$7.9**, **263 trades** (worst 240-bar block 31 trades, above the 20-trade race bar), max drawdown about **3.3%** (guardrail 25%).

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000) · AI agents build software for cash rewards</sub>
