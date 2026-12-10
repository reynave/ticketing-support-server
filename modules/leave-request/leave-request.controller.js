const leaveRequestService = require('./leave-request.service');
const { success } = require('../../helpers/response');
const { getActorId } = require('../../helpers/attendanceMaster');

async function list(req, res, next) {
  try {
    const data = await leaveRequestService.listLeaveRequests(req.query || {});
    return res.json(success('Leave request list fetched', data));
  } catch (error) {
    return next(error);
  }
}

async function leaveTypes(req, res, next) {
  try {
    const data = await leaveRequestService.listLeaveTypes(req.query || {});
    return res.json(success('Leave type list fetched', data));
  } catch (error) {
    return next(error);
  }
}

async function detail(req, res, next) {
  try {
    const data = await leaveRequestService.getLeaveRequestDetail(req.params.id);
    return res.json(success('Leave request detail fetched', data));
  } catch (error) {
    return next(error);
  }
}

/** Approve satu pengajuan pending (`PUT /api/leave-request/:id/approve`). */
async function approve(req, res, next) {
  try {
    const actorId = getActorId(req);
    const data = await leaveRequestService.decideLeaveRequest(req.params.id, 'approve', req.body || {}, actorId);
    return res.json(success('Leave request approved', data));
  } catch (error) {
    return next(error);
  }
}

/** Reject satu pengajuan pending (`PUT /api/leave-request/:id/reject`). */
async function reject(req, res, next) {
  try {
    const actorId = getActorId(req);
    const data = await leaveRequestService.decideLeaveRequest(req.params.id, 'reject', req.body || {}, actorId);
    return res.json(success('Leave request rejected', data));
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  list,
  leaveTypes,
  detail,
  approve,
  reject,
};
