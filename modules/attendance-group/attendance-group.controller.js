const attendanceGroupService = require('./attendance-group.service');
const { success } = require('../../helpers/response');
const { getActorId } = require('../../helpers/attendanceMaster');

async function list(req, res, next) {
  try {
    const data = await attendanceGroupService.listGroups(req.query || {});
    return res.json(success('Attendance group list fetched', data));
  } catch (error) {
    return next(error);
  }
}

async function detail(req, res, next) {
  try {
    const data = await attendanceGroupService.getGroupDetail(req.params.id);
    return res.json(success('Attendance group detail fetched', data));
  } catch (error) {
    return next(error);
  }
}

async function create(req, res, next) {
  try {
    const actorId = getActorId(req);
    const data = await attendanceGroupService.createGroup(req.body || {}, actorId);
    return res.status(201).json(success('Attendance group created', data));
  } catch (error) {
    return next(error);
  }
}

async function update(req, res, next) {
  try {
    const actorId = getActorId(req);
    const data = await attendanceGroupService.updateGroup(req.params.id, req.body || {}, actorId);
    return res.json(success('Attendance group updated', data));
  } catch (error) {
    return next(error);
  }
}

async function remove(req, res, next) {
  try {
    const actorId = getActorId(req);
    const data = await attendanceGroupService.deleteGroup(req.params.id, actorId);
    return res.json(success('Attendance group deleted', data));
  } catch (error) {
    return next(error);
  }
}

async function listUsers(req, res, next) {
  try {
    const data = await attendanceGroupService.listGroupUsers(req.params.id, req.query || {});
    return res.json(success('Attendance group users fetched', data));
  } catch (error) {
    return next(error);
  }
}

async function listAssignableUsers(req, res, next) {
  try {
    const data = await attendanceGroupService.listAssignableUsers(req.params.id, req.query || {});
    return res.json(success('Assignable users fetched', data));
  } catch (error) {
    return next(error);
  }
}

async function assignUsers(req, res, next) {
  try {
    const actorId = getActorId(req);
    const data = await attendanceGroupService.assignUsersToGroup(req.params.id, req.body || {}, actorId);
    return res.json(success('User(s) added to attendance group', data));
  } catch (error) {
    return next(error);
  }
}

async function removeUser(req, res, next) {
  try {
    const actorId = getActorId(req);
    const data = await attendanceGroupService.removeUserFromGroup(
      req.params.id,
      req.params.userId,
      actorId
    );
    return res.json(success('User removed from attendance group', data));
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
  listUsers,
  listAssignableUsers,
  assignUsers,
  removeUser,
};
