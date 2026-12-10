const express = require('express');
const authMiddleware = require('../../middlewares/auth');
const attendanceReasonController = require('./attendance-reason.controller');

const router = express.Router();

// Master data alasan absensi — CRUD terpisah dari master data attendance lain.
router.get('/', authMiddleware, attendanceReasonController.list);
router.get('/:id', authMiddleware, attendanceReasonController.detail);
router.post('/', authMiddleware, attendanceReasonController.create);
router.put('/:id', authMiddleware, attendanceReasonController.update);
router.delete('/:id', authMiddleware, attendanceReasonController.remove);

module.exports = router;
