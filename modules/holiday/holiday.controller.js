const holidayService = require('./holiday.service');
const { success } = require('../../helpers/response');
const { getActorId } = require('../../helpers/attendanceMaster');

async function list(req, res, next) {
  try {
    const data = await holidayService.listHolidays(req.query || {});
    return res.json(success('Holiday list fetched', data));
  } catch (error) {
    return next(error);
  }
}

async function detail(req, res, next) {
  try {
    const data = await holidayService.getHolidayDetail(req.params.id);
    return res.json(success('Holiday detail fetched', data));
  } catch (error) {
    return next(error);
  }
}

async function create(req, res, next) {
  try {
    const actorId = getActorId(req);
    const data = await holidayService.createHoliday(req.body || {}, actorId);
    return res.status(201).json(success('Holiday created', data));
  } catch (error) {
    return next(error);
  }
}

async function update(req, res, next) {
  try {
    const actorId = getActorId(req);
    const data = await holidayService.updateHoliday(req.params.id, req.body || {}, actorId);
    return res.json(success('Holiday updated', data));
  } catch (error) {
    return next(error);
  }
}

async function remove(req, res, next) {
  try {
    const data = await holidayService.deleteHoliday(req.params.id);
    return res.json(success('Holiday deleted', data));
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
