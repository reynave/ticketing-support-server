const express = require('express');
const authMiddleware = require('../../middlewares/auth');
const attendancePeriodController = require('./attendance-period.controller');

const router = express.Router();

// Master data periode absensi — CRUD terpisah dari master data attendance lain.
router.get('/', authMiddleware, attendancePeriodController.list);
router.get('/:id', authMiddleware, attendancePeriodController.detail);
router.post('/', authMiddleware, attendancePeriodController.create);
router.put('/:id', authMiddleware, attendancePeriodController.update);
router.delete('/:id', authMiddleware, attendancePeriodController.remove);

module.exports = router;
