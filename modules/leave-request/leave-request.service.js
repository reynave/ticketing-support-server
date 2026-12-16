const { pool } = require('../../config/db');
const {
  httpError,
  parseId,
  toText,
  optionalText,
  normalizeDate,
  normalizeInt,
  normalizeFlag,
} = require('../../helpers/attendanceMaster');

/**
 * Modul leave request (tabel `leave_request`).
 *
 * Catatan penamaan tabel di DB dev: `leave_request`, `leave_request_day`, `leave_type`
 * (snake_case). Dump `AI-AGENT/master-table.sql` masih memakai nama lama
 * `leaverequest` / `leaverequestday` / `leavetype` — jangan tertukar.
 *
 * `leave_request` **tidak punya kolom `presence`** → tidak ada soft delete di sini.
 * Kolom `status` adalah status pengajuan: 1=pending, 2=disetujui, 3=ditolak, 4=dibatalkan.
 */

const BASE_SELECT = `
  SELECT
    lr.id,
    lr.userId,
    CONCAT(u.firstName, ' ', u.lastName) AS userName,
    u.email AS userEmail,
    u.division AS userDivision,
    u.position AS userPosition,
    lr.leaveTypeId,
    lt.code AS leaveTypeCode,
    lt.name AS leaveTypeName,
    lr.dateFrom,
    lr.dateTo,
    lr.totalDays,
    lr.reason,
    lr.attachment,
    lr.status,
    lr.requestDate,
    lr.approvedBy,
    CONCAT(ap.firstName, ' ', ap.lastName) AS approverName,
    lr.approvedDate,
    lr.approvalNote,
    lr.inputDate,
    lr.inputBy,
    lr.updateDate,
    lr.updateBy
  FROM leave_request lr
  LEFT JOIN user u ON u.id = lr.userId
  LEFT JOIN user ap ON ap.id = lr.approvedBy
  LEFT JOIN leave_type lt ON lt.id = lr.leaveTypeId
`;

/**
 * Daftar pengajuan cuti/izin.
 * Filter tanggal bersifat **overlap**: `dateFrom`/`dateTo` adalah rentang yang dicari,
 * jadi pengajuan yang periodenya bersinggungan dengan rentang tersebut ikut tampil.
 */
async function listLeaveRequests(filters = {}) {
  const conditions = [];
  const params = [];

  const userId = toText(filters.userId);
  if (userId) {
    conditions.push('lr.userId = ?');
    params.push(userId);
  }

  const status = toText(filters.status);
  if (status) {
    conditions.push('lr.status = ?');
    params.push(normalizeInt(status, 'status', { min: 1, max: 4 }));
  }

  // `excludeStatus` dipakai halaman riwayat (absen-admin): semua pengajuan yang
  // **sudah diproses** (status != 1). Tetap divalidasi 1–4 seperti `status`.
  const excludeStatus = toText(filters.excludeStatus);
  if (excludeStatus) {
    conditions.push('lr.status <> ?');
    params.push(normalizeInt(excludeStatus, 'excludeStatus', { min: 1, max: 4 }));
  }

  const leaveTypeId = toText(filters.leaveTypeId);
  if (leaveTypeId) {
    conditions.push('lr.leaveTypeId = ?');
    params.push(parseId(leaveTypeId, 'leaveTypeId'));
  }

  const dateFrom = normalizeDate(filters.dateFrom, 'dateFrom');
  if (dateFrom) {
    conditions.push('lr.dateTo >= ?');
    params.push(dateFrom);
  }

  const dateTo = normalizeDate(filters.dateTo, 'dateTo');
  if (dateTo) {
    conditions.push('lr.dateFrom <= ?');
    params.push(dateTo);
  }

  const keyword = toText(filters.keyword);
  if (keyword) {
    const like = `%${keyword}%`;
    conditions.push(
      '(lr.userId LIKE ? OR CONCAT(u.firstName, " ", u.lastName) LIKE ? OR lt.name LIKE ? OR lt.code LIKE ? OR lr.reason LIKE ?)'
    );
    params.push(like, like, like, like, like);
  }

  const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

  const [rows] = await pool.execute(
    `
      ${BASE_SELECT}
      ${whereClause}
      ORDER BY lr.dateFrom DESC, lr.id DESC
      LIMIT 1000
    `,
    params
  );

  return rows;
}

async function getLeaveRequestDetail(id) {
  const parsedId = parseId(id, 'leave request id');

  const [rows] = await pool.execute(
    `
      ${BASE_SELECT}
      WHERE lr.id = ?
      LIMIT 1
    `,
    [parsedId]
  );

  if (!rows[0]) {
    throw httpError(404, 'Leave request not found');
  }

  // Rincian hari (1.0 = sehari, 0.5 = setengah hari) — dipakai panel detail di UI.
  const [days] = await pool.execute(
    `
      SELECT id, requestId, userId, leaveDate, dayValue
      FROM leave_request_day
      WHERE requestId = ?
      ORDER BY leaveDate ASC, id ASC
    `,
    [parsedId]
  );

  return { ...rows[0], days };
}

/** Lookup jenis cuti untuk dropdown filter (`leave_type`). */
async function listLeaveTypes(filters = {}) {
  const conditions = [];
  const params = [];

  const status = toText(filters.status);
  if (status) {
    conditions.push('lt.status = ?');
    params.push(normalizeFlag(status, 'status', 1));
  }

  const keyword = toText(filters.keyword);
  if (keyword) {
    const like = `%${keyword}%`;
    conditions.push('(lt.code LIKE ? OR lt.name LIKE ?)');
    params.push(like, like);
  }

  const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

  const [rows] = await pool.execute(
    `
      SELECT
        lt.id,
        lt.code,
        lt.name,
        lt.deductBalance,
        lt.isPaid,
        lt.requireAttachment,
        lt.allowHalfDay,
        lt.minNoticeDays,
        lt.sortOrder,
        lt.status
      FROM leave_type lt
      ${whereClause}
      ORDER BY lt.sortOrder ASC, lt.id ASC
    `,
    params
  );

  return rows;
}

/** Status pengajuan pada kolom `leave_request.status`. */
const LEAVE_STATUS = {
  PENDING: 1,
  APPROVED: 2,
  REJECTED: 3,
  CANCELLED: 4,
};

const LEAVE_STATUS_LABEL = {
  [LEAVE_STATUS.PENDING]: 'pending',
  [LEAVE_STATUS.APPROVED]: 'approved',
  [LEAVE_STATUS.REJECTED]: 'rejected',
  [LEAVE_STATUS.CANCELLED]: 'cancelled',
};

/** Aksi approver yang didukung + status tujuan. */
const APPROVAL_ACTIONS = {
  approve: { status: LEAVE_STATUS.APPROVED, label: 'approved' },
  reject: { status: LEAVE_STATUS.REJECTED, label: 'rejected' },
};

/**
 * Approve/reject satu pengajuan yang masih **pending**.
 *
 * Yang diubah hanya `leave_request`: `status`, `approvedBy` (= actor dari token),
 * `approvedDate` (= NOW(), dipakai untuk approve **dan** reject sebagai tanggal
 * keputusan), `approvalNote` (catatan approver), `updateDate`, `updateBy`.
 *
 * ⚠️ Saldo cuti (`leave_balance_ledger`) **tidak** disentuh modul ini — modul saldo
 * belum ada. Bila nanti ditambahkan, ledger harus diisi di transaksi yang sama.
 */
async function decideLeaveRequest(id, action, payload = {}, actorId = '1') {
  const config = APPROVAL_ACTIONS[toText(action).toLowerCase()];

  if (!config) {
    throw httpError(400, 'Unsupported approval action');
  }

  const parsedId = parseId(id, 'leave request id');
  const note = optionalText(payload.note ?? payload.approvalNote, 'note', 500);
  const current = await getLeaveRequestDetail(parsedId);

  if (Number(current.status) !== LEAVE_STATUS.PENDING) {
    const label = LEAVE_STATUS_LABEL[Number(current.status)] || 'processed';
    throw httpError(400, `Leave request #${parsedId} is already ${label}`);
  }

  const [result] = await pool.execute(
    `
      UPDATE leave_request
      SET status = ?, approvedBy = ?, approvedDate = NOW(), approvalNote = ?,
          updateDate = NOW(), updateBy = ?
      WHERE id = ? AND status = ?
    `,
    [config.status, actorId, note, actorId, parsedId, LEAVE_STATUS.PENDING]
  );

  // Guard race condition: pengajuan bisa diproses user lain di antara SELECT & UPDATE.
  if (!result.affectedRows) {
    throw httpError(409, `Leave request #${parsedId} has already been processed`);
  }

  return getLeaveRequestDetail(parsedId);
}

module.exports = {
  listLeaveRequests,
  getLeaveRequestDetail,
  listLeaveTypes,
  decideLeaveRequest,
};

