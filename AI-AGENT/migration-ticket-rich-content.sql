-- ============================================================
-- Migration: rich content (Editor.js) untuk ticket.description & ticket.taskSolution
-- Pola "draft JSON + published HTML":
--   * ...Json           : LONGTEXT, sumber kebenaran (data Editor.js), yang di-edit.
--   * description / taskSolution (kolom LAMA): dipakai sebagai HASIL PUBLISH (HTML
--                         yang sudah di-render + di-sanitize oleh server).
--   * ...Published      : 0 = ada perubahan draft belum dipublish, 1 = sudah publish.
--   * ...PublishedDate/By: jejak publish.
-- Jalankan SEKALI di database `thinktank-ticket` (kompatibel MySQL 5.7 / 8.x / MariaDB).
-- Tidak memakai `IF NOT EXISTS` karena MySQL 5.7 tidak mendukungnya.
-- ============================================================

ALTER TABLE `ticket`
  ADD COLUMN `descriptionJson`           LONGTEXT    NULL AFTER `description`,
  ADD COLUMN `descriptionPublished`      TINYINT(1)  NOT NULL DEFAULT 0 AFTER `descriptionJson`,
  ADD COLUMN `descriptionPublishedDate`  DATETIME    NULL AFTER `descriptionPublished`,
  ADD COLUMN `descriptionPublishedBy`    VARCHAR(50) NULL AFTER `descriptionPublishedDate`,
  ADD COLUMN `taskSolutionJson`          LONGTEXT    NULL AFTER `taskSolution`,
  ADD COLUMN `taskSolutionPublished`     TINYINT(1)  NOT NULL DEFAULT 0 AFTER `taskSolutionJson`,
  ADD COLUMN `taskSolutionPublishedDate` DATETIME    NULL AFTER `taskSolutionPublished`,
  ADD COLUMN `taskSolutionPublishedBy`   VARCHAR(50) NULL AFTER `taskSolutionPublishedDate`;

-- Catatan:
-- * Jika sebagian kolom sudah ada (mis. migrasi terputus), tambahkan sisa kolom satu per satu.
-- * Di MariaDB / MySQL >= 8.0.29 boleh memakai `ADD COLUMN IF NOT EXISTS` bila ingin idempoten.
