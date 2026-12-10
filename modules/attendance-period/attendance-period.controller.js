const attendancePeriodService = require('./attendance-period.service');
const { success } = require('../../helpers/response');
const { getActorId } = require('../../helpers/attendanceMaster');

async function list(req, res, next) {
  try {
    const data = await attendancePeriodService.listPeriods(req.query || {});
    return res.json(success('Attendance period list fetched', data));
  } catch (error) {
    return next(error);
  }
}

async function detail(req, res, next) {
  try {
    const data = await attendancePeriodService.getPeriodDetail(req.params.id);
    return res.json(success('Attendance period detail fetched', data));
  } catch (error) {
    return next(error);
  }
}

async function create(req, res, next) {
  try {
    const actorId = getActorId(req);
    const data = await attendancePeriodService.createPeriod(req.body || {}, actorId);
    return res.status(201).json(success('Attendance period created', data));
  } catch (error) {
    return next(error);
  }
}

async function update(req, res, next) {
  try {
    const actorId = getActorId(req);
    const data = await attendancePeriodService.updatePeriod(req.params.id, req.body || {}, actorId);
    return res.json(success('Attendance period updated', data));
  } catch (error) {
    return next(error);
  }
}

async function remove(req, res, next) {
  try {
    const actorId = getActorId(req);
    const data = await attendancePeriodService.deletePeriod(req.params.id, actorId);
    return res.json(success('Attendance period deleted', data));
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
