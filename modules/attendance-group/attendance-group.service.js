const { pool } = require('../../config/db');
const {
  httpError,
  parseId,
  requireText,
  optionalText,
  normalizeFlag,
} = require('../../helpers/attendanceMaster');

const INTERNAL_USER_TYPE_ID = 1;

const BASE_SELECT = `
  SELECT g.*,
    (SELECT COUNT(*) FROM attendance_group_member m WHERE m.groupId = g.id AND m.presence = 1) AS memberCount,
    (SELECT COUNT(*) FROM attendance_group_schedule s WHERE s.groupId = g.id AND s.presence = 1) AS scheduleCount,
    (SELECT COUNT(*) FROM user u WHERE u.attendanceGroupId = g.id AND u.presence = 1) AS userCount
  FROM attendance_group g
`;

// Relasi yang dipakai halaman detail group: `user.attendanceGroupId = attendance_group.id`.
const GROUP_USER_SELECT = `
  SELECT
    u.id, u.email, u.firstName, u.lastName, u.division, u.position,
    u.phone, u.mobile, u.status, u.attendanceGroupId, u.inputDate, u.updateDate
  FROM user u
`;

async function listGroups(filters = {}) {
  const conditions = ['g.presence = 1'];
  const params = [];

  if (filters.status !== undefined && filters.status !== null && String(filters.status).trim() !== '') {
    conditions.push('g.status = ?');
    params.push(normalizeFlag(filters.status, 'status', 1));
  }

  if (filters.keyword && String(filters.keyword).trim() !== '') {
    const keyword = `%${String(filters.keyword).trim()}%`;
    conditions.push('(g.code LIKE ? OR g.name LIKE ? OR g.note LIKE ?)');
    params.push(keyword, keyword, keyword);
  }

  const [rows] = await pool.execute(
    `
      ${BASE_SELECT}
      WHERE ${conditions.join(' AND ')}
      ORDER BY g.code ASC, g.id ASC
    `,
    params
  );

  return rows;
}

async function getGroupDetail(id) {
  const parsedId = parseId(id);
  const [rows] = await pool.execute(
    `
      ${BASE_SELECT}
      WHERE g.id = ? AND g.presence = 1
      LIMIT 1
    `,
    [parsedId]
  );

  if (!rows[0]) {
    throw httpError(404, 'Attendance group not found');
  }

  return rows[0];
}

/**
 * User yang saat ini terdaftar di group (`user.attendanceGroupId = id`).
 * Filter `keyword` mencari id/email/nama/division/position.
 */
async function listGroupUsers(id, filters = {}) {
  const parsedId = parseId(id);
  await getGroupDetail(parsedId);

  const conditions = ['u.attendanceGroupId = ?', 'u.presence = 1'];
  const params = [parsedId];

  if (filters.keyword && String(filters.keyword).trim() !== '') {
    const keyword = `%${String(filters.keyword).trim()}%`;
    conditions.push(
      '(u.id LIKE ? OR u.email LIKE ? OR u.firstName LIKE ? OR u.lastName LIKE ? OR u.division LIKE ? OR u.position LIKE ?)'
    );
    params.push(keyword, keyword, keyword, keyword, keyword, keyword);
  }

  const [rows] = await pool.execute(
    `
      ${GROUP_USER_SELECT}
      WHERE ${conditions.join(' AND ')}
      ORDER BY u.firstName ASC, u.lastName ASC, u.id ASC
    `,
    params
  );

  return rows;
}

/**
 * User internal (`userTypeId = 1`) yang BELUM ada di group ini — dipakai panel
 * "Add User". `currentGroupCode`/`currentGroupName` menandai user yang sudah
 * punya group lain supaya admin tahu user tersebut akan dipindahkan.
 */
async function listAssignableUsers(id, filters = {}) {
  const parsedId = parseId(id);
  await getGroupDetail(parsedId);

  const conditions = [
    'u.presence = 1',
    'u.userTypeId = ?',
    '(u.attendanceGroupId IS NULL OR u.attendanceGroupId <> ?)',
  ];
  const params = [INTERNAL_USER_TYPE_ID, parsedId];

  if (filters.keyword && String(filters.keyword).trim() !== '') {
    const keyword = `%${String(filters.keyword).trim()}%`;
    conditions.push(
      '(u.id LIKE ? OR u.email LIKE ? OR u.firstName LIKE ? OR u.lastName LIKE ? OR u.division LIKE ? OR u.position LIKE ?)'
    );
    params.push(keyword, keyword, keyword, keyword, keyword, keyword);
  }

  const [rows] = await pool.execute(
    `
      SELECT
        u.id, u.email, u.firstName, u.lastName, u.division, u.position,
        u.status, u.attendanceGroupId,
        g.code AS currentGroupCode, g.name AS currentGroupName
      FROM user u
      LEFT JOIN attendance_group g ON g.id = u.attendanceGroupId AND g.presence = 1
      WHERE ${conditions.join(' AND ')}
      ORDER BY u.firstName ASC, u.lastName ASC, u.id ASC
    `,
    params
  );

  return rows;
}

/**
 * Normalisasi daftar `userId`. `user.id` bertipe varchar (mis. `USR-7016F01D`),
 * jadi id dikirim/diambil sebagai string apa adanya.
 */
function normalizeUserIds(payload = {}) {
  const raw = Array.isArray(payload.userIds) ? payload.userIds : [];
  const userIds = [];

  for (const value of raw) {
    const userId = requireText(value, 'userIds[]', 250);

    if (!userIds.includes(userId)) {
      userIds.push(userId);
    }
  }

  if (!userIds.length) {
    throw httpError(400, 'userIds must be a non-empty array of user ids');
  }

  return userIds;
}

/**
 * `user.inputBy`/`updateBy` bertipe int, sedangkan actor dari token bisa
 * berupa string (`USR-...`). Nilai non-numerik jatuh ke `1` (pola sama
 * dengan `modules/master`).
 */
function normalizeActorId(actorId) {
  const parsed = Number(actorId);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 1;
}

/**
 * Tambahkan (atau pindahkan) user ke group ini: `user.attendanceGroupId = id`.
 * User yang sudah ada di group lain otomatis dipindahkan (satu user satu group).
 */
async function assignUsersToGroup(id, payload = {}, actorId = 1) {
  const parsedId = parseId(id);
  await getGroupDetail(parsedId);

  const userIds = normalizeUserIds(payload);
  const placeholders = userIds.map(() => '?').join(', ');

  const [userRows] = await pool.execute(
    `SELECT id FROM user WHERE presence = 1 AND userTypeId = ? AND id IN (${placeholders})`,
    [INTERNAL_USER_TYPE_ID, ...userIds]
  );

  const foundIds = new Set(userRows.map((row) => String(row.id)));
  const missing = userIds.filter((userId) => !foundIds.has(userId));

  if (missing.length) {
    throw httpError(400, `Unknown or inactive internal user: ${missing.join(', ')}`);
  }

  await pool.execute(
    `
      UPDATE user
      SET attendanceGroupId = ?, updateDate = NOW(), updateBy = ?
      WHERE presence = 1 AND userTypeId = ? AND id IN (${placeholders})
    `,
    [parsedId, normalizeActorId(actorId), INTERNAL_USER_TYPE_ID, ...userIds]
  );

  return listGroupUsers(parsedId);
}

/**
 * Keluarkan user dari group: `attendanceGroupId` dikembalikan ke `0`.
 */
async function removeUserFromGroup(id, userId, actorId = 1) {
  const parsedId = parseId(id);
  await getGroupDetail(parsedId);

  const targetUserId = requireText(userId, 'userId', 250);

  const [result] = await pool.execute(
    `
      UPDATE user
      SET attendanceGroupId = 0, updateDate = NOW(), updateBy = ?
      WHERE id = ? AND attendanceGroupId = ? AND presence = 1
    `,
    [normalizeActorId(actorId), targetUserId, parsedId]
  );

  if (!result.affectedRows) {
    throw httpError(404, 'User is not a member of this attendance group');
  }

  return listGroupUsers(parsedId);
}

/**
 * Cari berdasarkan `code` TANPA filter presence: `attendance_group.uqCode`
 * berlaku untuk seluruh baris (termasuk yang sudah soft-deleted).
 */
async function findGroupByCode(code) {
  const [rows] = await pool.execute(
    'SELECT * FROM attendance_group WHERE code = ? LIMIT 1',
    [code]
  );

  return rows[0] || null;
}

async function createGroup(payload = {}, actorId = '1') {
  const code = requireText(payload.code, 'code', 50);
  const name = requireText(payload.name, 'name', 250);
  const note = optionalText(payload.note, 'note', 500);
  const status = normalizeFlag(payload.status, 'status', 1);

  const existing = await findGroupByCode(code);

  if (existing && Number(existing.presence) === 1) {
    throw httpError(409, `Attendance group code '${code}' already exists`);
  }

  // Kode pernah dipakai lalu di-soft-delete: aktifkan kembali baris lama
  // supaya UNIQUE(code) tidak menabrak saat insert.
  if (existing) {
    await pool.execute(
      `
        UPDATE attendance_group
        SET name = ?, note = ?, status = ?, presence = 1, updateDate = NOW(), updateBy = ?
        WHERE id = ?
      `,
      [name, note, status, actorId, existing.id]
    );

    return getGroupDetail(existing.id);
  }

  const [result] = await pool.execute(
    `
      INSERT INTO attendance_group (code, name, note, status, presence, inputDate, inputBy, updateDate, updateBy)
      VALUES (?, ?, ?, ?, 1, NOW(), ?, NOW(), ?)
    `,
    [code, name, note, status, actorId, actorId]
  );

  return getGroupDetail(result.insertId);
}

async function updateGroup(id, payload = {}, actorId = '1') {
  const parsedId = parseId(id);
  const current = await getGroupDetail(parsedId);

  const fields = [];
  const params = [];

  if (payload.code !== undefined) {
    const code = requireText(payload.code, 'code', 50);

    if (code !== current.code) {
      const existing = await findGroupByCode(code);

      if (existing && Number(existing.id) !== parsedId) {
        throw httpError(409, `Attendance group code '${code}' already exists`);
      }
    }

    fields.push('code = ?');
    params.push(code);
  }

  if (payload.name !== undefined) {
    fields.push('name = ?');
    params.push(requireText(payload.name, 'name', 250));
  }

  if (payload.note !== undefined) {
    fields.push('note = ?');
    params.push(optionalText(payload.note, 'note', 500));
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
      UPDATE attendance_group
      SET ${fields.join(', ')}, updateDate = NOW(), updateBy = ?
      WHERE id = ? AND presence = 1
    `,
    params
  );

  return getGroupDetail(parsedId);
}

/**
 * Soft delete group. Ditolak bila masih ada member aktif; schedule aktif
 * milik group ikut di-soft-delete karena tidak bermakna tanpa group.
 */
async function deleteGroup(id, actorId = '1') {
  const parsedId = parseId(id);
  await getGroupDetail(parsedId);

  const [memberRows] = await pool.execute(
    'SELECT COUNT(*) AS total FROM attendance_group_member WHERE groupId = ? AND presence = 1',
    [parsedId]
  );

  const totalMember = Number(memberRows[0]?.total || 0);

  if (totalMember > 0) {
    throw httpError(
      409,
      `Attendance group masih punya ${totalMember} member aktif. Hapus member terlebih dahulu.`
    );
  }

  // Relasi utama aplikasi absen: `user.attendanceGroupId`. Group yang masih
  // dipakai user tidak boleh dihapus supaya user tidak menunjuk group mati.
  const [userRows] = await pool.execute(
    'SELECT COUNT(*) AS total FROM user WHERE attendanceGroupId = ? AND presence = 1',
    [parsedId]
  );

  const totalUser = Number(userRows[0]?.total || 0);

  if (totalUser > 0) {
    throw httpError(
      409,
      `Attendance group masih dipakai ${totalUser} user. Pindahkan user ke group lain terlebih dahulu.`
    );
  }

  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();

    await conn.execute(
      'UPDATE attendance_group SET presence = 0, updateDate = NOW(), updateBy = ? WHERE id = ? AND presence = 1',
      [actorId, parsedId]
    );

    await conn.execute(
      'UPDATE attendance_group_schedule SET presence = 0, updateDate = NOW(), updateBy = ? WHERE groupId = ? AND presence = 1',
      [actorId, parsedId]
    );

    await conn.commit();
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }

  return { id: parsedId };
}

module.exports = {
  listGroups,
  getGroupDetail,
  listGroupUsers,
  listAssignableUsers,
  assignUsersToGroup,
  removeUserFromGroup,
  createGroup,
  updateGroup,
  deleteGroup,
};
