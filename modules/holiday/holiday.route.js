const express = require('express');
const authMiddleware = require('../../middlewares/auth');
const holidayController = require('./holiday.controller');

const router = express.Router();

// Master data hari libur nasional / cuti bersama / libur perusahaan / hari kerja khusus.
router.get('/', authMiddleware, holidayController.list);
router.get('/:id', authMiddleware, holidayController.detail);
router.post('/', authMiddleware, holidayController.create);
router.put('/:id', authMiddleware, holidayController.update);
router.delete('/:id', authMiddleware, holidayController.remove);

module.exports = router;
