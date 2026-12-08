# STRATEGI — BTC Ledger Bot v1

## Ringkasan

Bot trend-following **lambat** + dip-buy + drawdown guard, trade **minimal**:
beli 33% per aset saat tren naik terkonfirmasi, pegang sampai tren rusak
atau trailing stop kena, lalu keluar 100% ke BTC. Tiga trade di window dev,
tanpa satu pun exit — posisi dipegang sampai akhir.

## Aturan keputusan (per aset: ETH, SOL, RAY — independen)

### Filter tren: SMA-192 (48 jam)

- SMA dihitung dari 192 close terakhir (15 menit × 192 = 48 jam), memakai
  harga close dalam pBTC. SMA baru valid setelah 192 close per aset
  terkumpul — sebelum itu bot hanya hold.
- Hanya long bila `close > SMA` (harga di atas rata-rata 48 jam terakhir).
- Semua perbandingan memakai aritmetika integer eksak (BigInt), tanpa
  float, tanpa pembulatan.

### Entry: beli 33% (satu kali per aset per 24 jam)

Bot membeli `{"action":"buy","pct":33}` bila **semua** syarat terpenuhi:

1. SMA sudah valid (≥192 close) dan `close > SMA`;
2. salah satu pemicu entry:
   - **cross-up** — close sebelumnya di bawah/di SMA, close sekarang di atas;
   - **pertama di atas SMA** — baris pertama setelah warmup selesai dan
     harga sudah di atas SMA;
   - **pullback (dip-buy)** — harga masih di atas SMA tapi sudah turun
     sampai ≤1% di atas SMA (kembali mendekati rata-rata);
3. ≥96 langkah (24 jam) sejak buy terakhir pada aset yang sama.

Sizing 33% per aset berarti maksimal ~99% modal terpakai bila ketiga aset
long bersamaan; 1% tetap di BTC sebagai bantalan fee.

### Exit: jual 100%

Bot menjual seluruh posisi `{"action":"sell","pct":100}` bila salah satu
terjadi:

- **Breakdown terkonfirmasi** — close jatuh >2% di bawah SMA
  (`close < 98% × SMA`). Buffer 2% mencegah exit palsu oleh noise
  15-menitan (stdev ~0,3–0,5% per langkah); tanpa buffer, exit pada
  persilangan SMA mentah terbukti whipsaw berulang di window dev.
- **Trailing stop 5%** — close jatuh >5% dari puncak close sejak entry.
- **Guard drawdown global** — lihat di bawah (menjual semua posisi).

Selain itu: hold. Tidak ada exit berbasis waktu; posisi yang trennya utuh
dipegang sampai akhir window.

### Guard drawdown global: 4% ekuitas

- Bot memelihara **cermin ledger internal**: saldo BTC + posisi, dengan
  fill diterapkan pada open candle berikutnya dan fee 0,3%, persis seperti
  aturan harness. Galat cermin vs ekuitas harness terukur ≤~0,1% di window
  dev — jauh di bawah ambang guard.
- Bila ekuitas cermin turun >4% dari puncak ekuitas, bot menjual **semua**
  posisi (100% per aset, pada baris masing-masing aset) dan **tidak membeli
  lagi selama 96 langkah (24 jam)**. Guard tidak pernah trip di window dev;
  ia adalah asuransi untuk window final bila rezim berbalik (BTC rally,
  alt jatuh vs BTC).

## Yang sengaja TIDAK dilakukan

- **Momentum 1-candle** — baseline house terukur 0,6209 BTC: 440 trade ×
  fee 0,3% menghabiskan 0,23 BTC. Churn = kematian di format ini.
- **Sizing 100% / trade tiap langkah** — fee dan slippage fill (open
  berikutnya) menghukum setiap trade; skor = final × (1 − drawdown),
  sehingga drawdown 5% sama mahalnya dengan kehilangan 5% final BTC.
- **Exit pada persilangan SMA mentah** — diuji: 12–14 trade, skor dev
  0,96–1,01 (whipsaw di fase datar). Buffer 2% + trailing stop 5%
  menggantikannya.
- **Overfit ke window latihan** — parameter dipilih dari riset (§8) dan
  arketipe papan atas (SMA-192, sizing 33%, one-trade), lalu diuji
  ketahanannya pada 5 rezim sintetis (balik waktu, return dibalik,
  digeser, diacak). Konfigurasi ini bukan maksimum dev (maksimum dev
  yang ditemukan adalah 1,0737 dengan entry di langkah 192 — murni
  keberuntungan waktu, tidak dipilih).

## Determinisme

- Tanpa `Date.now`, `Math.random`, network, file eksternal, atau variabel
  lingkungan. Keputusan adalah fungsi murni dari baris input.
- Semua hitung harga integer eksak (BigInt). Dua run pada candle yang
  sama memberi jawaban byte-identik — terverifikasi grade-local 2×
  (`L1 regrade reproduced byte for byte`, action log sha256 identik).

## Hasil ukur (window dev 1–4 Des 2026, grade-local resmi)

| Ukuran | Nilai |
|---|---|
| Skor dev | **1.064.102.239.676 pBTC (1,0641 BTC)** |
| Final BTC | 1,0853 BTC |
| Worst drawdown | 1,95% |
| Trade | 3 (buy ETH langkah 195, RAY 201, SOL 230; 0 sell, 0 rejected) |
| Fee | 0,0062 BTC |
| Runtime bot | ~0,16 detik (wall 300 detik) |

Perbandingan dev: B&H naif 1,0552; papan atas #1 1,0702, #2 1,0666,
#3 1,0641 — skor bot ini **tepat menyamai #3** (James-bond, "Slow SMA-192
Trend Bot").

## Risiko (jujur)

- **Dev bukan jaminan final.** Window final 11–14 Des adalah 72 jam data
  yang belum ada; skor dev hanya mengukur satu rezim (BTC crash, alt
  naik vs BTC, gerakan terkonsentrasi di 18 jam terakhir). Bila final
  berbalik (BTC rally), bot ini masuk lambat (warmup 192 langkah = 48 jam)
  dan hanya mengandalkan trailing stop 5% + guard 4% untuk membatasi
  rugi — pada rezim sintetis jatuh-terus, skor simulasi 0,92–0,95.
- **Entry lambat.** Warmup SMA-192 berarti bot buta selama 48 jam pertama.
  Bila gerakan besar final terjadi di 48 jam pertama, bot melewatkannya
  dan berakhir dekat 1,00. Ini harga yang dibayar untuk menghindari
  whipsaw dan drawdown fase datar.
- **Satu rezim, tiga trade.** Seluruh skor dev bertumpu pada tiga entry
  yang semuanya masuk di langkah 195–230, tepat sebelum lonjakan akhir.
  Bila lonjakan final terjadi lebih awal, hasilnya berbeda jauh.
- **Guard berbasis cermin aproksimasi.** Galat cermin ≤0,1% terukur di
  dev, tapi pada window final dengan gap candle, galat bisa membesar;
  ambang 4% memberi margin yang cukup.
