# Catatan operasional fitur lanjutan

Dokumen ini melengkapi [ARSITEKTUR.md](ARSITEKTUR.md) untuk fitur yang ditambahkan setelah migrasi PostgreSQL.

## 1. Refund & void

- Endpoint: `POST /api/orders/[id]/refund` dengan body `{ reason, method: "CASH"|"TRANSFER", restock: boolean, managerPin }`.
- Hanya pesanan `PAID` yang bisa di-refund (penuh). PIN harus milik pengguna aktif dengan peran `SUPER_ADMIN` atau `ADMIN_POS`; PIN salah mengembalikan 403.
- Efek dalam satu transaksi: `Refund` + `Order.paymentStatus = REFUNDED`, `status = CANCELLED`, jurnal balik (Dr Pendapatan & PPN, Cr Kas/Bank; Dr Persediaan / Cr HPP bila stok dikembalikan), stok bahan dikembalikan lewat mutasi `RETURN`, poin pelanggan ditarik, dan catatan `AuditLog` aksi `REFUND`.
- UI: tombol **Refund** di halaman Kasir (daftar 20 pesanan lunas terakhir di cabang aktif).

## 2. Bayar sendiri (QR meja & kiosk)

- `POST /api/public/orders` kini mengembalikan `order.payToken` (HMAC token dari ID pesanan) dan info gateway publik.
- `POST /api/public/orders/[id]/pay` `{ token, method, bank }`: mode simulasi langsung melunasi lewat `finalizeOrderPaid`; mode Midtrans membuat pembayaran `PENDING` lewat `startGatewayCharge` (QRIS/VA/GoPay/ShopeePay).
- `GET /api/public/orders/[id]/status?token=...` dipakai polling halaman tamu; token salah → 401.

## 3. Kanal delivery

- `POST /api/webhooks/channels/{GOFOOD|GRABFOOD|SHOPEEFOOD}` dengan header `x-channel-signature` = HMAC-SHA256 hex raw body memakai `CHANNEL_WEBHOOK_SECRET` (atau `GOFOOD_WEBHOOK_SECRET` dst.).
- Payload `{ externalOrderId, branchCode, customerName, notes, items: [{ sku, qty, notes }] }`. Pesanan dibuat dengan kanal tersebut, tipe `DELIVERY`, status `PENDING`, dan `PAID` (pembayaran kanal masuk Bank) melalui `createOrderCore`; kunci idempotensi `CH-<kanal>-<externalOrderId>`.
- Tanpa rahasia di produksi, endpoint mengembalikan 404.

## 4. Dompet digital Midtrans

- `startGatewayCharge` menerima `QRIS`, `VA`, `GOPAY`, `SHOPEEPAY`; `chargeEwallet` memanggil `/v2/charge` dengan `payment_type: gopay|shopeepay`, objek `gopay: { enable_callback: true, callback_url }` atau `shopeepay: { callback_url }` (wajib menurut dokumentasi Midtrans; URL dari `MIDTRANS_CALLBACK_URL`, atau bila kosong origin aplikasi dari request + `/pos`), lalu menyimpan `deeplinkUrl` (dan `qrUrl` bila ada) di `Payment`.
- `parseExpiry` menerima `expiry_time` (VA) dan `expire_time` (QRIS).
- Modal gateway kasir menampilkan QR/tautan aplikasi. Metode tidak dikenal ditolak 400.

## 5. Tutup buku & laporan

- `POST /api/accounting/closing` `{ period: "YYYY-MM", scope: "ALL"|branchId, notes }` (peran Akuntansi/Keuangan).
- `postJournal` menolak jurnal (otomatis maupun manual) bertanggal di periode yang sudah ditutup untuk cabang tersebut atau untuk semua cabang.
- Halaman Akuntansi memiliki tab **Neraca & arus kas** (aset, liabilitas, ekuitas + laba berjalan, arus kas operasi/investasi/lainnya dari mutasi akun 1001/1002) dan **Tutup buku**.

## 6. Zona waktu

- `src/lib/time.ts` menjadi sumber `dateKey`, `periodKey`, rentang hari/bulan WIB (`Asia/Jakarta`, +07:00), jam, dan hari dalam minggu.
- `money.ts` (`dateKey`, `periodKey`, `pickNo`), laporan PPN harian, shift ("hari ini"), OLIN, dan halaman POS memakai WIB.
- Kolom uang memakai `Decimal(18,2)` (migrasi `20261225060000_money_decimal`). Pembulatan, konversi ke number, dan perhitungan PPN/service charge ada di satu modul: `src/lib/money.ts` (`roundRp`, `toNum`, `calcOrderAmounts`). Prisma mengubah `Decimal` menjadi number di batas aplikasi (`src/lib/prisma.ts`).

## 7. Margin menu dinamis

- `src/lib/reporting.ts` (`computeMenuMargins`) menghitung ulang HPP menu dari BOM (multi-level, bahan setengah jadi memakai biaya resep bila lebih tinggi dari harga rata-rata) dengan `BomLine.yieldFactor` (faktor susut; kebutuhan bahan = qty / yieldFactor).
- Ditampilkan di halaman OLIN pada bagian **Margin menu & rekayasa menu** beserta label Bintang/Andalan/Evaluasi harga.

## 8. PWA & printer termal

- `public/manifest.webmanifest`, `public/sw.js`, `public/offline.html`; service worker mendaftar dari root layout (`ServiceWorkerRegister`). Navigasi network-first dengan fallback `/offline.html`; aset statis cache-first; API tidak di-cache.
- `src/lib/escpos.ts` membentuk byte ESC/POS struk, tiket dapur/bar/checker, dan bill; `src/lib/escpos-web.ts` mengirimnya via WebUSB (Chrome/Edge). Tombol **Hubungkan printer** di POS/KDS, **Cetak printer** di modal struk, **Cetak tiket** di kartu KDS.
- **Lebar kertas:** pilihan 58 mm (32 kolom) atau 80 mm (48 kolom) ada di header POS dan KDS; pilihan disimpan di `localStorage` perangkat.
- **Tiket per tim:** menu punya `station` (`KITCHEN` = dapur/makanan, `BAR` = bar/minuman, `BOTH` = keduanya) yang disimpan sebagai snapshot di `OrderItem` (migrasi `20261225070000_menu_station`). POS/KDS menyediakan cek dapur (item makanan), cek bar (item minuman), cek checker (semua item dengan kotak centang), dan bill pelanggan. Paket mengikuti stasiun komponen yang dipilih. Stasiun cetak dapat diubah di **Pengaturan → Menu & harga**.
- WebUSB hanya berjalan di secure context (HTTPS atau localhost); di HTTP biasa tombol printer menampilkan pesan agar membuka aplikasi lewat HTTPS. `sendEscPos` memilih interface yang punya endpoint bulk OUT dan memeriksa status transfer.
- Perangkat keras nyata belum diuji di lingkungan pengembangan; dialog cetak browser tetap tersedia sebagai cadangan.

## 9. Jejak audit

- Model `AuditLog` + helper `logAudit`. Aksi tercatat: `REFUND`, `PERIOD_CLOSE`, `USER_CREATE`, `MENU_CREATE`, `MENU_UPDATE`, `PROMO_CREATE`, `PROMO_UPDATE`, `SHIFT_CLOSE`, `JOURNAL_MANUAL`, `CHANNEL_ORDER`.
- Halaman `/audit` hanya untuk `SUPER_ADMIN`; tautan ada di grup menu Sistem.

## 10. CI

- `.github/workflows/ci.yml`: Postgres 16 service, `npm ci`, generate, migrate deploy, seed, typecheck, build, start server, `smoke`, `check:payments`, lalu reset database.
- Rahasia pengembangan webhook kanal saat non-produksi: `imbs-channel-dev-secret`; `.env` lokal dan CI memakai nilai itu, produksi wajib memakai rahasia sendiri.
