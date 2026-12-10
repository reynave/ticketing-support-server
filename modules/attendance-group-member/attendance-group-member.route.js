const express = require('express');
const authMiddleware = require('../../middlewares/auth');
const attendanceGroupMemberController = require('./attendance-group-member.controller');

const router = express.Router();

// Master data member group attendance — CRUD terpisah dari master data attendance lain.
router.get('/', authMiddleware, attendanceGroupMemberController.list);
router.get('/:id', authMiddleware, attendanceGroupMemberController.detail);
router.post('/', authMiddleware, attendanceGroupMemberController.create);
router.put('/:id', authMiddleware, attendanceGroupMemberController.update);
router.delete('/:id', authMiddleware, attendanceGroupMemberController.remove);

module.exports = router;
