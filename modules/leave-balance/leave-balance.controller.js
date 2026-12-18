const leaveBalanceService = require('./leave-balance.service');
const { success, failure } = require('../../helpers/response');

async function list(req, res, next) {
  try {
    const actorId = req.user?.id ? String(req.user.id) : '';
    const requestedUserId = req.query?.userId ? String(req.query.userId).trim() : '';

    if (!requestedUserId && !actorId) {
      return res.status(401).json(failure('Unauthorized'));
    }

    const data = await leaveBalanceService.getLeaveBalance(req.query || {}, actorId);
    return res.json(success('Leave balance fetched', data));
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  list,
};
