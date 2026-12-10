const attendanceGroupScheduleService = require('./attendance-group-schedule.service');
const { success } = require('../../helpers/response');
const { getActorId } = require('../../helpers/attendanceMaster');

async function list(req, res, next) {
  try {
    const data = await attendanceGroupScheduleService.listSchedules(req.query || {});
    return res.json(success('Attendance group schedule list fetched', data));
  } catch (error) {
    return next(error);
  }
}

async function detail(req, res, next) {
  try {
    const data = await attendanceGroupScheduleService.getScheduleDetail(req.params.id);
    return res.json(success('Attendance group schedule detail fetched', data));
  } catch (error) {
    return next(error);
  }
}

async function create(req, res, next) {
  try {
    const actorId = getActorId(req);
    const data = await attendanceGroupScheduleService.createSchedule(req.body || {}, actorId);
    return res.status(201).json(success('Attendance group schedule created', data));
  } catch (error) {
    return next(error);
  }
}

async function update(req, res, next) {
  try {
    const actorId = getActorId(req);
    const data = await attendanceGroupScheduleService.updateSchedule(req.params.id, req.body || {}, actorId);
    return res.json(success('Attendance group schedule updated', data));
  } catch (error) {
    return next(error);
  }
}

async function remove(req, res, next) {
  try {
    const actorId = getActorId(req);
    const data = await attendanceGroupScheduleService.deleteSchedule(req.params.id, actorId);
    return res.json(success('Attendance group schedule deleted', data));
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
