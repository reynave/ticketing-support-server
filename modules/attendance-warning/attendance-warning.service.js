const { pool } = require('../../config/db');
const {
  httpError,
  parseId,
  toText,
  requireText,
  optionalText,
  normalizeDate,
  normalizeInt,
  normalizeFlag,
} = require('../../helpers/attendanceMaster');

/**
 * Modul attendance warning (tabel `attendance_warning`).
 *
 * Tabel tanpa kolom `presence` → tidak ada soft delete, dan modul ini memang
 * **tidak menyediakan DELETE** (warning adalah riwayat peringatan karyawan).
 *
 * Sumber pembuatan warning = **app mobile / scheduler** (belum ada). Endpoint
 * `POST /api/attendance-warning` dan `PUT /api/attendance-warning/:id/read`
 * sudah disiapkan untuk dipakai app mobile nanti; halaman admin `/attendance/warning`
 * hanya membaca (list + summary).
 *
 * `warningType`: 1=belum check in, 2=telat, 3=belum check out, 4=jam kerja kurang.
 * UNIQUE `uqUserDateType` (`userId`, `workDate`, `warningType`) → duplikat dibalas `409`.
 */

const BASE_SELECT = `
  SELECT
    w.id,
    w.userId,
    CONCAT(u.firstName, ' ', u.lastName) AS userName,
    u.email AS userEmail,
    u.division AS userDivision,
    u.position AS userPosition,
    w.workDate,
    w.warningType,
    w.message,
    w.isRead,
    w.createdDate,
    w.readDate
  FROM attendance_warning w
  LEFT JOIN user u ON u.id = w.userId
`;

// warningType: 1=belum check in, 2=telat, 3=belum check out, 4=jam kerja kurang.
function normalizeWarningType(value, options = {}) {
  const { required = false, defaultValue = 1 } = options;

  return normalizeInt(value, 'warningType', {
    required,
    min: 1,
    max: 4,
    defaultValue,
  });
}

/**
 * Susun kondisi WHERE + params untuk list & summary (filter sama persis).
 * Mengembalikan `{ whereClause, params }` — `whereClause` sudah termasuk kata `WHERE`.
 */
function buildWarningFilters(filters = {}) {
  const conditions = [];
  const params = [];

  const userId = toText(filters.userId);
  if (userId) {
    conditions.push('w.userId = ?');
    params.push(userId);
  }

  const workDateFrom = normalizeDate(filters.workDateFrom, 'workDateFrom');
  if (workDateFrom) {
    conditions.push('w.workDate >= ?');
    params.push(workDateFrom);
  }

  const workDateTo = normalizeDate(filters.workDateTo, 'workDateTo');
  if (workDateTo) {
    conditions.push('w.workDate <= ?');
    params.push(workDateTo);
  }

  if (filters.warningType !== undefined && String(filters.warningType).trim() !== '') {
    conditions.push('w.warningType = ?');
    params.push(normalizeWarningType(filters.warningType, { required: true }));
  }

  if (filters.isRead !== undefined && String(filters.isRead).trim() !== '') {
    conditions.push('w.isRead = ?');
    params.push(normalizeFlag(filters.isRead, 'isRead', 0));
  }

  const keyword = toText(filters.keyword);
  if (keyword) {
    const like = `%${keyword}%`;
    conditions.push(
      "(w.userId LIKE ? OR CONCAT(u.firstName, ' ', u.lastName) LIKE ? OR w.message LIKE ?)"
    );
    params.push(like, like, like);
  }

  const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

  return { whereClause, params };
}

async function listWarnings(filters = {}) {
  const { whereClause, params } = buildWarningFilters(filters);

  const [rows] = await pool.execute(
    `
      ${BASE_SELECT}
      ${whereClause}
      ORDER BY w.workDate DESC, w.createdDate DESC, w.id DESC
      LIMIT 1000
    `,
    params
  );

  return rows;
}

/**
 * Ringkasan jumlah warning untuk kartu KPI di halaman admin.
 * Filter sama dengan `listWarnings` (tetap konsisten dengan tabel yang tampil).
 */
async function getWarningSummary(filters = {}) {
  const { whereClause, params } = buildWarningFilters(filters);

  const [rows] = await pool.execute(
    `
      SELECT
        COUNT(*) AS total,
        SUM(CASE WHEN w.isRead = 1 THEN 1 ELSE 0 END) AS readCount,
        SUM(CASE WHEN w.isRead = 0 THEN 1 ELSE 0 END) AS unreadCount,
        SUM(CASE WHEN w.warningType = 1 THEN 1 ELSE 0 END) AS type1,
        SUM(CASE WHEN w.warningType = 2 THEN 1 ELSE 0 END) AS type2,
        SUM(CASE WHEN w.warningType = 3 THEN 1 ELSE 0 END) AS type3,
        SUM(CASE WHEN w.warningType = 4 THEN 1 ELSE 0 END) AS type4
      FROM attendance_warning w
      LEFT JOIN user u ON u.id = w.userId
      ${whereClause}
    `,
    params
  );

  const row = rows[0] || {};

  return {
    total: Number(row.total || 0),
    read: Number(row.readCount || 0),
    unread: Number(row.unreadCount || 0),
    // Nama field mengikuti label warningType (1..4) agar enak dibaca UI.
    notCheckedIn: Number(row.type1 || 0),
    late: Number(row.type2 || 0),
    notCheckedOut: Number(row.type3 || 0),
    insufficientHours: Number(row.type4 || 0),
  };
}

async function getWarningDetail(id) {
  const parsedId = parseId(id, 'attendance warning id');
  const [rows] = await pool.execute(
    `
      ${BASE_SELECT}
      WHERE w.id = ?
      LIMIT 1
    `,
    [parsedId]
  );

  if (!rows[0]) {
    throw httpError(404, 'Attendance warning not found');
  }

  return rows[0];
}

/**
 * Cari baris lain dengan `(userId, workDate, warningType)` yang sama (selain `excludeId`).
 * Dipakai supaya duplikat dibalas `409` dengan pesan jelas, bukan `ER_DUP_ENTRY` dari MySQL.
 */
async function findWarning(userId, workDate, warningType, excludeId = null) {
  const params = [userId, workDate, warningType];
  let extra = '';

  if (excludeId !== null) {
    extra = ' AND id <> ?';
    params.push(excludeId);
  }

  const [rows] = await pool.execute(
    `SELECT * FROM attendance_warning WHERE userId = ? AND workDate = ? AND warningType = ?${extra} LIMIT 1`,
    params
  );

  return rows[0] || null;
}

/**
 * Buat satu warning (dipakai app mobile / scheduler nanti).
 * `isRead` selalu 0 dan `readDate` NULL saat dibuat.
 */
async function createWarning(payload = {}) {
  const userId = requireText(payload.userId, 'userId', 250);
  const workDate = normalizeDate(payload.workDate, 'workDate', { required: true });
  const warningType = normalizeWarningType(payload.warningType, { defaultValue: 1 });
  const message = optionalText(payload.message, 'message', 500);

  // Pastikan user benar-benar ada supaya error untuk app mobile lebih jelas.
  const [userRows] = await pool.execute(
    'SELECT id FROM user WHERE id = ? LIMIT 1',
    [userId]
  );

  if (!userRows[0]) {
    throw httpError(404, `User '${userId}' not found`);
  }

  const existing = await findWarning(userId, workDate, warningType);

  if (existing) {
    throw httpError(
      409,
      `Warning type ${warningType} for user '${userId}' on '${workDate}' already exists`
    );
  }

  const [result] = await pool.execute(
    `
      INSERT INTO attendance_warning (userId, workDate, warningType, message, isRead, createdDate, readDate)
      VALUES (?, ?, ?, ?, 0, NOW(), NULL)
    `,
    [userId, workDate, warningType, message]
  );

  return getWarningDetail(result.insertId);
}

/**
 * Tandai warning sudah dibaca (`isRead = 1`, `readDate = NOW()`).
 * Idempoten: bila sudah dibaca, `readDate` lama tidak ditimpa.
 */
async function markWarningRead(id) {
  const parsedId = parseId(id, 'attendance warning id');
  const current = await getWarningDetail(parsedId);

  if (Number(current.isRead) === 1) {
    return current;
  }

  await pool.execute(
    `
      UPDATE attendance_warning
      SET isRead = 1, readDate = NOW()
      WHERE id = ?
    `,
    [parsedId]
  );

  return getWarningDetail(parsedId);
}

module.exports = {
  listWarnings,
  getWarningSummary,
  getWarningDetail,
  createWarning,
  markWarningRead,
};
