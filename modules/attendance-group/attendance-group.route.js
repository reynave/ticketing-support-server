const express = require('express');
const authMiddleware = require('../../middlewares/auth');
const attendanceGroupController = require('./attendance-group.controller');

const router = express.Router();

// Master data attendance group — CRUD terpisah dari master data attendance lain.
router.get('/', authMiddleware, attendanceGroupController.list);
router.get('/:id', authMiddleware, attendanceGroupController.detail);
router.post('/', authMiddleware, attendanceGroupController.create);
router.put('/:id', authMiddleware, attendanceGroupController.update);
router.delete('/:id', authMiddleware, attendanceGroupController.remove);

// Relasi user ke group memakai `user.attendanceGroupId` (bukan
// `attendance_group_member`) — dipakai halaman detail group.
router.get('/:id/users', authMiddleware, attendanceGroupController.listUsers);
router.get('/:id/users/available', authMiddleware, attendanceGroupController.listAssignableUsers);
router.post('/:id/users', authMiddleware, attendanceGroupController.assignUsers);
router.delete('/:id/users/:userId', authMiddleware, attendanceGroupController.removeUser);

module.exports = router;
