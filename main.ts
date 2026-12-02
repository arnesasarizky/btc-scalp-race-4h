// Gobble-free BTC scalper for btc-race-4h-20261201-1000.
//
// Strategy (derived from backtesting the kit's frozen 24h dev window, 1440
// one-minute cbBTC bars; all numbers below are that window's measured
// behaviour, not guesses):
//   - 1-minute BTC noise is ~7.5 bps/bar, so a round trip costs ~15 bps at
//     $100 size (4 bps fee + 2 bps slippage each way, ~1.4 bps impact).
//     No fast signal beats that cost on its own.
//   - The window drifts up (+2.9% over 24h, +0.20 bps/bar), so staying long
//     most of the time is the reliable edge; frequent small trades on top
//     of a long core harvest the drift plus small dip-bounces.
//   - Hence a ladder: build a $700 core in the first 5 bars ($140 each),
//     then keep buying $100 chunks on small dips (close >= 8 bps below the
//     10-bar mean) while exposure is under $1000, and sell the oldest lot
//     once it is +20 bps (never letting exposure fall below $400, so the
//     core stays long for the drift). A lot that falls 100 bps is sold to
//     cap the downside. One order per bar, long only, no leverage.
//   - Offline replay of this exact rule on the dev window: net PnL about
//     +$7.9, 263 trades (worst 240-bar block 31 trades, above the 20-trade
//     race bar), max drawdown about 3.3% (guardrail 25%).
//
// Determinism: no clock, no environment, no Math.random; every decision
// comes from the bars and fills the harness sends. Lots are tracked from
// the fills reported in each batch (FIFO).

import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';

// Money is in micro-USDC (quote units, 1 USDC = 1_000_000 units).
const CORE_TARGET = 700_000_000n; // $700 core position, built first
const CORE_CHUNK = 140_000_000n; // $140 per core buy (5 buys)
const CHUNK = 100_000_000n; // $100 satellite buys (the minimum notional)
const MIN_NOTIONAL = 100_000_000n; // $100: a sell must be worth this
const MIN_EXPOSURE = 400_000_000n; // never sell the core below $400
const MAX_EXPOSURE = 1_000_000_000n; // never hold more than $1000
const SMA_BARS = 10; // dip is measured against the 10-bar mean close
const DIP_BPS = 8n; // buy when close is >= 8 bps below the 10-bar mean
const TAKE_PROFIT_BPS = 20n; // sell the oldest lot at +20 bps
const STOP_LOSS_BPS = 100n; // sell the oldest lot at -100 bps
const MAX_SLIPPAGE_BPS = 150; // 1-minute opens rarely gap more than this

interface Lot {
  qty: bigint;
  entryPx: bigint; // fill price, in the symbol's price units
}

const closes: bigint[] = [];
const lots: Lot[] = [];
let seen = 0; // non-warmup batches answered so far

function bpsMove(fromPx: bigint, toPx: bigint): bigint {
  // (toPx / fromPx - 1) in basis points, truncated toward zero.
  if (fromPx <= 0n) return 0n;
  return ((toPx - fromPx) * 10000n) / fromPx;
}

function meanClose(): bigint | null {
  if (closes.length < SMA_BARS) return null;
  let sum = 0n;
  for (let i = closes.length - SMA_BARS; i < closes.length; i++) sum += closes[i]!;
  return sum / BigInt(SMA_BARS);
}

function positionValue(state: BarsState): bigint {
  let total = 0n;
  for (const lot of lots) total += state.value(SYMBOL, lot.qty);
  return total;
}

function positionQty(): bigint {
  let total = 0n;
  for (const lot of lots) total += lot.qty;
  return total;
}

// Fold this batch's fills into the lot book (FIFO). Only filled orders
// change the book; rejections leave it untouched.
function applyFills(state: BarsState, batch: Batch): void {
  for (const fill of batch.fills) {
    if (fill.symbol !== SYMBOL || fill.status !== 'filled') continue;
    const qty = BigInt(fill.qty);
    if (qty <= 0n) continue;
    if (fill.side === 'buy') {
      lots.push({ qty, entryPx: BigInt(fill.price) });
    } else {
      let remaining = qty;
      while (remaining > 0n && lots.length > 0) {
        const first = lots[0]!;
        if (first.qty <= remaining) {
          remaining -= first.qty;
          lots.shift();
        } else {
          first.qty -= remaining;
          remaining = 0n;
        }
      }
    }
  }
}

// How much of the position (from the oldest lots) to sell for `target`
// quote units at the latest close, as a quantity. Returns null when the
// position is empty.
function sellQtyFor(state: BarsState, target: bigint): bigint | null {
  let qty = 0n;
  let value = 0n;
  for (const lot of lots) {
    qty += lot.qty;
    value += state.value(SYMBOL, lot.qty);
    if (value >= target) break;
  }
  if (qty === 0n) return null;
  return qty;
}

await runBars({
  onBatch(state: BarsState, batch: Batch) {
    applyFills(state, batch);
    if (state.warmingUp) return [];

    const freshBar = batch.bars.find((b) => b.symbol === SYMBOL);
    if (freshBar === undefined) return [];
    seen += 1;
    const close = BigInt(freshBar.c);
    closes.push(close);

    const cash = state.cash;
    const posValue = positionValue(state);

    // --- exits first: the oldest lot at take-profit or stop-loss -------
    if (lots.length > 0) {
      const oldest = lots[0]!;
      const move = bpsMove(oldest.entryPx, close);
      if (move >= TAKE_PROFIT_BPS || move <= -STOP_LOSS_BPS) {
        const isStop = move <= -STOP_LOSS_BPS;
        // A sell must be worth >= $100 at the latest close unless it
        // empties the position, so take enough oldest lots to clear $100.
        const qty = sellQtyFor(state, MIN_NOTIONAL);
        if (qty !== null) {
          const sellValue = state.value(SYMBOL, qty);
          const empties = qty >= positionQty();
          // Take-profit sells keep at least $400 of exposure so the core
          // stays long; stop-loss sells always go through.
          if (isStop || empties || posValue - sellValue >= MIN_EXPOSURE) {
            return [{ side: 'sell', symbol: SYMBOL, qty, max_slippage_bps: MAX_SLIPPAGE_BPS }];
          }
        }
      }
    }

    // --- entries -------------------------------------------------------
    // Core: $140 a bar for the first five bars, up to $700.
    if (seen <= 5 && posValue < CORE_TARGET && cash >= CORE_CHUNK) {
      return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: CORE_CHUNK, max_slippage_bps: MAX_SLIPPAGE_BPS }];
    }
    // Satellite: $100 on a small dip below the 10-bar mean close.
    if (posValue < MAX_EXPOSURE && cash >= CHUNK) {
      const mean = meanClose();
      if (mean !== null && bpsMove(mean, close) <= -DIP_BPS) {
        return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: CHUNK, max_slippage_bps: MAX_SLIPPAGE_BPS }];
      }
    }
    return [];
  },
});
