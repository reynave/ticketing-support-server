const { pool } = require('../../config/db');
const {
  httpError,
  parseId,
  requireText,
  normalizeInt,
  normalizeFlag,
} = require('../../helpers/attendanceMaster');

// Kolom `category` sudah dihapus dari tabel `attendance_reason`
// (lihat AI-AGENT/migration-remove-attendance-reason-category.sql),
// jadi tidak ada lagi label turunan `categoryName`.
const BASE_SELECT = `
  SELECT r.*
  FROM attendance_reason r
`;

async function listReasons(filters = {}) {
  const conditions = ['r.presence = 1'];
  const params = [];

  if (filters.status !== undefined && String(filters.status).trim() !== '') {
    conditions.push('r.status = ?');
    params.push(normalizeFlag(filters.status, 'status', 1));
  }

  if (filters.keyword && String(filters.keyword).trim() !== '') {
    const keyword = `%${String(filters.keyword).trim()}%`;
    conditions.push('(r.name LIKE ?)');
    params.push(keyword);
  }

  const [rows] = await pool.execute(
    `
      ${BASE_SELECT}
      WHERE ${conditions.join(' AND ')}
      ORDER BY r.sortOrder ASC, r.id ASC
    `,
    params
  );

  return rows;
}

async function getReasonDetail(id) {
  const parsedId = parseId(id, 'reason id');
  const [rows] = await pool.execute(
    `
      ${BASE_SELECT}
      WHERE r.id = ? AND r.presence = 1
      LIMIT 1
    `,
    [parsedId]
  );

  if (!rows[0]) {
    throw httpError(404, 'Attendance reason not found');
  }

  return rows[0];
}

async function createReason(payload = {}, actorId = '1') {
  const name = requireText(payload.name, 'name', 250);
  const requireNote = normalizeFlag(payload.requireNote, 'requireNote', 0);
  const sortOrder = normalizeInt(payload.sortOrder, 'sortOrder', { min: 0, defaultValue: 0 });
  const status = normalizeFlag(payload.status, 'status', 1);

  const [result] = await pool.execute(
    `
      INSERT INTO attendance_reason (
        name, requireNote, sortOrder, status,
        presence, inputDate, inputBy, updateDate, updateBy
      )
      VALUES (?, ?, ?, ?, 1, NOW(), ?, NOW(), ?)
    `,
    [name, requireNote, sortOrder, status, actorId, actorId]
  );

  return getReasonDetail(result.insertId);
}

async function updateReason(id, payload = {}, actorId = '1') {
  const parsedId = parseId(id, 'reason id');
  await getReasonDetail(parsedId);

  const fields = [];
  const params = [];

  if (payload.name !== undefined) {
    fields.push('name = ?');
    params.push(requireText(payload.name, 'name', 250));
  }

  if (payload.requireNote !== undefined) {
    fields.push('requireNote = ?');
    params.push(normalizeFlag(payload.requireNote, 'requireNote', 0));
  }

  if (payload.sortOrder !== undefined) {
    fields.push('sortOrder = ?');
    params.push(normalizeInt(payload.sortOrder, 'sortOrder', { required: true, min: 0 }));
  }

  if (payload.status !== undefined) {
    fields.push('status = ?');
    params.push(normalizeFlag(payload.status, 'status', 1));
  }

  if (!fields.length) {
    throw httpError(400, 'No valid fields provided');
  }

  params.push(actorId, parsedId);

  await pool.execute(
    `
      UPDATE attendance_reason
      SET ${fields.join(', ')}, updateDate = NOW(), updateBy = ?
      WHERE id = ? AND presence = 1
    `,
    params
  );

  return getReasonDetail(parsedId);
}

async function deleteReason(id, actorId = '1') {
  const parsedId = parseId(id, 'reason id');
  await getReasonDetail(parsedId);

  await pool.execute(
    `
      UPDATE attendance_reason
      SET presence = 0, updateDate = NOW(), updateBy = ?
      WHERE id = ? AND presence = 1
    `,
    [actorId, parsedId]
  );

  return { id: parsedId };
}

module.exports = {
  listReasons,
  getReasonDetail,
  createReason,
  updateReason,
  deleteReason,
};
