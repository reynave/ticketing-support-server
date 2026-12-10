-- ============================================================================
-- Migrasi: hapus kolom `category` pada tabel `attendance_reason`
-- ============================================================================
-- Alasan: kategori (1 = telat, 2 = pulang cepat / kurang jam, 3 = koreksi lupa
-- check in/out) tidak dipakai lagi di UI maupun API. Daftar reason kini flat dan
-- diurutkan lewat `sortOrder` saja.
--
-- Dampak ke kode (sudah disesuaikan):
--   * server/modules/attendance-reason/attendance-reason.service.js
--       - `CATEGORY_LABELS` dan kolom turunan `categoryName` dihapus
--       - filter `?category=` dan validasi `category` (min 1, max 3) dihapus
--       - ORDER BY menjadi `sortOrder ASC, id ASC`
--   * frontEnd/absen-admin/src/app/features/master/attendance-reason/
--       - dropdown Category (form & filter), kolom Category di tabel,
--         dan helper `categoryLabel()` dihapus
--   * server/AI-AGENT/master-table.sql (referensi dump) ikut diperbarui
-- ============================================================================

ALTER TABLE `attendance_reason`
  DROP COLUMN `category`;

-- Opsional: rapikan `sortOrder` agar urutan daftar tidak dobel setelah
-- pengelompokan per kategori hilang (sebelumnya tiap kategori mulai dari 1).
UPDATE `attendance_reason`
SET `sortOrder` = CASE `id`
    WHEN 1 THEN 1 WHEN 2 THEN 2 WHEN 3 THEN 3 WHEN 4 THEN 4 WHEN 5 THEN 5 WHEN 6 THEN 99
    WHEN 7 THEN 6 WHEN 8 THEN 7 WHEN 9 THEN 8 WHEN 10 THEN 99
    WHEN 11 THEN 9 WHEN 12 THEN 10 WHEN 13 THEN 11 WHEN 14 THEN 99
    ELSE `sortOrder`
  END
WHERE `presence` = 1
  AND `id` BETWEEN 1 AND 14;

-- Verifikasi cepat:
-- SHOW COLUMNS FROM `attendance_reason`;                       -- `category` harus hilang
-- SELECT id, name, requireNote, sortOrder, status
--   FROM `attendance_reason` WHERE `presence` = 1
--   ORDER BY `sortOrder` ASC, `id` ASC;
