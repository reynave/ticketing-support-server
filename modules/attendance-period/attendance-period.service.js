const { pool } = require('../../config/db');
const {
  httpError,
  parseId,
  normalizeDate,
  normalizeFlag,
} = require('../../helpers/attendanceMaster');

const BASE_SELECT = 'SELECT * FROM attendance_period';

function normalizePeriodCode(value, options = {}) {
  const { required = false } = options;
  const text = value === undefined || value === null ? '' : String(value).trim();

  if (!text) {
    if (required) {
      throw httpError(400, 'Missing required field: periodCode');
    }

    return null;
  }

  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(text);

  if (!match) {
    throw httpError(400, 'Field periodCode must use the YYYY-MM format (example: 2026-12)');
  }

  return text;
}

async function listPeriods(filters = {}) {
  const conditions = ['presence = 1'];
  const params = [];

  if (filters.isClosed !== undefined && String(filters.isClosed).trim() !== '') {
    conditions.push('isClosed = ?');
    params.push(normalizeFlag(filters.isClosed, 'isClosed', 0));
  }

  if (filters.year !== undefined && String(filters.year).trim() !== '') {
    const year = String(filters.year).trim();

    if (!/^\d{4}$/.test(year)) {
      throw httpError(400, 'Field year must be 4 digits (example: 2026)');
    }

    conditions.push('periodCode LIKE ?');
    params.push(`${year}-%`);
  }

  if (filters.keyword && String(filters.keyword).trim() !== '') {
    const keyword = `%${String(filters.keyword).trim()}%`;
    conditions.push('(periodCode LIKE ? OR inputBy LIKE ? OR closedBy LIKE ?)');
    params.push(keyword, keyword, keyword);
  }

  const [rows] = await pool.execute(
    `
      ${BASE_SELECT}
      WHERE ${conditions.join(' AND ')}
      ORDER BY startDate DESC, id DESC
    `,
    params
  );

  return rows;
}

async function getPeriodDetail(id) {
  const parsedId = parseId(id, 'period id');
  const [rows] = await pool.execute(
    `
      ${BASE_SELECT}
      WHERE id = ? AND presence = 1
      LIMIT 1
    `,
    [parsedId]
  );

  if (!rows[0]) {
    throw httpError(404, 'Attendance period not found');
  }

  return rows[0];
}

/**
 * Cari berdasarkan `periodCode` TANPA filter presence: `attendance_period.uqPeriodCode`
 * berlaku untuk seluruh baris (termasuk yang sudah soft-deleted).
 */
async function findPeriodByCode(periodCode) {
  const [rows] = await pool.execute(
    'SELECT * FROM attendance_period WHERE periodCode = ? LIMIT 1',
    [periodCode]
  );

  return rows[0] || null;
}

async function createPeriod(payload = {}, actorId = '1') {
  const startDate = normalizeDate(payload.startDate, 'startDate', { required: true });
  const endDate = normalizeDate(payload.endDate, 'endDate', { required: true });

  // periodCode boleh dikosongkan: diturunkan dari startDate (YYYY-MM).
  const periodCode = normalizePeriodCode(payload.periodCode) || startDate.slice(0, 7);

  if (endDate < startDate) {
    throw httpError(400, 'endDate cannot be earlier than startDate');
  }

  const isClosed = normalizeFlag(payload.isClosed, 'isClosed', 0);
  const closedBy = isClosed ? actorId : '';

  const existing = await findPeriodByCode(periodCode);

  if (existing && Number(existing.presence) === 1) {
    throw httpError(409, `Attendance period '${periodCode}' already exists`);
  }

  // periodCode pernah dipakai lalu di-soft-delete: aktifkan kembali baris lama
  // supaya UNIQUE(periodCode) tidak menabrak saat insert.
  if (existing) {
    await pool.execute(
      `
        UPDATE attendance_period
        SET startDate = ?, endDate = ?, isClosed = ?, closedBy = ?,
            closedDate = CASE WHEN ? = 1 THEN NOW() ELSE NULL END,
            presence = 1, updateDate = NOW(), updateBy = ?
        WHERE id = ?
      `,
      [startDate, endDate, isClosed, closedBy, isClosed, actorId, existing.id]
    );

    return getPeriodDetail(existing.id);
  }

  const [result] = await pool.execute(
    `
      INSERT INTO attendance_period (
        periodCode, startDate, endDate, isClosed, closedBy, closedDate,
        presence, inputDate, inputBy, updateDate, updateBy
      )
      VALUES (?, ?, ?, ?, ?, CASE WHEN ? = 1 THEN NOW() ELSE NULL END, 1, NOW(), ?, NOW(), ?)
    `,
    [periodCode, startDate, endDate, isClosed, closedBy, isClosed, actorId, actorId]
  );

  return getPeriodDetail(result.insertId);
}

async function updatePeriod(id, payload = {}, actorId = '1') {
  const parsedId = parseId(id, 'period id');
  const current = await getPeriodDetail(parsedId);

  const nextPeriodCode = payload.periodCode !== undefined
    ? normalizePeriodCode(payload.periodCode, { required: true })
    : current.periodCode;

  const nextStartDate = payload.startDate !== undefined
    ? normalizeDate(payload.startDate, 'startDate', { required: true })
    : String(current.startDate).slice(0, 10);

  const nextEndDate = payload.endDate !== undefined
    ? normalizeDate(payload.endDate, 'endDate', { required: true })
    : String(current.endDate).slice(0, 10);

  if (nextEndDate < nextStartDate) {
    throw httpError(400, 'endDate cannot be earlier than startDate');
  }

  if (nextPeriodCode !== current.periodCode) {
    const existing = await findPeriodByCode(nextPeriodCode);

    if (existing && Number(existing.id) !== parsedId) {
      throw httpError(409, `Attendance period '${nextPeriodCode}' already exists`);
    }
  }

  const fields = [];
  const params = [];

  if (payload.periodCode !== undefined) {
    fields.push('periodCode = ?');
    params.push(nextPeriodCode);
  }

  if (payload.startDate !== undefined) {
    fields.push('startDate = ?');
    params.push(nextStartDate);
  }

  if (payload.endDate !== undefined) {
    fields.push('endDate = ?');
    params.push(nextEndDate);
  }

  if (payload.isClosed !== undefined) {
    const isClosed = normalizeFlag(payload.isClosed, 'isClosed', 0);

    fields.push('isClosed = ?');
    params.push(isClosed);

    // Buka/tutup periode mengisi/mereset jejak siapa & kapan.
    fields.push('closedBy = ?');
    params.push(isClosed ? actorId : '');

    fields.push('closedDate = CASE WHEN ? = 1 THEN NOW() ELSE NULL END');
    params.push(isClosed);
  }

  if (!fields.length) {
    throw httpError(400, 'No valid fields provided');
  }

  params.push(actorId, parsedId);

  await pool.execute(
    `
      UPDATE attendance_period
      SET ${fields.join(', ')}, updateDate = NOW(), updateBy = ?
      WHERE id = ? AND presence = 1
    `,
    params
  );

  return getPeriodDetail(parsedId);
}

/**
 * Soft delete period. Periode yang sudah ditutup (`isClosed = 1`) harus
 * dibuka kembali dulu supaya data payroll terkunci tidak hilang tanpa sengaja.
 */
async function deletePeriod(id, actorId = '1') {
  const parsedId = parseId(id, 'period id');
  const current = await getPeriodDetail(parsedId);

  if (Number(current.isClosed) === 1) {
    throw httpError(409, `Attendance period '${current.periodCode}' is closed. Reopen it first (isClosed = 0) before deleting.`);
  }

  await pool.execute(
    `
      UPDATE attendance_period
      SET presence = 0, updateDate = NOW(), updateBy = ?
      WHERE id = ? AND presence = 1
    `,
    [actorId, parsedId]
  );

  return { id: parsedId };
}

module.exports = {
  listPeriods,
  getPeriodDetail,
  createPeriod,
  updatePeriod,
  deletePeriod,
};

