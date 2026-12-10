const attendanceReasonService = require('./attendance-reason.service');
const { success } = require('../../helpers/response');
const { getActorId } = require('../../helpers/attendanceMaster');

async function list(req, res, next) {
  try {
    const data = await attendanceReasonService.listReasons(req.query || {});
    return res.json(success('Attendance reason list fetched', data));
  } catch (error) {
    return next(error);
  }
}

async function detail(req, res, next) {
  try {
    const data = await attendanceReasonService.getReasonDetail(req.params.id);
    return res.json(success('Attendance reason detail fetched', data));
  } catch (error) {
    return next(error);
  }
}

async function create(req, res, next) {
  try {
    const actorId = getActorId(req);
    const data = await attendanceReasonService.createReason(req.body || {}, actorId);
    return res.status(201).json(success('Attendance reason created', data));
  } catch (error) {
    return next(error);
  }
}

async function update(req, res, next) {
  try {
    const actorId = getActorId(req);
    const data = await attendanceReasonService.updateReason(req.params.id, req.body || {}, actorId);
    return res.json(success('Attendance reason updated', data));
  } catch (error) {
    return next(error);
  }
}

async function remove(req, res, next) {
  try {
    const actorId = getActorId(req);
    const data = await attendanceReasonService.deleteReason(req.params.id, actorId);
    return res.json(success('Attendance reason deleted', data));
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  list,
  detail,
  create,
  update,
  remove,
};
