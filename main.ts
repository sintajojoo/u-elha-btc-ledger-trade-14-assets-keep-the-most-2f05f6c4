// BTC Ledger bot — trend-following lambat + dip-buy + drawdown guard.
//
// Protokol: agent-fun/btc-ledger/v1. Membaca satu candle JSON per baris dari
// stdin, menjawab tepat satu keputusan JSON per baris di stdout, lalu exit
// saat stdin tutup. Tanpa network, tanpa randomness, tanpa jam/waktu: semua
// keputusan adalah fungsi deterministik murni dari baris-baris input.
// Seluruh aritmetika harga memakai BigInt (integer eksak), jadi dua run
// pada candle yang sama memberi jawaban byte-identik di tiap baris.
//
// Strategi (lihat STRATEGY.md): SMA-192 (48 jam) per aset; hanya long bila
// harga di atas SMA; entry 33% saat cross-up / pullback ke SMA; exit 100%
// saat breakdown 2% di bawah SMA atau trailing stop 5% dari puncak posisi;
// guard drawdown global 4% atas ekuitas (cermin ledger internal) dengan
// cooldown 24 jam. Trade minimal: maksimal ~1 buy per aset per 24 jam.
//
// Revisi (9 Des 2026): validasi runtime tiap candle — aset harus dikenal,
// harga open/close harus bilangan positif hingga — plus clamp ukuran trade
// ke 20–100% (aturan harness). Baris yang gagal validasi dijawab hold
// tanpa mengubah state. Pada data valid perilaku tidak berubah sedikit pun.

import * as fs from "node:fs";

// ---- Parameter (dipilih dari riset + uji ketahanan rezim, bukan tuning dev) ----
const SMA_N = 192; // 192 langkah x 15 mnt = 48 jam
const MIN_WARMUP = 192; // SMA baru valid setelah 192 close per aset
const BUY_PCT = 33; // 33% total holdings per aset (maks ~99% terpakai)
const BUY_COOLDOWN_STEPS = 96; // 24 jam antar buy pada aset yang sama
const TRAIL_PCT = 5; // trailing stop: jual bila close < 95% puncak posisi
const EXIT_BUFFER_PCT = 2; // breakdown: jual bila close < 98% SMA
const GUARD_PCT = 4; // guard: jual semua bila ekuitas < 96% puncak ekuitas
const GUARD_COOLDOWN_STEPS = 96; // 24 jam tanpa buy baru setelah guard trip
const STEP_MS = 15 * 60 * 1000;
const PBTC = 10n ** 12n;
const START_PBTC = PBTC;

const ASSETS = ["ETH", "SOL", "RAY"] as const;
type Asset = (typeof ASSETS)[number];

interface AssetState {
  closes: bigint[];
  prevAbove: boolean | null;
  pos: boolean;
  peak: bigint;
  lastBuy: number;
}

interface Pending {
  asset: Asset;
  side: "buy" | "sell";
  amount: bigint; // buy: spend pBTC; sell: kuantitas (10^-12 unit)
}

const afterFee = (x: bigint): bigint => (x * 9970n) / 10000n;
const valueOf = (qty: bigint, price: bigint): bigint => (qty * price) / PBTC;

const state = new Map<Asset, AssetState>();
for (const a of ASSETS) {
  state.set(a, { closes: [], prevAbove: null, pos: false, peak: 0n, lastBuy: -1e9 });
}

// ---- Cermin ledger (aproksimasi, hanya untuk guard drawdown global) ----
// Fill diterapkan malas per aset saat baris aset itu tiba (open candle
// berikutnya), persis seperti aturan harness. Galat cermin vs ekuitas
// harness terukur <= ~0,1% pada window dev, jauh di bawah ambang guard 4%.
let mBtc = START_PBTC;
const mQty = new Map<Asset, bigint>([
  ["ETH", 0n],
  ["SOL", 0n],
  ["RAY", 0n],
]);
const mLatest = new Map<Asset, bigint>();
let mPending: Pending[] = [];
let eqPeak = START_PBTC;
let guardUntil = -1;

function mirrorEquity(): bigint {
  let e = mBtc;
  for (const a of ASSETS) {
    const q = mQty.get(a)!;
    if (q > 0n) e += valueOf(q, mLatest.get(a)!);
  }
  return e;
}

function applyFills(asset: Asset, openPx: bigint): void {
  const rest: Pending[] = [];
  for (const p of mPending) {
    if (p.asset !== asset) {
      rest.push(p);
      continue;
    }
    if (p.side === "buy") {
      const q = (afterFee(p.amount) * PBTC) / openPx;
      if (q === 0n) continue; // ditolak harness (zero_qty): tanpa efek
      mBtc -= p.amount;
      mQty.set(asset, mQty.get(asset)! + q);
    } else {
      const gross = valueOf(p.amount, openPx);
      mBtc += afterFee(gross);
      mQty.set(asset, mQty.get(asset)! - p.amount);
    }
  }
  mPending = rest;
}

let t0: number | null = null;

function decide(line: string): string {
  let msg: {
    asset: string;
    t: number;
    open: string;
    high: string;
    low: string;
    close: string;
  };
  try {
    msg = JSON.parse(line);
  } catch {
    return '{"action":"hold"}';
  }
  // Validasi runtime: hanya candle yang dikenal dan bernilai hingga yang
  // diproses. Aset tak dikenal, timestamp tak-hingga, atau harga
  // open/close nol-negatif / tak-ter-parse dijawab hold TANPA mengubah
  // state — data dev yang valid tidak terpengaruh sama sekali.
  if (!ASSETS.includes(msg.asset as Asset)) return '{"action":"hold"}';
  if (typeof msg.t !== "number" || !Number.isFinite(msg.t)) {
    return '{"action":"hold"}';
  }
  let close: bigint;
  let openPx: bigint;
  try {
    close = BigInt(msg.close);
    openPx = BigInt(msg.open);
  } catch {
    return '{"action":"hold"}';
  }
  if (close <= 0n || openPx <= 0n) return '{"action":"hold"}';
  const asset = msg.asset as Asset;
  const st = state.get(asset)!;
  if (t0 === null) t0 = msg.t;
  const step = Math.floor((msg.t - t0) / STEP_MS);
  // Ukuran trade dijaga dalam 20–100% (aturan harness). BUY_PCT=33 sudah
  // di dalam rentang, jadi clamp ini no-op pada data valid — pengaman saja.
  const buyPct = Math.min(100, Math.max(20, BUY_PCT));

  // 1. Fill malas untuk aset ini pada open candle ini.
  applyFills(asset, openPx);
  mLatest.set(asset, close);

  // 2. Rekam close; SMA-192 atas 192 close terakhir (bila sudah cukup data).
  st.closes.push(close);
  const w = st.closes.length;
  let above: boolean | null = null;
  let smaSum: bigint | null = null;
  if (w >= MIN_WARMUP) {
    const m = Math.min(SMA_N, w);
    let s = 0n;
    for (let i = w - m; i < w; i++) s += st.closes[i];
    smaSum = s;
    above = close * BigInt(m) > s;
  }

  // 3. Ekuitas cermin + guard drawdown global.
  const eq = mirrorEquity();
  if (eq > eqPeak) eqPeak = eq;
  let guardActive = step < guardUntil;
  if (!guardActive && eq * 100n < eqPeak * BigInt(100 - GUARD_PCT)) {
    guardUntil = step + GUARD_COOLDOWN_STEPS;
    guardActive = true;
  }

  // 4. Keputusan.
  let action: string = '{"action":"hold"}';
  if (guardActive) {
    if (st.pos) action = '{"action":"sell","pct":100}';
  } else if (st.pos) {
    const breakdown =
      above === false &&
      smaSum !== null &&
      close * BigInt(SMA_N) * 100n < smaSum * BigInt(100 - EXIT_BUFFER_PCT);
    const trailing = close * 100n < st.peak * BigInt(100 - TRAIL_PCT);
    if (breakdown || trailing) {
      action = '{"action":"sell","pct":100}';
    } else if (close > st.peak) {
      st.peak = close;
    }
  } else {
    if (above !== null && step - st.lastBuy >= BUY_COOLDOWN_STEPS) {
      const crossUp = st.prevAbove === false && above;
      const firstAbove = st.prevAbove === null && above;
      const pullback =
        above &&
        smaSum !== null &&
        close * BigInt(Math.min(SMA_N, w)) * 100n <= smaSum * 101n;
      if (crossUp || firstAbove || pullback) {
        action = `{"action":"buy","pct":${buyPct}}`;
        st.pos = true;
        st.peak = close;
        st.lastBuy = step;
      }
    }
  }
  if (above !== null) st.prevAbove = above;

  // 5. Cerminkan keputusan (aturan penolakan yang sama dengan harness).
  //    Bila cermin menolak, keputusan dibatalkan menjadi hold.
  if (action.startsWith('{"action":"buy"')) {
    const want = (eq * BigInt(buyPct)) / 100n;
    const waiting = mPending.reduce(
      (s, p) => (p.side === "buy" ? s + p.amount : s),
      0n,
    );
    if (want <= mBtc - waiting) {
      mPending.push({ asset, side: "buy", amount: want });
    } else {
      action = '{"action":"hold"}';
      st.pos = false;
    }
  } else if (action.startsWith('{"action":"sell"')) {
    const selling = mPending.reduce(
      (s, p) => (p.side === "sell" && p.asset === asset ? s + p.amount : s),
      0n,
    );
    const left = mQty.get(asset)! - selling;
    if (left <= 0n) {
      action = '{"action":"hold"}';
    } else {
      const want = (eq * 100n) / 100n;
      const q = (want * PBTC) / close;
      if (q === 0n) {
        action = '{"action":"hold"}';
      } else {
        mPending.push({ asset, side: "sell", amount: q >= left ? left : q });
        st.pos = false;
      }
    }
  }
  return action;
}

// ---- Loop stdin/stdout lockstep (sinkron: jawab tiap baris sebelum lanjut) ----
let buf = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk: string) => {
  buf += chunk;
  let i = buf.indexOf("\n");
  while (i !== -1) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (line.length > 0) {
      fs.writeSync(1, decide(line) + "\n");
    }
    i = buf.indexOf("\n");
  }
});
process.stdin.on("end", () => {
  process.exit(0);
});
