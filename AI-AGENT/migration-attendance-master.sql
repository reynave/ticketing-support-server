-- ============================================================
-- Migration: kolom `presence` untuk master data attendance_*
-- Tabel baru (`attendance_group`, `attendance_group_member`,
-- `attendance_group_schedule`, `attendance_period`, `attendance_reason`)
-- hanya punya `status`, belum punya `presence`. Backend memakai
-- soft delete `presence = 0` (konvensi server/AI-AGENT/agent-server.md),
-- jadi kolom ini WAJIB ada sebelum endpoint master attendance dipakai.
--
-- Target: MariaDB 10.4 (dump `master-table.sql`). `ADD COLUMN IF NOT EXISTS`
-- didukung MariaDB; untuk MySQL 5.7 hapus `IF NOT EXISTS` dan jalankan sekali.
-- Aman dijalankan berulang di MariaDB (idempoten).
-- ============================================================

ALTER TABLE `attendance_group`
  ADD COLUMN IF NOT EXISTS `presence` TINYINT(2) NOT NULL DEFAULT 1 AFTER `status`;

ALTER TABLE `attendance_group_member`
  ADD COLUMN IF NOT EXISTS `presence` TINYINT(2) NOT NULL DEFAULT 1 AFTER `status`;

ALTER TABLE `attendance_group_schedule`
  ADD COLUMN IF NOT EXISTS `presence` TINYINT(2) NOT NULL DEFAULT 1 AFTER `status`;

ALTER TABLE `attendance_period`
  ADD COLUMN IF NOT EXISTS `presence` TINYINT(2) NOT NULL DEFAULT 1 AFTER `closedDate`;

ALTER TABLE `attendance_reason`
  ADD COLUMN IF NOT EXISTS `presence` TINYINT(2) NOT NULL DEFAULT 1 AFTER `status`;

-- Verifikasi cepat setelah migrasi:
-- SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, COLUMN_DEFAULT
-- FROM information_schema.COLUMNS
-- WHERE TABLE_SCHEMA = 'thinktank-ticket'
--   AND TABLE_NAME IN ('attendance_group','attendance_group_member',
--                      'attendance_group_schedule','attendance_period','attendance_reason')
--   AND COLUMN_NAME = 'presence';

-- Catatan:
-- * `presence` = 1 → data aktif, 0 → soft delete (TIDAK ada hard delete).
-- * `status` tetap dipakai sebagai flag aktif/non-aktif yang bisa di-set user
--   lewat form (berbeda dari `presence` yang hanya diubah oleh endpoint DELETE).
