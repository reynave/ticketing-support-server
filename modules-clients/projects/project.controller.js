const projectService = require('./project.service');
// Report case disamakan dengan versi admin (GET /project/:id/report/cases),
// sehingga query-nya dipakai ulang dari service project admin.
const projectMasterService = require('../../modules/project/project.service');
const { success } = require('../../helpers/response');

function parseId(id) {
  if (!id || !String(id).trim()) {
    const error = new Error('Invalid id parameter');
    error.statusCode = 400;
    throw error;
  }

  return String(id).trim();
}

function getUserId(req) {
  return req.user?.id ? String(req.user.id) : '';
}

async function list(req, res, next) {
  try {
    const query = {
      ...(req.query || {}),
      userId: getUserId(req),
    };

    const data = await projectService.listProjectsForClient(query);
    return res.json(success('Project list fetched', data));
  } catch (error) {
    return next(error);
  }
}

async function detail(req, res, next) {
  try {
    const id = parseId(req.params.id);
    const userId = getUserId(req);

    const canAccess = await projectService.canClientAccessProject(id, userId);
    if (!canAccess) {
      const error = new Error('Forbidden');
      error.statusCode = 403;
      throw error;
    }

    const data = await projectService.getProjectDetail(id);
    return res.json(success('Project detail fetched', data));
  } catch (error) {
    return next(error);
  }
}

/**
 * Report case (ticketTypeId = 2) milik project yang diakses client.
 * Dipakai halaman Generate Project Report di `projects/:id` (ng18-client).
 *
 * Bentuk response sama dengan endpoint admin `/project/:id/report/cases`
 * ({ cases, summary }) dan hanya bisa diakses user yang terdaftar sebagai
 * `project_contact` project tersebut (selain itu 403).
 */
async function caseReport(req, res, next) {
  try {
    const id = parseId(req.params.id);
    const userId = getUserId(req);

    const canAccess = await projectService.canClientAccessProject(id, userId);
    if (!canAccess) {
      const error = new Error('Forbidden');
      error.statusCode = 403;
      throw error;
    }

    const filters = {
      startDate: req.query?.startDate,
      endDate: req.query?.endDate,
    };

    const cases = await projectMasterService.caseReport(id, filters);
    const summary = await projectMasterService.caseReportSummary(id, filters);

    return res.json(success('Project case report fetched', { cases, summary }));
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  list,
  detail,
  caseReport,
};