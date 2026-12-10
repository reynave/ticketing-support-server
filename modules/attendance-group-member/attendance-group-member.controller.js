const attendanceGroupMemberService = require('./attendance-group-member.service');
const { success } = require('../../helpers/response');
const { getActorId } = require('../../helpers/attendanceMaster');

async function list(req, res, next) {
  try {
    const data = await attendanceGroupMemberService.listMembers(req.query || {});
    return res.json(success('Attendance group member list fetched', data));
  } catch (error) {
    return next(error);
  }
}

async function detail(req, res, next) {
  try {
    const data = await attendanceGroupMemberService.getMemberDetail(req.params.id);
    return res.json(success('Attendance group member detail fetched', data));
  } catch (error) {
    return next(error);
  }
}

async function create(req, res, next) {
  try {
    const actorId = getActorId(req);
    const data = await attendanceGroupMemberService.createMember(req.body || {}, actorId);
    return res.status(201).json(success('Attendance group member created', data));
  } catch (error) {
    return next(error);
  }
}

async function update(req, res, next) {
  try {
    const actorId = getActorId(req);
    const data = await attendanceGroupMemberService.updateMember(req.params.id, req.body || {}, actorId);
    return res.json(success('Attendance group member updated', data));
  } catch (error) {
    return next(error);
  }
}

async function remove(req, res, next) {
  try {
    const actorId = getActorId(req);
    const data = await attendanceGroupMemberService.deleteMember(req.params.id, actorId);
    return res.json(success('Attendance group member deleted', data));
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
