const leaveRequestService = require('./leave-request.service');
const { success, failure } = require('../../helpers/response');
const { getActorId } = require('../../helpers/attendanceMaster');

async function list(req, res, next) {
  try {
    const data = await leaveRequestService.listLeaveRequests(req.query || {});
    return res.json(success('Leave request list fetched', data));
  } catch (error) {
    return next(error);
  }
}

/** Buat pengajuan cuti/izin baru untuk user login (`POST /api/leave-request`). */
async function create(req, res, next) {
  try {
    const userId = req.user?.id;

    if (!userId) {
      return res.status(401).json(failure('Unauthorized'));
    }

    const actorId = getActorId(req);
    const data = await leaveRequestService.createLeaveRequest(
      req.body || {},
      userId,
      actorId
    );

    return res.status(201).json(success('Leave request created', data));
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

/** Ringkasan jatah cuti user login (`GET /api/leave-request/quota-summary`). */
async function quotaSummary(req, res, next) {
  try {
    const userId = req.user?.id;

    if (!userId) {
      return res.status(401).json(failure('Unauthorized'));
    }

    const data = await leaveRequestService.getLeaveQuotaSummary(userId);
    return res.json(success('Leave quota summary fetched', data));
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
  create,
  leaveTypes,
  detail,
  quotaSummary,
  approve,
  reject,
};
