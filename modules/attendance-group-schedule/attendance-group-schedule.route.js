const express = require('express');
const authMiddleware = require('../../middlewares/auth');
const attendanceGroupScheduleController = require('./attendance-group-schedule.controller');

const router = express.Router();

// Master data jadwal group attendance — CRUD terpisah dari master data attendance lain.
router.get('/', authMiddleware, attendanceGroupScheduleController.list);
router.get('/:id', authMiddleware, attendanceGroupScheduleController.detail);
router.post('/', authMiddleware, attendanceGroupScheduleController.create);
router.put('/:id', authMiddleware, attendanceGroupScheduleController.update);
router.delete('/:id', authMiddleware, attendanceGroupScheduleController.remove);

module.exports = router;
