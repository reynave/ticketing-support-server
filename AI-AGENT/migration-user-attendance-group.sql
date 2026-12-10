-- ============================================================================
-- Migrasi: kolom `user.attendanceGroupId`
--
-- Relasi user -> attendance_group yang dipakai halaman detail Attendance Group
-- di `frontEnd/absen-admin`:
--   user.attendanceGroupId = attendance_group.id   (0 / NULL = belum punya group)
--
-- Status di DB dev: kolom SUDAH ADA (`int(11) NULL DEFAULT '0'`, setelah `email`)
-- dan sudah diverifikasi lewat `information_schema.COLUMNS`.
-- Jalankan file ini HANYA di environment yang belum punya kolom tersebut.
-- ============================================================================

ALTER TABLE `user`
  ADD COLUMN `attendanceGroupId` INT NULL DEFAULT '0' AFTER `email`;
