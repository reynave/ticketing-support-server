const express = require('express');
const authMiddleware = require('../../middlewares/auth');
const leaveRequestController = require('./leave-request.controller');

const router = express.Router();

// Daftar pengajuan cuti/izin — satu modul per tabel `leave_request`.
// ⚠️ `/leave-types` dan `/quota-summary` harus didaftarkan SEBELUM `/:id` agar tidak
// tertangkap sebagai id.
router.get('/', authMiddleware, leaveRequestController.list);
router.get('/leave-types', authMiddleware, leaveRequestController.leaveTypes);

// Ringkasan jatah cuti user login: `user.annualLeave` − `SUM(leave_request_day)` (archived = 0).
router.get('/quota-summary', authMiddleware, leaveRequestController.quotaSummary);

// Pengajuan baru oleh karyawan (user login = `req.user.id`).
// Body: `{ leaveTypeId, dateFrom, dateTo, reason, attachment?, halfDayDate? }`.
router.post('/', authMiddleware, leaveRequestController.create);

router.get('/:id', authMiddleware, leaveRequestController.detail);

// Keputusan approver: hanya untuk pengajuan berstatus pending (1).
// Body: `{ note }` (opsional, max 500 karakter) → tersimpan di `approvalNote`.
router.put('/:id/approve', authMiddleware, leaveRequestController.approve);
router.put('/:id/reject', authMiddleware, leaveRequestController.reject);

module.exports = router;
