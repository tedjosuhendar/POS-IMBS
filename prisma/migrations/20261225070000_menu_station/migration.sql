-- Stasiun cetak per menu (KITCHEN = dapur/makanan, BAR = minuman, BOTH = keduanya)
-- beserta snapshot stasiun pada item pesanan.
ALTER TABLE "MenuItem" ADD COLUMN "station" TEXT NOT NULL DEFAULT 'KITCHEN';
ALTER TABLE "OrderItem" ADD COLUMN "station" TEXT NOT NULL DEFAULT 'KITCHEN';

-- Tebak awal dari nama kategori umum agar data yang sudah ada langsung terbagi.
UPDATE "MenuItem" m
SET "station" = 'BAR'
FROM "Category" c
WHERE m."categoryId" = c.id
  AND lower(c.name) IN ('kopi', 'non-kopi', 'minuman', 'coffee', 'drinks', 'bar');

UPDATE "MenuItem" m
SET "station" = 'BOTH'
FROM "Category" c
WHERE m."categoryId" = c.id
  AND lower(c.name) IN ('paket', 'package');

UPDATE "OrderItem" oi
SET "station" = m."station"
FROM "MenuItem" m
WHERE oi."menuItemId" = m.id;
