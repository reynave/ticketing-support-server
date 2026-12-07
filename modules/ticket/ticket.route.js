const express = require('express');
const authMiddleware = require('../../middlewares/auth');
const ticketController = require('./ticket.controller');

const router = express.Router();

router.get('/', authMiddleware, ticketController.list);
router.get('/:id', authMiddleware, ticketController.detail);
router.get('/:id/logs', authMiddleware, ticketController.detailLogs);

// Rich content (Editor.js): draft JSON + publish HTML.
// field: 'description' | 'taskSolution'
router.get('/:id/content/:field', authMiddleware, ticketController.getContent);
router.put('/:id/content/:field', authMiddleware, ticketController.saveContent);
router.post('/:id/content/:field/publish', authMiddleware, ticketController.publishContent);
// Upload gambar untuk blok Image di Editor.js (multipart field name: "image").
router.post('/:id/content/:field/image', authMiddleware, ticketController.uploadContentImage);

router.post('/', authMiddleware, ticketController.create);

router.put('/:id/status', authMiddleware, ticketController.updateStatus);
router.put('/:id', authMiddleware, ticketController.update);
router.put('/:id/submitRate', authMiddleware, ticketController.submitRate);

router.delete('/:id', authMiddleware, ticketController.remove);

router.post('/log/:id', authMiddleware, ticketController.createLog);
module.exports = router;
