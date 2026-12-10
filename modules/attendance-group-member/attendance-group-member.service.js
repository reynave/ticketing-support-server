const { pool } = require('../../config/db');
const {
  httpError,
  parseId,
  requireText,
  optionalText,
  normalizeDate,
  normalizeInt,
  normalizeFlag,
} = require('../../helpers/attendanceMaster');

const BASE_SELECT = `
  SELECT m.*,
    g.code AS groupCode,
    g.name AS groupName,
    TRIM(CONCAT(COALESCE(u.firstName, ''), ' ', COALESCE(u.lastName, ''))) AS userName,
    u.email AS userEmail,
    TRIM(CONCAT(COALESCE(a.firstName, ''), ' ', COALESCE(a.lastName, ''))) AS approverUserName
  FROM attendance_group_member m
  LEFT JOIN attendance_group g ON g.id = m.groupId
  LEFT JOIN user u ON u.id = m.userId
  LEFT JOIN user a ON a.id = m.approverUserId
`;

async function assertGroupExists(groupId) {
  const [rows] = await pool.execute(
    'SELECT id FROM attendance_group WHERE id = ? AND presence = 1 LIMIT 1',
    [groupId]
  );

  if (!rows[0]) {
    throw httpError(400, `groupId '${groupId}' not found / already deleted`);
  }
}

async function assertUserExists(userId, field) {
  const [rows] = await pool.execute(
    'SELECT id FROM user WHERE id = ? AND presence = 1 LIMIT 1',
    [userId]
  );

  if (!rows[0]) {
    throw httpError(400, `${field} '${userId}' not found / already deleted`);
  }
}

async function listMembers(filters = {}) {
  const conditions = ['m.presence = 1'];
  const params = [];

  if (filters.groupId !== undefined && String(filters.groupId).trim() !== '') {
    conditions.push('m.groupId = ?');
    params.push(parseId(filters.groupId, 'groupId'));
  }

  if (filters.userId !== undefined && String(filters.userId).trim() !== '') {
    conditions.push('m.userId = ?');
    params.push(String(filters.userId).trim());
  }

  if (filters.approverUserId !== undefined && String(filters.approverUserId).trim() !== '') {
    conditions.push('m.approverUserId = ?');
    params.push(String(filters.approverUserId).trim());
  }

  if (filters.status !== undefined && String(filters.status).trim() !== '') {
    conditions.push('m.status = ?');
    params.push(normalizeFlag(filters.status, 'status', 1));
  }

  if (filters.validOn !== undefined && String(filters.validOn).trim() !== '') {
    const validOn = normalizeDate(filters.validOn, 'validOn', { required: true });
    conditions.push('m.validFrom <= ? AND (m.validTo IS NULL OR m.validTo >= ?)');
    params.push(validOn, validOn);
  }

  const activeOnly =
    filters.activeOnly === '1' ||
    filters.activeOnly === 1 ||
    filters.activeOnly === true ||
    filters.activeOnly === 'true';

  if (activeOnly) {
    conditions.push(
      'm.status = 1 AND m.validFrom <= CURDATE() AND (m.validTo IS NULL OR m.validTo >= CURDATE())'
    );
  }

  if (filters.keyword && String(filters.keyword).trim() !== '') {
    const keyword = `%${String(filters.keyword).trim()}%`;
    conditions.push(`(
      m.userId LIKE ? OR u.firstName LIKE ? OR u.lastName LIKE ? OR u.email LIKE ?
      OR m.approverUserId LIKE ? OR g.code LIKE ? OR g.name LIKE ?
    )`);
    params.push(keyword, keyword, keyword, keyword, keyword, keyword, keyword);
  }

  const [rows] = await pool.execute(
    `
      ${BASE_SELECT}
      WHERE ${conditions.join(' AND ')}
      ORDER BY g.code ASC, m.userId ASC, m.id ASC
    `,
    params
  );

  return rows;
}

async function getMemberDetail(id) {
  const parsedId = parseId(id, 'member id');
  const [rows] = await pool.execute(
    `
      ${BASE_SELECT}
      WHERE m.id = ? AND m.presence = 1
      LIMIT 1
    `,
    [parsedId]
  );

  if (!rows[0]) {
    throw httpError(404, 'Attendance group member not found');
  }

  return rows[0];
}

async function findOpenMembership(groupId, userId, excludeId = 0) {
  const [rows] = await pool.execute(
    `
      SELECT id
      FROM attendance_group_member
      WHERE groupId = ? AND userId = ? AND presence = 1 AND validTo IS NULL AND id <> ?
      LIMIT 1
    `,
    [groupId, userId, excludeId]
  );

  return rows[0] || null;
}

async function createMember(payload = {}, actorId = '1') {
  const groupId = normalizeInt(payload.groupId, 'groupId', { required: true, min: 1 });
  const userId = requireText(payload.userId, 'userId', 250);
  const approverUserId = optionalText(payload.approverUserId, 'approverUserId', 250);
  const validFrom = normalizeDate(payload.validFrom, 'validFrom');
  const validTo = normalizeDate(payload.validTo, 'validTo');
  const status = normalizeFlag(payload.status, 'status', 1);

  await assertGroupExists(groupId);
  await assertUserExists(userId, 'userId');

  if (approverUserId) {
    await assertUserExists(approverUserId, 'approverUserId');
  }

  if (validFrom && validTo && validTo < validFrom) {
    throw httpError(400, 'validTo cannot be earlier than validFrom');
  }

  if (!validTo) {
    const open = await findOpenMembership(groupId, userId);

    if (open) {
      throw httpError(409, `User '${userId}' is already an active member of this group`);
    }
  }

  const [result] = await pool.execute(
    `
      INSERT INTO attendance_group_member (
        groupId, userId, approverUserId, validFrom, validTo, status,
        presence, inputDate, inputBy, updateDate, updateBy
      )
      VALUES (?, ?, ?, COALESCE(?, CURDATE()), ?, ?, 1, NOW(), ?, NOW(), ?)
    `,
    [
      groupId,
      userId,
      approverUserId || null,
      validFrom,
      validTo,
      status,
      actorId,
      actorId,
    ]
  );

  return getMemberDetail(result.insertId);
}

async function updateMember(id, payload = {}, actorId = '1') {
  const parsedId = parseId(id, 'member id');
  const current = await getMemberDetail(parsedId);

  const nextGroupId = payload.groupId !== undefined
    ? normalizeInt(payload.groupId, 'groupId', { required: true, min: 1 })
    : Number(current.groupId);

  const nextUserId = payload.userId !== undefined
    ? requireText(payload.userId, 'userId', 250)
    : String(current.userId);

  const nextApproverId = payload.approverUserId !== undefined
    ? optionalText(payload.approverUserId, 'approverUserId', 250)
    : String(current.approverUserId || '');

  const nextValidFrom = payload.validFrom !== undefined
    ? normalizeDate(payload.validFrom, 'validFrom')
    : (current.validFrom ? String(current.validFrom).slice(0, 10) : null);

  const nextValidTo = payload.validTo !== undefined
    ? normalizeDate(payload.validTo, 'validTo')
    : (current.validTo ? String(current.validTo).slice(0, 10) : null);

  if (nextValidFrom && nextValidTo && nextValidTo < nextValidFrom) {
    throw httpError(400, 'validTo cannot be earlier than validFrom');
  }

  if (nextGroupId !== Number(current.groupId)) {
    await assertGroupExists(nextGroupId);
  }

  if (nextUserId !== String(current.userId)) {
    await assertUserExists(nextUserId, 'userId');
  }

  if (nextApproverId && nextApproverId !== String(current.approverUserId || '')) {
    await assertUserExists(nextApproverId, 'approverUserId');
  }

  if (!nextValidTo) {
    const open = await findOpenMembership(nextGroupId, nextUserId, parsedId);

    if (open) {
      throw httpError(409, `User '${nextUserId}' is already an active member of this group`);
    }
  }

  const fields = [];
  const params = [];

  if (payload.groupId !== undefined) {
    fields.push('groupId = ?');
    params.push(nextGroupId);
  }

  if (payload.userId !== undefined) {
    fields.push('userId = ?');
    params.push(nextUserId);
  }

  if (payload.approverUserId !== undefined) {
    fields.push('approverUserId = ?');
    params.push(nextApproverId || null);
  }

  if (payload.validFrom !== undefined) {
    fields.push('validFrom = COALESCE(?, CURDATE())');
    params.push(nextValidFrom);
  }

  if (payload.validTo !== undefined) {
    fields.push('validTo = ?');
    params.push(nextValidTo);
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
      UPDATE attendance_group_member
      SET ${fields.join(', ')}, updateDate = NOW(), updateBy = ?
      WHERE id = ? AND presence = 1
    `,
    params
  );

  return getMemberDetail(parsedId);
}

async function deleteMember(id, actorId = '1') {
  const parsedId = parseId(id, 'member id');
  await getMemberDetail(parsedId);

  await pool.execute(
    `
      UPDATE attendance_group_member
      SET presence = 0, updateDate = NOW(), updateBy = ?
      WHERE id = ? AND presence = 1
    `,
    [actorId, parsedId]
  );

  return { id: parsedId };
}

module.exports = {
  listMembers,
  getMemberDetail,
  createMember,
  updateMember,
  deleteMember,
};

