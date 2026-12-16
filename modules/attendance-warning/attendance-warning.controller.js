const attendanceWarningService = require('./attendance-warning.service');
const { success } = require('../../helpers/response');

async function list(req, res, next) {
  try {
    const data = await attendanceWarningService.listWarnings(req.query || {});
    return res.json(success('Attendance warning list fetched', data));
  } catch (error) {
    return next(error);
  }
}

async function summary(req, res, next) {
  try {
    const data = await attendanceWarningService.getWarningSummary(req.query || {});
    return res.json(success('Attendance warning summary fetched', data));
  } catch (error) {
    return next(error);
  }
}

async function detail(req, res, next) {
  try {
    const data = await attendanceWarningService.getWarningDetail(req.params.id);
    return res.json(success('Attendance warning detail fetched', data));
  } catch (error) {
    return next(error);
  }
}

// Disiapkan untuk app mobile / scheduler (belum ada pengirimnya saat ini).
async function create(req, res, next) {
  try {
    const data = await attendanceWarningService.createWarning(req.body || {});
    return res.status(201).json(success('Attendance warning created', data));
  } catch (error) {
    return next(error);
  }
}

// Dipanggil app mobile saat karyawan membuka/menutup notifikasi warning.
async function markRead(req, res, next) {
  try {
    const data = await attendanceWarningService.markWarningRead(req.params.id);
    return res.json(success('Attendance warning marked as read', data));
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  list,
  summary,
  detail,
  create,
  markRead,
};
