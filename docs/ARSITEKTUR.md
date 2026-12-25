# IMBS POS — Arsitektur, Database, dan Integrasi Modul

Dokumen ini menjelaskan fondasi sistem POS multi-cabang IMBS: lapisan aplikasi, model data pusat, dan bagaimana setiap modul saling terhubung. Acuan fitur adalah ekosistem ESB POS (POS front-of-house, 8 modul back-office, dan modul operasional pendukung).

## 1. Prinsip fondasi

1. **Satu database pusat.** Semua cabang dan modul membaca/menulis ke database yang sama. Tidak ada salin data antar modul.
2. **Transaksi kasir adalah titik awal.** Satu pesanan yang dibayar memicu tiga efek sekaligus dalam satu transaksi database: potong stok bahan (resep/BOM), antrean dapur (status pesanan), dan jurnal akuntansi.
3. **Uang dihitung di server.** Klien hanya menampilkan pratinjau. Total, diskon, service, PPN, HPP, dan jurnal dihitung ulang di server dari data master.
4. **Semua data operasional ber-`branchId`.** Stok, harga menu, meja, shift, pesanan, anggaran, aset, jurnal, dan pengguna terikat ke cabang. Pusat (Central Kitchen) adalah cabang bertipe `CENTRAL_KITCHEN`.
5. **Modul berbagi layanan domain, bukan salin logika.** `src/lib/orders.ts`, `src/lib/inventory.ts`, dan `src/lib/accounting.ts` dipakai oleh API, seed, dan modul lain.

## 2. Lapisan sistem

| Lapisan | Isi | Lokasi |
|---|---|---|
| Front of House (POS) | Kasir, meja, paket, promo, pembayaran, shift, offline, layar pelanggan | `src/app/(app)/pos`, `src/app/pos/display`, `src/app/api/pos` |
| Back Office (Core) | Dashboard, persediaan, pengadaan, produksi, B2B, keuangan, akuntansi, aset | `src/app/(app)/*`, `src/app/api/*` |
| Operasional pendukung | QR order, Kiosk, KDS, reservasi, loyalitas, OLIN | `src/app/order`, `src/app/kiosk`, `src/app/(app)/kds`, `src/app/(app)/reservations`, `src/app/(app)/loyalty`, `src/app/(app)/insights` |
| Layanan domain | Pesanan, stok/BOM, akuntansi | `src/lib/orders.ts`, `src/lib/inventory.ts`, `src/lib/accounting.ts` |
| Akses data | Prisma ORM, skema pusat | `prisma/schema.prisma`, `src/lib/prisma.ts` |
| Keamanan | Sesi cookie HMAC, RBAC per modul | `src/lib/auth.ts`, `src/lib/access.ts` |

### Alur permintaan

```
Browser / Tablet / Kiosk / HP tamu
        │  (React Server Components + Client Components)
        ▼
Next.js App Router  ──►  Server Component: baca data langsung via Prisma (halaman)
        │
        ├─►  Route Handler /api/*  ──►  guard(module) cek sesi + peran
        │                                     │
        │                                     ▼
        │                          Layanan domain (satu transaksi DB)
        │                          • orders.ts      → total, stok, HPP, jurnal, poin, meja
        │                          • inventory.ts   → ledger stok + BOM bertingkat
        │                          • accounting.ts  → jurnal berpasangan (Dr = Cr)
        │                                     │
        ▼                                     ▼
              Prisma Client  ──────►  Database pusat (PostgreSQL)
```

### Struktur folder utama

```
prisma/schema.prisma        Skema pusat (37 model)
prisma/migrations/          Migrasi SQL PostgreSQL (prisma migrate deploy)
prisma/seed.ts              Data contoh 3 cabang, 14 hari transaksi, COA, aset, dll.
scripts/smoke.ts            Uji asap 129 pemeriksaan terhadap server berjalan
scripts/payment-check.ts    Uji gateway QRIS/VA dengan server Midtrans tiruan lokal
src/lib/orders.ts           Inti transaksi penjualan
src/lib/inventory.ts        Ledger stok, konsumsi BOM, produksi
src/lib/accounting.ts       Jurnal otomatis/manual
src/lib/payments.ts         Pelunasan bersama (jurnal, HPP, poin, shift)
src/lib/midtrans.ts         Klien Midtrans Core API + verifikasi signature
src/lib/gateway.ts          Orkestrasi charge, webhook, sinkron status, pembatalan
src/lib/rate-limit.ts       Pembatas laju login & pesanan publik (in-memory)
src/lib/auth.ts             Sesi + hash sandi (scrypt)
src/lib/access.ts           Peta peran → modul
src/lib/branch.ts           Cabang aktif (cookie pilihan cabang)
src/components/AppShell.tsx Sidebar & navigasi berbasis peran
src/app/(app)/*             Halaman back office + POS (butuh login)
src/app/order/[branchId]/[tableId]  Halaman QR meja (publik)
src/app/kiosk               Kiosk mandiri (publik)
src/app/pos/display         Layar pelanggan (BroadcastChannel)
src/app/api/*               Endpoint mutasi & pelunasan
docs/ARSITEKTUR.md          Dokumen ini
```

## 3. Database

Database: **PostgreSQL 16+** (lokal, Docker, atau hosting terkelola). Skema dikelola lewat migrasi di `prisma/migrations/` dengan `prisma migrate deploy` (`npm run db:deploy`); saat mengubah skema, buat migrasi baru dengan `npx prisma migrate dev --name <nama>`. Kolom uang memakai `Decimal(18,2)` (migrasi `20261225060000_money_decimal`); pembulatan, konversi, dan pajak terpusat di `src/lib/money.ts`.

### 3.1 Peta model (37 model)

| Domain | Model | Kunci relasi & catatan |
|---|---|---|
| Organisasi | `Branch`, `User` | `Branch.type`: OUTLET / CENTRAL_KITCHEN / WAREHOUSE. `Branch.taxRate`, `serviceRate` dipakai per cabang. `User.role`, `User.branchId`, `User.pin` untuk login cepat kasir. |
| Katalog | `Category`, `MenuItem`, `PackageGroup`, `PackageOption`, `BranchMenuItem`, `Promotion` | `MenuItem.isPackage` + grup pilihan. `MenuItem.station` (`KITCHEN`/`BAR`/`BOTH`) menentukan stasiun cetak tiket; `BranchMenuItem` menyimpan harga & ketersediaan per cabang (template harga per kanal/cabang). `Promotion.type`: PERCENT / AMOUNT / FREE_ITEM, bisa dibatasi per cabang dan kanal. |
| Meja & tamu | `DiningTable`, `Reservation`, `Customer`, `Voucher` | `DiningTable.groupCode` untuk gabung meja. `Customer.points`, `tier`. `Voucher.pointsCost`, `customerId`, `isRedeemed`. |
| Shift & penjualan | `Shift`, `Order`, `OrderItem`, `Payment` | `Order` menyimpan subtotal, diskon, service, PPN, pembulatan, total, dibayar, kembalian, kanal, status dapur, status bayar, `promotionName`, `fraudFlag`/`fraudNote`, `idempotencyKey` unik (aman untuk sinkronisasi offline), `parentOrderId` (hasil split bill). `Payment` mendukung banyak baris per pesanan (split bayar). |
| Persediaan | `StockItem`, `StockBalance`, `StockMovement`, `StockTransfer`, `StockTransferItem`, `StockAdjustment`, `StockAdjustmentItem` | `StockBalance` unik per `(itemId, branchId)`. `StockMovement` adalah buku besar mutasi (positif masuk, negatif keluar) dengan `type` dan `refType/refId` untuk jejak audit. |
| Resep | `Bom`, `BomLine` | BOM milik `MENU` (resep menu) atau `STOCK` (bahan setengah jadi). `outputQty` = hasil per batch. Dengan ini resep bisa bertingkat. |
| Pengadaan | `Supplier`, `PurchaseOrder`, `PurchaseOrderItem`, `GoodsReceipt`, `GoodsReceiptItem`, `SupplierPayment` | PO tertaut ke `Budget` (opsional). Penerimaan mencatat `qty` dan `unitCost` aktual. |
| Produksi | `ProductionOrder` | Menyimpan `bomId`, `qty` batch, `materialCost`, status. |
| Sales Material | `MaterialSale`, `MaterialSaleItem` | Menyimpan `total` dan `cogs` (harga pokok bahan yang dijual). |
| Keuangan & anggaran | `CashTransaction`, `Budget` | Budget per periode `YYYY-MM`, cabang opsional, `costCenter`, `amount`, `usedAmount`. |
| Akuntansi | `Account`, `JournalEntry`, `JournalLine` | COA dengan tipe ASSET / LIABILITY / EQUITY / REVENUE / COGS / EXPENSE. Jurnal selalu berpasangan; `postJournal` menolak jurnal tidak seimbang. `type`: AUTO, MANUAL, RECURRING, DEPRECIATION, CLOSING. |
| Aset tetap | `FixedAsset`, `AssetDepreciation`, `AssetMaintenance` | `AssetDepreciation` unik per `(assetId, period)` sehingga penyusutan satu periode tidak dobel. |

### 3.2 Kode akun yang dipakai otomatis

| Kode | Akun | Dipakai oleh |
|---|---|---|
| 1001 | Kas | Penjualan tunai, kas masuk/keluar tunai |
| 1002 | Bank | Pembayaran non-tunai, transfer, pelunasan PO |
| 1010 | Persediaan Bahan Baku | Penerimaan barang, HPP keluar, penyesuaian |
| 1200 | Peralatan & Mesin | Perolehan aset, penjualan/penghapusan aset |
| 1210 | Akumulasi Penyusutan | Jurnal penyusutan |
| 2001 | Utang Usaha | Penerimaan PO, pelunasan utang |
| 2101 | PPN Keluaran | Pajak penjualan |
| 4001 | Pendapatan Penjualan | Penjualan POS |
| 4002 | Pendapatan B2B | Sales Material |
| 4003 | Pendapatan Lain-lain | Selisih lebih kas, penerimaan lain, gain aset |
| 5001 | HPP Bahan Baku | HPP penjualan, B2B, selisih opname |
| 6101 | Beban Operasional | Kas keluar, selisih kurang kas |
| 6102 | Beban Penyusutan | Penyusutan aset |
| 6103 | Beban Pemeliharaan | Servis aset, kerugian penjualan/penghapusan aset |

## 4. Integrasi antar modul

### 4.1 Transaksi kasir (satu transaksi database)

```
POST /api/pos/orders
  ├─ 1. Idempotency check (idempotencyKey)        → cegah dobel saat sinkron offline
  ├─ 2. Validasi menu, ketersediaan cabang, meja, shift OPEN
  ├─ 3. Harga: BranchMenuItem.price ?? MenuItem.price + opsi paket
  ├─ 4. Promo → voucher → diskon manual (total diskon ≤ subtotal)
  ├─ 5. serviceCharge (khusus dine-in) → PPN → pembulatan total
  ├─ 6. Validasi pembayaran ≥ total → Payment rows → status PAID/UNPAID
  ├─ 7. Aturan fraud: diskon > 30% atau kembalian tunai > Rp 1.000.000 → fraudFlag
  ├─ 8. Buat Order + OrderItem
  ├─ 9. consumeOrderItem(): BOM menu + BOM komponen paket
  │       ├─ StockBalance berkurang, StockMovement SALES_CONSUMPTION tercatat
  │       ├─ Bahan setengah jadi yang stoknya kurang dipecah ke BOM-nya (multi-level)
  │       └─ Akumulasi HPP bahan
  ├─ 10. Voucher ditandai terpakai; pelanggan dapat poin (Rp 10.000 = 1 poin) & tier naik
  ├─ 11. Meja dine-in → OCCUPIED
  └─ 12. Jika PAID → postJournal:
            Dr Kas/Bank (uang yang terpakai)   Cr Pendapatan Penjualan
                                               Cr PPN Keluaran
            Dr HPP Bahan Baku                  Cr Persediaan Bahan Baku
```

### 4.2 Pelunasan tagihan (QR, Kiosk, bill meja)

`POST /api/orders/[id]/pay` (khusus peran POS dan cabang yang sama) dan endpoint gateway memakai satu fungsi bersama `finalizeOrderPaid` di `src/lib/payments.ts`: membuat/menandai `Payment` SETTLED, mengubah status menjadi PAID, mengambil HPP yang disimpan di `Order.cogs` saat pesanan dibuat (tidak memotong stok dua kali), membentuk jurnal yang sama dengan kasir, menambah poin pelanggan, dan mencatat ke shift terbuka kasir. Pembayaran QRIS/VA langsung ditolak di endpoint ini bila gateway Midtrans aktif, agar tidak ada pelunasan ganda.

### 4.3 Pesanan mandiri (QR & Kiosk)

- QR meja membuka `/order/[branchId]/[tableId]` tanpa login. Kiosk membuka `/kiosk`.
- Keduanya memanggil `POST /api/public/orders`. Pesanan masuk dengan kanal `QR`/`KIOSK`, status `PENDING`, `UNPAID`, meja `OCCUPIED`.
- Stok bahan langsung terpotong dan pesanan muncul di KDS serta daftar "Tagihan terbuka" kasir.
- Kiosk memberi saran upsell sederhana berdasarkan isi keranjang (minuman tanpa camilan → tawarkan snack; makanan tanpa minuman → tawarkan minuman).

### 4.4 Dapur (KDS)

`PATCH /api/orders/[id]` menggerakkan status `PENDING → PREPARING → READY → COMPLETED`. Saat `COMPLETED`, item menjadi `SERVED` dan meja dibebaskan bila tidak ada pesanan aktif lain. Halaman `/kds` menyegarkan data tiap 15 detik, punya dwibahasa, dan menandai pesanan yang menunggu lebih dari 15 menit.

### 4.5 Persediaan

| Aksi | Endpoint | Efek |
|---|---|---|
| Transfer (simple) | `POST /api/inventory/transfers` | Buat transfer `DELIVERED`, stok keluar dari asal (`TRANSFER_OUT`). |
| Terima transfer | `POST /api/inventory/transfers/[id]/receive` | Stok masuk ke tujuan (`TRANSFER_IN`), status `RECEIVED`. |
| Stock opname / wastage | `POST /api/inventory/adjustments` | Hitung selisih sistem vs fisik, sesuaikan saldo, jurnal selisih (Dr HPP / Cr Persediaan untuk kurang; Dr Persediaan / Cr Pendapatan Lain untuk lebih). |

### 4.6 Pengadaan & anggaran

```
PO dibuat ──► Budget.usedAmount bertambah (ditolak bila melebihi anggaran)
   │
   ├─ Terima barang ──► GoodsReceipt + stok masuk (HPP rata-rata bergerak)
   │                    + jurnal Dr Persediaan / Cr Utang Usaha
   │
   └─ Bayar ──► SupplierPayment + CashTransaction
                + jurnal Dr Utang Usaha / Cr Bank (atau Kas)
```

### 4.7 Produksi (BOM bertingkat)

`POST /api/production/orders` menjalankan `runProduction`:

1. Ambil BOM (`outputQty`, baris bahan).
2. Konsumsi tiap bahan sebesar `qty baris × jumlah batch`; bahan setengah jadi yang stoknya kurang dipecah ke BOM penyusunnya (`allowExplode`).
3. Jika BOM bertipe `STOCK`, hasil produksi (`outputQty × batch`) masuk stok dengan HPP rata-rata = total biaya bahan / hasil.
4. Biaya bahan (`materialCost`) disimpan di `ProductionOrder`; HPP dikeluarkan dari Persediaan saat bahan dipakai. Contoh di data: **Sambal Geprek** diproduksi dari cabai, bawang, dan minyak, lalu dipakai resep **Ayam Geprek**.

### 4.8 Sales Material (B2B)

`POST /api/b2b/sales` memeriksa saldo stok cabang asal, mengeluarkan stok (`B2B_SALE`), mencatat `MaterialSale` + HPP, lalu menjurnal Dr Bank/Kas & Cr Pendapatan B2B serta Dr HPP & Cr Persediaan.

### 4.9 Keuangan, akuntansi, dan aset

- Kas masuk/keluar (`POST /api/finance/cash`) otomatis dijurnal ke Kas/Bank lawan Pendapatan Lain (masuk) atau Beban Operasional (keluar).
- Jurnal manual (`POST /api/accounting/journals`) ditolak bila debit ≠ kredit.
- Rekap PPN harian dapat diekspor CSV dari halaman Akuntansi untuk pelaporan CORETAX DJP.
- Aset tetap: perolehan (Dr Peralatan & Mesin / Cr Bank), penyusutan garis lurus per periode (Dr Beban Penyusutan / Cr Akumulasi Penyusutan, dicegah dobel per periode), pemeliharaan (Dr Beban Pemeliharaan / Cr Bank), penjualan (Dr Bank + Dr Akumulasi / Cr Aset, selisih ke laba atau rugi), penghapusan (Dr Akumulasi + Dr Beban / Cr Aset).

### 4.10 Reservasi (Books) & Loyalitas (Loop)

- Reservasi menandai meja `RESERVED`; saat tamu datang (`SEATED`) meja `OCCUPIED`; selesai/batal mengembalikan meja bila tidak ada pesanan aktif.
- Poin pelanggan didapat saat pelunasan; voucher ditukar di `/loyalty` (poin berkurang, kode unik terbit) dan dipakai di kasir lewat `voucherCode` (dicek kepemilikan dan sekali pakai).

### 4.11 OLIN (asisten AI)

`/insights` menghitung: prediksi penjualan 3 hari (rata-rata 7 hari × faktor hari dalam minggu dari 28 hari), jam ramai, pasangan menu (market basket), stok menipis dengan saran jumlah PO, dan transaksi bertanda fraud. Rekomendasi disusun dari angka tersebut, bukan teks umum.

### 4.12 Sinkronisasi offline & layar pelanggan

- **Offline:** jika browser offline atau permintaan gagal jaringan, payload pesanan disimpan di `localStorage` dengan `idempotencyKey` unik. Saat `online`, antrean dikirim berurutan ke `/api/pos/orders`; server mengembalikan pesanan yang sama untuk kunci yang sama sehingga tidak dobel.
- **Layar pelanggan:** `/pos/display` mendengar `BroadcastChannel("imbs_pos_display")`; kasir mengirim isi keranjang dan total setiap berubah, lalu status "Pembayaran berhasil" beserta kembalian.

### 4.13 Payment gateway (QRIS & Virtual Account)

Modul: `src/lib/midtrans.ts` (klien Core API), `src/lib/gateway.ts` (orkestrasi), `src/app/api/payments/gateway/*`, `src/app/api/webhooks/midtrans/route.ts`, dan UI di `src/app/(app)/pos/PosClient.tsx`.

```
Kasir pilih QRIS/VA
  ├─ buat pesanan UNPAID (stok & HPP sudah tercatat di Order.cogs)
  ├─ POST /api/payments/gateway/charge
  │     ├─ cek cabang & peran (guard "pos" + assertBranch)
  │     ├─ simpan Payment PENDING (merchantOrderId unik) SEBELUM panggil Midtrans
  │     ├─ POST /v2/charge (qris | bank_transfer) dengan Basic auth Server Key
  │     └─ simpan qrUrl / vaNumber / bank / expiryTime dari respons
  ├─ Modal gateway: QR atau nomor VA, hitung mundur, polling status tiap 3 detik
  │     └─ GET /api/payments/gateway/status?id=  → GET /v2/{order_id}/status → terapkan status
  └─ Webhook: POST /api/webhooks/midtrans
        ├─ verifikasi SHA512(order_id + status_code + gross_amount + SignatureSecretKey)
        ├─ abaikan nominal yang tidak cocok; order tak dikenal → 200
        └─ applyGatewayPayload() → idempoten & monoton → finalizeOrderPaid() saat lunas
```

Status pembayaran: `PENDING → SETTLED` (jurnal + HPP + poin), `PENDING → EXPIRED/FAILED/CANCELLED`. Pelunasan manual atau pembatalan pesanan menandai Payment gateway `CANCELLED` dan memanggil `/v2/order_id/cancel` (best effort). Bila dana tetap masuk setelah pesanan lunas/dibatalkan, Payment dicatat `OVERPAID` tanpa jurnal kedua. Percobaan ulang membuat `merchantOrderId` baru (`INV-…-2`, dst.) agar transaksi lama tidak bertabrakan.

Mode dipilih lewat env: `PAYMENT_GATEWAY=simulate` (default, demo) atau `midtrans` dengan `MIDTRANS_SERVER_KEY`, `MIDTRANS_SIGNATURE_SECRET_KEY` (opsional, fallback Server Key), `MIDTRANS_IS_PRODUCTION`, `MIDTRANS_VA_BANKS`, `MIDTRANS_API_BASE`. Webhook diarahkan ke `https://<domain>/api/webhooks/midtrans`. Detail langkah sandbox ada di README.

## 5. Peran & hak akses

| Modul | SUPER_ADMIN | ADMIN_POS | KASIR | KITCHEN | GUDANG | FINANCE |
|---|---|---|---|---|---|---|
| Dashboard | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| POS, Reservasi, Loyalitas | ✓ | ✓ | ✓ | — | — | — |
| KDS | ✓ | ✓ | ✓ | ✓ | — | — |
| OLIN, Pengaturan | ✓ | ✓ | — | — | — | — |
| Persediaan | ✓ | ✓ | — | ✓ | ✓ | — |
| Pengadaan | ✓ | ✓ | — | — | ✓ | ✓ |
| Produksi | ✓ | ✓ | — | ✓ | ✓ | — |
| B2B | ✓ | ✓ | — | — | — | ✓ |
| Keuangan, Akuntansi, Aset | ✓ | — | — | — | — | ✓ |

- Halaman: dicek di server (`can(role, module)`), tanpa akses dialihkan ke dashboard.
- API mutasi: dicek `guard(module)` dan mengembalikan 401/403.
- Sesi: cookie `httpOnly` berisi `userId.expiry.HMAC-SHA256` dengan `AUTH_SECRET` (wajib ≥ 16 karakter di produksi); perbandingan token dan PIN memakai `timingSafeEqual`. Sandi di-hash `scrypt` dengan salt acak. PIN 4 digit untuk login cepat kasir.
- Batas cabang: KASIR, KITCHEN, dan GUDANG terikat ke cabangnya sendiri (`BRANCH_LOCKED_ROLES`, `accessibleBranches`, `canUseBranch`, `assertBranch`; cookie cabang aktif diabaikan untuk ketiganya). Peran ini wajib punya cabang saat dibuat. SUPER_ADMIN, ADMIN_POS, dan FINANCE bekerja lintas cabang.
- Data pengguna hanya dikirim ke klien untuk SUPER_ADMIN; Admin POS tidak menerima daftar pengguna di halaman Pengaturan.
- Pengguna & cabang di Pengaturan hanya bisa diubah SUPER_ADMIN. Login dibatasi 8 kegagalan / 10 menit per IP+email; pesanan publik 20 / menit per IP (in-memory, per instance).
- Header keamanan di `next.config.ts`: `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`.

## 6. Kesiapan produksi dan batasan saat ini

| Area | Status sekarang | Langkah menuju produksi |
|---|---|---|
| Database | PostgreSQL + migrasi (`prisma migrate deploy`); sudah berjalan di Postgres 16. | Tambahkan connection pooling (PgBouncer/Neon pooler) dan indeks tambahan sesuai volume data produksi. |
| Uang | `Decimal(18,2)` dengan `roundRp`/`toNum`/`calcOrderAmounts` terpusat (selesai) | Jaga agar semua perhitungan uang baru memakai modul `src/lib/money.ts`. |
| QRIS, VA | Terhubung Midtrans Core API (sandbox/produksi) lewat `PAYMENT_GATEWAY=midtrans`: charge, webhook bertanda tangan, polling status, pembatalan, status OVERPAID. Mode `simulate` tetap jadi default demo. Belum diuji terhadap akun Midtrans sandbox sungguhan (tanpa kunci). | Isi kunci sandbox, daftarkan URL webhook, uji end-to-end di sandbox, lalu produksi. Pertimbangkan rekonsiliasi terjadwal untuk notifikasi yang terlewat. |
| Dompet digital, EDC | Tercatat sebagai metode pembayaran tunai/non-tunai di kasir; belum ada panggilan ke penyedia | Tambahkan `payment_type` Midtrans (gopay/shopeepay/card) di `startGatewayCharge` bila diperlukan. |
| GoFood, GrabFood, ShopeeFood | Kanal tersedia di POS dan laporan; belum ada integrasi API platform | Tambahkan adaptor penarikan pesanan dan penutupan settlement per kanal. |
| CORETAX DJP | Rekap PPN + ekspor CSV | Sambungkan API e-faktur/CORETAX dan simpan status pelaporan. |
| Printer struk & tiket dapur/bar | ESC/POS via WebUSB (Chrome/Edge), kertas 58 mm (32 kolom) atau 80 mm (48 kolom), tiket per stasiun + checker + bill; dialog cetak browser tetap tersedia | Tambahkan dukungan Bluetooth dan antrean cetak terpusat bila dibutuhkan. |
| OLIN | Prediksi statistik & aturan rekomendasi | Ganti ke model peramalan (mis. regresi/deret waktu) dan pencatatan hasil rekomendasi. |
| Fraud | Aturan diskon & kembalian | Tambah profil risiko per kasir, void/refund, jam transaksi, dan skor model. |
| Buku besar lanjutan | COA, jurnal otomatis/manual, neraca saldo, laba rugi, PPN | Tambah rekonsiliasi bank, jurnal berulang, tutup periode, laporan neraca & arus kas penuh, laporan multi-entitas. |
| Pengadaan lanjutan | PO, GR, pembayaran, anggaran, supplier | Tambah Purchase Request, Purchase Return, Simple Purchase, import dokumen. |
| Aplikasi mobile/PWA | Web responsif, bisa dipasang manual | Tambahkan manifest + service worker untuk mode offline penuh. |

## 7. Menjalankan

```bash
# Siapkan PostgreSQL dan isi DATABASE_URL di .env (lihat README untuk Docker/hosting)
npm install
npm run db:deploy        # terapkan prisma/migrations ke PostgreSQL
npm run db:seed          # isi data contoh
npm run dev              # http://localhost:3000
npm run build && npm start
npm run smoke            # uji asap terhadap server yang berjalan
npm run check:payments   # uji gateway dengan Midtrans tiruan lokal
```

Akun demo (sandi `demo1234`): `admin@imbs.id` (Super Admin), `adminpos@imbs.id`, `kasir.kemang@imbs.id`, `kasir.senopati@imbs.id`, `dapur@imbs.id`, `gudang@imbs.id`, `keuangan@imbs.id`.

## 8. Catatan tinjauan ulang

Perbaikan yang sudah masuk (diverifikasi `npm run smoke` 129/129 dan `npm run check:payments` 46/46):

- **RBAC:** peran KITCHEN tidak lagi bisa melunasi pesanan, membuka/menutup shift, atau mengubah meja (hanya `guard("pos")`); pindah meja lewat PATCH pesanan juga butuh peran POS.
- **Batas cabang:** KASIR tidak bisa melunasi, charge, split, atau memindahkan pesanan/meja/shift cabang lain; shift POS selalu ditentukan server, bukan dari klien.
- **Akuntansi split bill:** HPP disimpan di `Order.cogs` saat pesanan dibuat; split membagi diskon baris, diskon pesanan, dan HPP secara proporsional sehingga jurnal hasil split tetap seimbang dan HPP tidak hilang.
- **Validasi:** opsi paket harus termasuk grup menu (min/maks), voucher persen tidak melebihi subtotal, tarif cabang 0–100, kode cabang `A-Z0-9-`, harga cabang > 0, batas stok harian ≥ 0, tautan meja harus cabang & id valid, kas shift tidak negatif, kode metode bayar divalidasi.
- **Keamanan:** eskalasi peran (ADMIN_POS membuat SUPER_ADMIN) ditutup, `AUTH_SECRET` lemah ditolak di produksi, perbandingan token/PIN timing-safe, pesan login seragam, rate limit login & pesanan publik, error Prisma tidak bocor ke klien, header keamanan dasar.
- **Kebersihan:** `ensureOpenShift` mati dihapus; pelunasan dipusatkan di `finalizeOrderPaid`; seed tidak lagi mengirim SKU sebagai id opsi paket.

### 8.1 Migrasi ke PostgreSQL & pemeriksaan semua peran

- Database pindah dari SQLite ke PostgreSQL 16: skema `provider = "postgresql"`, migrasi awal di `prisma/migrations/20261224024454_init`, `.env.example` memakai connection string Postgres, dan seed berjalan di Postgres. `npm run db:deploy` untuk lokal/hosting, `npm run db:reset` untuk reset + seed.
- Semua halaman diperiksa di browser untuk 6 peran (admin, admin pos, kasir, dapur, gudang, keuangan) pada lebar desktop dan 390 px: tidak ada error halaman maupun luapan horizontal setelah perbaikan.
- **Tautan mati:** Dashboard dan tombol “Buka kasir” di top bar kini hanya menampilkan tautan ke modul yang boleh dibuka peran tersebut (mis. gudang hanya “Kelola stok”, keuangan tanpa tautan cepat).
- **Pengaturan per peran:** Admin POS hanya melihat tab “Menu & harga” dan “Promosi”; tab “Pengguna” dan “Cabang” yang khusus Super Admin tidak lagi tampil (sebelumnya submit berakhir 403). Gagal simpan harga menu sekarang menampilkan pesan error.
- **Cabang terkunci:** Kasir, dapur, dan gudang terkunci ke cabangnya sendiri di pemilih cabang, form transfer (Dari cabang), dan API (transfer, terima transfer, opname, produksi, PO termasuk terima/bayar PO, B2B, reservasi, pesanan, meja, shift, pembayaran). Pemilih cabang diganti label cabang bila pengguna tidak bisa berpindah. Satu helper `getBranchContext` mengambil cabang, cabang yang boleh dipilih, dan cabang aktif dalam satu query. Pengguna dengan peran terkunci wajib punya cabang. `scripts/smoke.ts` menguji ulang aturan ini: terima/bayar PO cabang lain, reservasi kasir cabang lain, pengguna tanpa cabang, dan data pengguna di halaman Pengaturan Admin POS.
- **Tata letak mobile:** Semua halaman 6 peran diuji pada lebar 360, 390, dan 320 px tanpa luapan horizontal. Header halaman membungkus tombol aksi; kontrol periode penyusutan di Aset Tetap ikut membungkus di layar sempit; tabel lebar digulir di dalam kartu; menu mobile menampilkan modul sesuai peran.
- **Tampilan sempit:** Grid kartu memakai `grid-cols-1` dan `.bezel { min-width: 0 }` sehingga tabel/select panjang tidak lagi membuat halaman (dashboard, loyalitas, keuangan, kiosk) melebar ke samping di layar 390 px.
- **Alur yang diuji di browser:** kasir bayar tunai sampai struk; dapur menerima transfer dan menggerakkan KDS Antre → Dimasak; gudang mengirim transfer terkunci ke cabangnya; keuangan mencatat kas keluar dan jurnal manual; admin melihat 4 tab pengaturan.

### 8.2 Perbaikan gateway dompet digital & printer termal

- **GoPay/ShopeePay:** `chargeEwallet` kini mengirim objek `gopay: { enable_callback: true, callback_url }` dan `shopeepay: { callback_url }` sesuai dokumentasi Midtrans Core API (sebelumnya objek wajib ini tidak dikirim sehingga charge ShopeePay/GoPay di sandbox berisiko ditolak). URL diatur lewat `MIDTRANS_CALLBACK_URL`; bila kosong dipakai origin aplikasi dari request + `/pos` (menghormati header proxy), jadi redirect tetap ke domain yang benar saat di-host sendiri.
- **Kedaluwarsa QRIS:** `parseExpiry` membaca `expiry_time` maupun `expire_time` (QRIS mengembalikan `expire_time`), sehingga waktu kedaluwarsa dari charge QRIS tersimpan benar (WIB → UTC).
- **WebUSB:** `sendEscPos` mencari antarmuka dengan endpoint bulk OUT di semua interface (bukan hanya interface 0), memeriksa status `transferOut` (stall/babble → pesan Indonesia), menutup perangkat lama saat pasang ulang, dan `pairUsbPrinter` menolak dengan pesan jelas bila halaman bukan HTTPS/localhost (WebUSB butuh secure context).
- **ESC/POS:** `scripts/smoke.ts` memeriksa byte struk dan tiket dapur (init, rata tengah, tebal, karakter non-ASCII dibuang, potong kertas). Pengiriman ke printer fisik tetap belum diuji di lingkungan pengembangan.

### 8.3 Kertas 80 mm dan tiket per tim

- `EscPosBuilder` dan semua pembentuk byte (`buildReceiptEscPos`, `buildKitchenTicketEscPos`, `buildTicketForTarget`, `buildBillEscPos`) menerima lebar `32` atau `48` kolom. POS dan KDS punya pilihan lebar kertas di header (disimpan di `localStorage`).
- Menu punya kolom `station` (`KITCHEN`/`BAR`/`BOTH`, migrasi `20261225070000_menu_station`) yang dapat diubah di Pengaturan; `OrderItem.station` menyimpan snapshot saat pesanan dibuat (paket mengikuti komponen yang dipilih).
- Pilihan cetak: **Cek dapur (makanan)** → tiket `TIKET DAPUR` berisi item stasiun dapur; **Cek bar (minuman)** → tiket `TIKET BAR` berisi item stasiun bar; **Cek checker** → tiket `CEK PESANAN` berisi semua item dengan kotak centang; **Bill pelanggan** → bill berisi harga dan total. KDS memakai pilihan yang sama untuk tiket (tanpa bill).
- `scripts/smoke.ts` memeriksa byte 48 kolom untuk struk, tiket dapur/bar, checker, dan bill, serta snapshot stasiun pada item pesanan.
