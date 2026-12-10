const globalSettingService = require('./global-setting.service');
const { success } = require('../../helpers/response');
const { getActorId } = require('../../helpers/attendanceMaster');

async function list(req, res, next) {
  try {
    const data = await globalSettingService.listGlobalSettings(req.query || {});
    return res.json(success('Global setting list fetched', data));
  } catch (error) {
    return next(error);
  }
}

async function detail(req, res, next) {
  try {
    const data = await globalSettingService.getGlobalSettingDetail(req.params.id);
    return res.json(success('Global setting detail fetched', data));
  } catch (error) {
    return next(error);
  }
}

// Tidak ada `create` & `remove`: tabel global_setting (blok 7000-7999) hanya boleh di-update.
async function update(req, res, next) {
  try {
    const actorId = getActorId(req);
    const data = await globalSettingService.updateGlobalSetting(req.params.id, req.body || {}, actorId);
    return res.json(success('Global setting updated', data));
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  list,
  detail,
  update,
};
