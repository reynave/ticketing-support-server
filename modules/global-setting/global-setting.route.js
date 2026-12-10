const express = require('express');
const authMiddleware = require('../../middlewares/auth');
const globalSettingController = require('./global-setting.controller');

const router = express.Router();

// Master data `global_setting` blok id 7000-7999 — HANYA baca + update.
// Sengaja tanpa POST/DELETE: data hanya boleh diubah, tidak ditambah/dihapus dari UI.
router.get('/', authMiddleware, globalSettingController.list);
router.get('/:id', authMiddleware, globalSettingController.detail);
router.put('/:id', authMiddleware, globalSettingController.update);

module.exports = router;
