# IMBS POS — Sistem POS Multi-Cabang

Sistem point of sale, back office, dan operasional pendukung dalam satu database pusat. Dibangun dengan Next.js 15 (App Router), Prisma, dan PostgreSQL.

Palet warna mengikuti file `color pallete imbs.pdf`: indigo `#342C76` / `#342C75`, lavender `#C4C0DB`, olive `#7F764D`, kuning `#E5D915`.

## Modul

- **Kasir (POS)** — dine-in & takeaway, meja (pilih, pindah, gabung, pisah tagihan), paket dengan pilihan isi, promo & voucher, diskon manual, split bayar (tunai, QRIS, dompet digital, EDC, VA), shift buka/tutup dengan rekonsiliasi kas, riwayat & cetak ulang rekap, simpan tagihan terbuka, mode offline dengan antrean sinkron otomatis, layar pelanggan.
- **Pembayaran QRIS, Virtual Account, GoPay & ShopeePay** — mode simulasi untuk demo (default) atau Midtrans Core API sungguhan (sandbox/produksi) dengan webhook bertanda tangan, polling status, dan pembatalan otomatis saat kasir melunasi dengan cara lain. Lihat bagian *Payment gateway* di bawah.
- **Refund & void terkontrol** — refund penuh pesanan lunas dengan PIN manajer (Super Admin/Admin POS), jurnal balik otomatis, stok bahan kembali, poin pelanggan ditarik, dan jejak audit.
- **Bayar sendiri di QR meja & kiosk** — tamu dapat membayar tagihannya sendiri lewat QRIS/VA/dompet digital memakai token publik, tanpa menunggu kasir. Mode simulasi langsung melunasi tagihan.
- **Kanal delivery (GoFood/GrabFood/ShopeeFood)** — webhook bertanda tangan HMAC membuat pesanan kanal `DELIVERY` yang sudah lunas (masuk Bank), idempoten per nomor pesanan platform.
- **PWA & printer termal** — manifest + service worker untuk app shell offline, tombol pasang printer ESC/POS (WebUSB) dengan pilihan kertas 58 mm (32 kolom) atau 80 mm (48 kolom), cetak cek dapur (makanan), cek bar (minuman), checker, bill pelanggan, dan struk kasir. Stasiun cetak tiap menu diatur di Pengaturan.
- **Tutup buku, laporan & audit** — neraca dan arus kas sederhana, tutup periode (YYYY-MM WIB) yang mengunci jurnal, margin menu dinamis dari resep + faktor susut, serta halaman Jejak Audit untuk Super Admin.
- **Waktu operasional WIB** — batas hari/bulan laporan, rekap PPN harian, dan nomor dokumen memakai zona waktu Asia/Jakarta.
- **Kanal pesanan** — QR meja (`/order/[branchId]/[tableId]`), Kiosk (`/kiosk`) dengan saran upsell, kanal GoFood/GrabFood/ShopeeFood tercatat di POS dan laporan.
- **Kitchen Display** — antrean Antre → Dimasak → Siap → Selesai, dwibahasa, auto-refresh.
- **Persediaan** — stok per cabang, simple transfer antar cabang dengan penerimaan, stock opname/wastage, buku mutasi.
- **Pengadaan** — Purchase Order dengan pemotongan anggaran otomatis, penerimaan barang (stok + utang usaha), pembayaran PO.
- **Produksi & Resep** — BOM menu dan bahan setengah jadi (multi-level), Production Order, HPP otomatis.
- **Sales Material (B2B)** — penjualan bahan ke mitra dengan pendapatan dan HPP B2B.
- **Keuangan & Anggaran** — kas masuk/keluar, budget plan dengan sisa real-time, ringkasan laba rugi bulan berjalan.
- **Akuntansi & Pajak** — COA, jurnal otomatis, jurnal manual dengan validasi debit = kredit, neraca saldo, rekap PPN harian, ekspor CSV.
- **Aset Tetap** — aktivasi, pemeliharaan, penyusutan garis lurus per periode, penjualan, penghapusan.
- **Reservasi, Loyalitas, OLIN** — pemesanan meja, poin/tier/voucher, prediksi penjualan dan rekomendasi.
- **Pengaturan** — menu & harga, promo per kanal/outlet, pengguna & peran, cabang.

## Menjalankan (PostgreSQL)

Butuh Node.js 20+ dan PostgreSQL 16+ (lokal, Docker, atau hosting terkelola).

### 1. Siapkan database lokal

Dengan Docker:

```bash
docker run --name imbs-postgres -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=imbs_pos -p 5432:5432 -d postgres:16
```

Atau dengan PostgreSQL yang sudah terpasang: `createdb imbs_pos`.

### 2. Konfigurasi env

```bash
cp .env.example .env
```

Isi `DATABASE_URL`, contoh: `postgresql://postgres:postgres@localhost:5432/imbs_pos?schema=public`. Isi juga `AUTH_SECRET` (acak, minimal 16 karakter).

### 3. Migrasi, seed, jalankan

```bash
npm install
npm run db:deploy   # prisma migrate deploy — membuat tabel dari prisma/migrations
npm run db:seed     # data contoh (opsional)
npm run dev         # http://localhost:3000
```

Mode produksi lokal: `npm run build && npm start`.

Data contoh sudah berisi 3 cabang (IMBS Kemang, IMBS Senopati, Central Kitchen), 15 menu, 24 bahan, 14 hari riwayat transaksi, 6 aset, dan COA lengkap. Untuk mengulang dari awal: `npm run db:reset` (menghapus skema, menjalankan ulang semua migrasi, lalu seed).

### Hosting

1. Buat database PostgreSQL di penyedia pilihan (Neon, Supabase, Railway, Render, atau VPS).
2. Salin connection string ke `DATABASE_URL`. Bila penyedia mewajibkan TLS, pakai `?sslmode=require` (atau `?sslmode=verify-full`), contoh: `postgresql://user:sandi@host/db?sslmode=require`.
3. Dari mesin lokal atau CI dengan `DATABASE_URL` mengarah ke database hosting, jalankan migrasi:
   ```bash
   npm run db:deploy
   ```
   Jalankan langkah ini sekali saat pertama kali dan setiap kali ada migrasi baru sebelum server rilis baru aktif. `npm run db:seed` hanya untuk lingkungan demo, bukan data nyata.
4. Isi env lain di panel hosting: `AUTH_SECRET`, `PAYMENT_GATEWAY`, `MIDTRANS_*` (lihat bagian Payment gateway).
5. Build dan start: `npm run build && npm start` (atau biarkan platform menjalankannya).

Skema dan migrasi ada di `prisma/schema.prisma` dan `prisma/migrations/`. Jangan mengubah migrasi yang sudah diterapkan; buat migrasi baru dengan `npx prisma migrate dev --name <nama>` saat mengubah skema.

## Akun demo

Sandi semua akun: `demo1234`.

| Email | Peran | Cabang |
|---|---|---|
| admin@imbs.id | Super Admin | Semua cabang (PIN 1111) |
| adminpos@imbs.id | Admin POS | IMBS Kemang |
| kasir.kemang@imbs.id | Kasir | IMBS Kemang |
| kasir.senopati@imbs.id | Kasir | IMBS Senopati |
| dapur@imbs.id | Dapur | IMBS Kemang |
| gudang@imbs.id | Gudang | Central Kitchen |
| keuangan@imbs.id | Keuangan | Semua cabang |

Halaman publik: `/kiosk`, `/pos/display`, dan `/order/[branchId]/[tableId]` (buka kiosk lalu pilih menu untuk melihat tautannya, atau klik "Buka kasir").

## Payment gateway (QRIS & Virtual Account)

Mode dipilih lewat env (lihat `.env.example`):

| Env | Nilai | Arti |
|---|---|---|
| `PAYMENT_GATEWAY` | `simulate` (default) / `midtrans` | Mode demo atau gateway sungguhan |
| `MIDTRANS_SERVER_KEY` | Server Key sandbox/produksi | Wajib untuk mode `midtrans`; hanya di server |
| `MIDTRANS_SIGNATURE_SECRET_KEY` | Signature Secret Key | Verifikasi webhook; bila kosong dipakai Server Key |
| `MIDTRANS_IS_PRODUCTION` | `false` (default) / `true` | Memilih host sandbox atau produksi |
| `MIDTRANS_VA_BANKS` | `bca,bni,bri,permata` (default) | Bank VA yang ditawarkan |

Alur saat mode `midtrans`:

1. Kasir memilih QRIS atau VA di modal pembayaran. Pesanan disimpan dulu sebagai tagihan terbuka (UNPAID), lalu `POST /api/payments/gateway/charge` membuat transaksi di Midtrans (`/v2/charge`). Baris `Payment` berstatus `PENDING` disimpan sebelum Midtrans dipanggil.
2. Layar kasir menampilkan gambar QR atau nomor VA + bank + hitung mundur. Status dicek tiap 3 detik lewat `GET /api/payments/gateway/status?id=...` (server memanggil `GET /v2/{order_id}/status`).
3. Midtrans mengirim notifikasi ke `POST /api/webhooks/midtrans`. Handler memverifikasi `SHA512(order_id + status_code + gross_amount + SignatureSecretKey)`, mencocokkan nominal, lalu menerapkan status secara idempoten dan monoton (PAID tidak bisa turun). Pelunasan membentuk jurnal penjualan + HPP dan poin pelanggan, sama seperti pelunasan kasir.
   Callback GoPay/ShopeePay memakai `MIDTRANS_CALLBACK_URL` bila diisi; bila kosong, dipakai origin aplikasi dari request + `/pos` sehingga redirect kembali ke domain yang benar saat di-host sendiri.
4. Bila kasir melunasi dengan metode lain saat QR/VA masih pending, percobaan itu ditandai `CANCELLED` dan dibatalkan di Midtrans. Pembayaran ganda yang tetap masuk dicatat `OVERPAID` tanpa jurnal kedua.

Langkah sandbox:

1. Buat akun Midtrans sandbox, aktifkan QRIS dan Virtual Account, lalu salin Server Key, Client Key, dan Signature Secret Key ke Secrets proyek (`PAYMENT_GATEWAY=midtrans`, `MIDTRANS_IS_PRODUCTION=false`).
2. Di dashboard Midtrans (Settings → Configuration), isi Payment Notification URL: `https://<domain-anda>/api/webhooks/midtrans`.
3. Uji satu transaksi QRIS/VA di halaman Kasir. Untuk QRIS sandbox, scan QR dengan aplikasi simulator yang tersedia di dashboard Midtrans.

Tanpa kunci Midtrans, mode simulasi tetap berjalan: QRIS/VA langsung dianggap lunas seperti sebelumnya.

## Uji


```bash
npm run smoke            # 129 pemeriksaan alur inti, refund, self-pay, kanal, tutup buku, PWA, Decimal, byte ESC/POS 32/48 kolom & tiket per stasiun, keamanan terhadap server berjalan (port 3000)
npm run check:payments   # 46 pemeriksaan gateway (QRIS, VA, GoPay/ShopeePay, callback origin, webhook, polling, idempotensi) memakai server Midtrans tiruan lokal di port 4010 + server Next kedua di port 3100
```

`check:payments` tidak memanggil Midtrans sungguhan. Uji ini butuh build terbaru dan database seed; jalankan `npm run db:reset` setelahnya bila ingin data bersih.

CI GitHub Actions (`.github/workflows/ci.yml`) menjalankan PostgreSQL 16, migrasi, seed, typecheck, build, `smoke`, dan `check:payments` otomatis pada setiap push ke `main`.

## Env operasional tambahan

| Env | Fungsi |
|---|---|
| `CHANNEL_WEBHOOK_SECRET` | Rahasia HMAC bersama untuk webhook kanal delivery; opsional ditimpa per kanal dengan `GOFOOD_WEBHOOK_SECRET`, `GRABFOOD_WEBHOOK_SECRET`, `SHOPEEFOOD_WEBHOOK_SECRET`. Wajib di produksi. |
| `MIDTRANS_CALLBACK_URL` | URL kembali ke aplikasi setelah bayar GoPay/ShopeePay; dikirim sebagai `shopeepay.callback_url` (wajib di Midtrans) dan `gopay.callback_url`. Bila kosong, dipakai origin aplikasi dari request + `/pos` (menghormati `x-forwarded-host`/`x-forwarded-proto`). Env ini menimpa nilai tersebut. |

Endpoint webhook kanal: `POST /api/webhooks/channels/{GOFOOD|GRABFOOD|SHOPEEFOOD}` dengan header `x-channel-signature` (HMAC-SHA256 hex dari raw body). Payload: `{ externalOrderId, branchCode, customerName, notes, items: [{ sku, qty, notes }] }`. Tanpa env rahasia di produksi, webhook ditolak 404.

Catatan: kolom uang di database sudah `Decimal(18,2)` (migrasi `prisma/migrations/20261225060000_money_decimal`). Pembulatan, konversi nilai uang, dan perhitungan PPN/service charge terpusat di `src/lib/money.ts` (`roundRp`, `toNum`, `calcOrderAmounts`). Nilai `Decimal` dari Prisma diubah menjadi number di batas aplikasi lewat `src/lib/prisma.ts`.

| Skrip | Fungsi |
|---|---|
| `npm run db:deploy` | Terapkan migrasi yang belum jalan (`prisma migrate deploy`); dipakai di lokal dan hosting |
| `npm run db:seed` | Isi data contoh |
| `npm run db:reset` | Reset skema, jalankan semua migrasi, lalu seed ulang |
| `npm run db:push` | Dorong skema langsung tanpa migrasi (hanya untuk prototipe) |

## Dokumen

- [docs/ARSITEKTUR.md](docs/ARSITEKTUR.md) — arsitektur, skema database, peta integrasi modul, RBAC, dan daftar kesiapan produksi.
