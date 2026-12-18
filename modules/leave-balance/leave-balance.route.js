const express = require('express');
const authMiddleware = require('../../middlewares/auth');
const leaveBalanceController = require('./leave-balance.controller');

const router = express.Router();

// Saldo cuti (tabel `leave_balance_ledger`) — baca saja.
// Default `userId` = user login; boleh kirim `userId` & `periodYear` (tahun cuti).
router.get('/', authMiddleware, leaveBalanceController.list);

module.exports = router;
