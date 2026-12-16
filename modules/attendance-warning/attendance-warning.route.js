const express = require('express');
const authMiddleware = require('../../middlewares/auth');
const attendanceWarningController = require('./attendance-warning.controller');

const router = express.Router();

// Warning attendance (tabel `attendance_warning`) — belum check in / telat /
// belum check out / jam kerja kurang. Tabel tanpa `presence` → tidak ada DELETE.
// `summary` didaftarkan SEBELUM `/:id` supaya tidak ditangkap sebagai parameter id.
router.get('/', authMiddleware, attendanceWarningController.list);
router.get('/summary', authMiddleware, attendanceWarningController.summary);
router.get('/:id', authMiddleware, attendanceWarningController.detail);
router.post('/', authMiddleware, attendanceWarningController.create);
router.put('/:id/read', authMiddleware, attendanceWarningController.markRead);

module.exports = router;
