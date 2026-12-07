const express = require('express');
const authMiddleware = require('../../middlewares/auth');
const projectController = require('./project.controller');

const router = express.Router();

router.get('/', authMiddleware, projectController.list);
router.get('/detail/:id', authMiddleware, projectController.detail);
// Report case per project (dipakai tombol Generate Project Report di client portal).
router.get('/:id/report/cases', authMiddleware, projectController.caseReport);
router.get('/:id', authMiddleware, projectController.detail);

module.exports = router;