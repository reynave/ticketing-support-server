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
const leaveBalanceService = require('../leave-balance/leave-balance.service');

/**
 * Modul leave request (tabel `leave_request`).
 *
 * Catatan penamaan tabel di DB dev: `leave_request`, `leave_request_day`, `leave_type`
 * (snake_case). Dump `AI-AGENT/master-table.sql` masih memakai nama lama
 * `leaverequest` / `leaverequestday` / `leavetype` — jangan tertukar.
 *
 * `leave_request` **tidak punya kolom `presence`** → tidak ada soft delete di sini.
 * Kolom `status` adalah status pengajuan: 1=pending, 2=disetujui, 3=ditolak, 4=dibatalkan.
 *
 * Alur tulis:
 * - `POST /api/leave-request` (`createLeaveRequest`) — karyawan mengajukan cuti; backend
 *   menghitung hari kerja efektif (`totalDays` + `leave_request_day`), memvalidasi
 *   `minNoticeDays`/`requireAttachment`/`allowHalfDay` dan saldo cuti.
 * - `PUT /api/leave-request/:id/approve` — saat disetujui, bila `leave_type.deductBalance = 1`
 *   saldo dipotong lewat `leave_balance_ledger` (`entryType = 2`, `requestId` = id pengajuan)
 *   dalam transaksi yang sama dengan update status.
 *
 * Alur baca khusus: `GET /api/leave-request/quota-summary` (`getLeaveQuotaSummary`) —
 * jatah cuti user login = `user.annualLeave` − `SUM(leave_request_day.dayValue)` dengan
 * `archived = 0` (semua status pengajuan ikut dihitung).
 */

const LEAVE_DAY_VALUE_FULL = 1.0;
const LEAVE_DAY_VALUE_HALF = 0.5;

function pad2(value) {
  return String(value).padStart(2, '0');
}

function round1(value) {
  return Math.round((Number(value) || 0) * 10) / 10;
}

/** Tanggal lokal server dalam format `YYYY-MM-DD`. */
function todayLocalDate() {
  const now = new Date();
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

/** `YYYY-MM-DD` → `Date` UTC (aman dari pergeseran timezone). */
function parseDateOnly(text) {
  const [year, month, day] = String(text).split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

function formatUtcDate(date) {
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

function addDays(dateText, days) {
  const date = parseDateOnly(dateText);
  date.setUTCDate(date.getUTCDate() + days);
  return formatUtcDate(date);
}

/**
 * Susun rincian hari kerja efektif antara `dateFrom`..`dateTo`:
 * - Senin–Jumat = hari kerja, kecuali tercatat di `holiday` aktif (`status = 1`)
 *   dengan `dayType` 1/2/3 (libur nasional, cuti bersama, libur perusahaan).
 * - `dayType = 4` (hari kerja khusus) selalu dihitung hari kerja walau akhir pekan.
 * - `halfDayDate` (opsional) → hari tersebut bernilai 0.5, hari lain 1.0.
 */
async function buildLeaveDays(dateFrom, dateTo, halfDayDate, executor = pool) {
  const [holidays] = await executor.execute(
    `SELECT holidayDate, dayType
       FROM holiday
      WHERE status = 1 AND holidayDate BETWEEN ? AND ?`,
    [dateFrom, dateTo]
  );

  const holidayMap = new Map(
    holidays.map((row) => [String(row.holidayDate).slice(0, 10), Number(row.dayType)])
  );

  const days = [];
  const end = parseDateOnly(dateTo);

  for (
    let cursor = parseDateOnly(dateFrom);
    cursor.getTime() <= end.getTime();
    cursor.setUTCDate(cursor.getUTCDate() + 1)
  ) {
    const dateText = formatUtcDate(cursor);
    const dow = cursor.getUTCDay();
    const holidayType = holidayMap.get(dateText) || 0;
    const isSpecialWorkingDay = holidayType === 4;
    const isWeekday = dow >= 1 && dow <= 5;
    const isWorkingDay = isSpecialWorkingDay || (isWeekday && holidayType === 0);

    if (!isWorkingDay) {
      continue;
    }

    days.push({
      leaveDate: dateText,
      dayValue: dateText === halfDayDate ? LEAVE_DAY_VALUE_HALF : LEAVE_DAY_VALUE_FULL,
    });
  }

  return days;
}

/** Pengajuan lain milik user yang masih pending/approved dan tanggalnya beririsan. */
async function findOverlappingRequest(userId, dateFrom, dateTo, executor = pool) {
  const [rows] = await executor.execute(
    `SELECT id, status
       FROM leave_request
      WHERE userId = ? AND status IN (1, 2)
        AND dateFrom <= ? AND dateTo >= ?
      ORDER BY id DESC
      LIMIT 1`,
    [userId, dateTo, dateFrom]
  );

  return rows[0] || null;
}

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

/**
 * Ringkasan jatah cuti tahunan user login (dipakai kartu saldo di layar Leave History):
 *
 *   `remainingDays = user.annualLeave − SUM(leave_request_day.dayValue WHERE archived = 0)`
 *
 * - Sumber jatah: kolom `user.annualLeave` (NULL dianggap 0).
 * - Pemakaian: semua baris `leave_request_day` milik user dengan `archived = 0`, **semua status
 *   pengajuan** ikut dihitung (pending/approved/rejected/cancelled) selama barisnya belum
 *   diarsipkan.
 * - `userId` selalu dari token (`req.user.id`); user tidak ada → `404`.
 */
async function getLeaveQuotaSummary(userId) {
  const employeeId = toText(userId);

  if (!employeeId) {
    throw httpError(401, 'Unauthorized');
  }

  const [rows] = await pool.execute(
    `
      SELECT
        u.id,
        u.annualLeave,
        COALESCE((
          SELECT SUM(lrd.dayValue)
            FROM leave_request_day lrd
           WHERE lrd.userId = u.id AND lrd.archived = 0
        ), 0) AS usedDays
      FROM user u
      WHERE u.id = ?
      LIMIT 1
    `,
    [employeeId]
  );
  const row = rows[0];

  if (!row) {
    throw httpError(404, 'User not found');
  }

  const annualLeave = round1(row.annualLeave);
  const usedDays = round1(row.usedDays);

  return {
    userId: row.id,
    annualLeave,
    usedDays,
    remainingDays: round1(annualLeave - usedDays),
  };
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
 * Buat pengajuan cuti/izin baru untuk karyawan (`POST /api/leave-request`).
 *
 * Body: `{ leaveTypeId, dateFrom, dateTo, reason, attachment?, halfDayDate? }`.
 * - `userId` selalu dari token (`req.user.id`), bukan dari body.
 * - `totalDays` + baris `leave_request_day` dihitung backend dari hari kerja efektif
 *   (Senin–Jumat, kecuali `holiday` aktif; `dayType = 4` tetap dihitung masuk).
 * - Validasi: tanggal tidak di masa lalu, `minNoticeDays`, `requireAttachment`,
 *   `allowHalfDay`, tumpang tindih pengajuan pending/approved, dan sisa saldo cuti
 *   bila `leave_type.deductBalance = 1`.
 */
async function createLeaveRequest(payload = {}, userId, actorId = '1') {
  const employeeId = toText(userId);

  if (!employeeId) {
    throw httpError(401, 'Unauthorized');
  }

  const leaveTypeId = parseId(payload.leaveTypeId, 'leaveTypeId');
  const dateFrom = normalizeDate(payload.dateFrom, 'dateFrom', { required: true });
  const dateTo = normalizeDate(payload.dateTo, 'dateTo', { required: true });
  const reason = requireText(payload.reason, 'reason', 500);
  const attachment = optionalText(payload.attachment, 'attachment', 500);
  const halfDayDate = normalizeDate(payload.halfDayDate, 'halfDayDate');

  if (dateFrom > dateTo) {
    throw httpError(400, 'Field dateTo must be on or after dateFrom');
  }

  const today = todayLocalDate();

  if (dateFrom < today) {
    throw httpError(400, 'Field dateFrom cannot be in the past');
  }

  const [typeRows] = await pool.execute(
    'SELECT * FROM leave_type WHERE id = ? LIMIT 1',
    [leaveTypeId]
  );
  const leaveType = typeRows[0];

  if (!leaveType) {
    throw httpError(404, 'Leave type not found');
  }

  if (Number(leaveType.status) !== 1) {
    throw httpError(400, 'Leave type is inactive');
  }

  const minNoticeDays = Number(leaveType.minNoticeDays) || 0;

  if (minNoticeDays > 0 && dateFrom < addDays(today, minNoticeDays)) {
    throw httpError(
      400,
      `Leave request must be submitted at least ${minNoticeDays} day(s) before the start date`
    );
  }

  const requireAttachment = Number(leaveType.requireAttachment) === 1;

  if (requireAttachment && !attachment) {
    throw httpError(
      400,
      `Attachment is required for ${leaveType.name || 'this leave type'}`
    );
  }

  const allowHalfDay = Number(leaveType.allowHalfDay) === 1;

  if (halfDayDate && !allowHalfDay) {
    throw httpError(
      400,
      `Half day is not allowed for ${leaveType.name || 'this leave type'}`
    );
  }

  if (halfDayDate && (halfDayDate < dateFrom || halfDayDate > dateTo)) {
    throw httpError(400, 'Field halfDayDate must be within dateFrom and dateTo');
  }

  const days = await buildLeaveDays(dateFrom, dateTo, halfDayDate);

  if (!days.length) {
    throw httpError(400, 'No working day in the selected date range');
  }

  if (halfDayDate && !days.some((day) => day.leaveDate === halfDayDate)) {
    throw httpError(400, 'Field halfDayDate must be a working day');
  }

  const totalDays = round1(days.reduce((sum, day) => sum + day.dayValue, 0));

  const overlapping = await findOverlappingRequest(employeeId, dateFrom, dateTo);

  if (overlapping) {
    throw httpError(
      409,
      `Leave request #${overlapping.id} already covers this date range`
    );
  }

  const periodYear = Number(dateFrom.slice(0, 4));
  const deductBalance = Number(leaveType.deductBalance) === 1;

  if (deductBalance) {
    const balance = await leaveBalanceService.getBalanceItem(
      employeeId,
      leaveTypeId,
      periodYear
    );
    const remaining = balance ? Number(balance.remaining) : 0;

    if (totalDays > remaining) {
      throw httpError(
        400,
        `Insufficient leave balance. Remaining: ${remaining} day(s), requested: ${totalDays} day(s)`
      );
    }
  }

  const actor = toText(actorId) || employeeId;
  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    const [result] = await connection.execute(
      `
        INSERT INTO leave_request (
          userId, leaveTypeId, dateFrom, dateTo, totalDays, reason, attachment, status,
          requestDate, inputDate, inputBy, updateDate, updateBy
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW(), ?, NOW(), ?)
      `,
      [
        employeeId,
        leaveTypeId,
        dateFrom,
        dateTo,
        totalDays,
        reason,
        attachment,
        LEAVE_STATUS.PENDING,
        actor,
        actor,
      ]
    );

    const requestId = result.insertId;

    for (const day of days) {
      await connection.execute(
        `
          INSERT INTO leave_request_day (requestId, userId, leaveDate, dayValue)
          VALUES (?, ?, ?, ?)
        `,
        [requestId, employeeId, day.leaveDate, day.dayValue]
      );
    }

    await connection.commit();

    return getLeaveRequestDetail(requestId);
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

/**
 * Approve/reject satu pengajuan yang masih **pending**.
 *
 * Yang diubah pada `leave_request`: `status`, `approvedBy` (= actor dari token),
 * `approvedDate` (= NOW(), dipakai untuk approve **dan** reject sebagai tanggal
 * keputusan), `approvalNote` (catatan approver), `updateDate`, `updateBy`.
 *
 * Saat **approve** dan `leave_type.deductBalance = 1`: saldo cuti dipotong lewat
 * `leave_balance_ledger` (`entryType = 2`, `requestId` = id pengajuan) dalam
 * transaksi yang sama. Saldo dicek ulang sebelum potong → `400` bila tidak cukup;
 * sudah ada baris `entryType = 2` untuk `requestId` yang sama → tidak insert ulang.
 */
async function decideLeaveRequest(id, action, payload = {}, actorId = '1') {
  const config = APPROVAL_ACTIONS[toText(action).toLowerCase()];

  if (!config) {
    throw httpError(400, 'Unsupported approval action');
  }

  const parsedId = parseId(id, 'leave request id');
  const note = optionalText(payload.note ?? payload.approvalNote, 'note', 500);
  const actor = toText(actorId) || '1';

  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    const [rows] = await connection.execute(
      `
        SELECT
          lr.id, lr.userId, lr.leaveTypeId, lr.dateFrom, lr.totalDays, lr.status,
          lt.deductBalance, lt.name AS leaveTypeName
        FROM leave_request lr
        LEFT JOIN leave_type lt ON lt.id = lr.leaveTypeId
        WHERE lr.id = ?
        FOR UPDATE
      `,
      [parsedId]
    );
    const current = rows[0];

    if (!current) {
      throw httpError(404, 'Leave request not found');
    }

    if (Number(current.status) !== LEAVE_STATUS.PENDING) {
      const label = LEAVE_STATUS_LABEL[Number(current.status)] || 'processed';
      throw httpError(400, `Leave request #${parsedId} is already ${label}`);
    }

    const isApprove = config.status === LEAVE_STATUS.APPROVED;
    const totalDays = Number(current.totalDays) || 0;
    const deductBalance = Number(current.deductBalance) === 1;

    if (isApprove && deductBalance && totalDays > 0) {
      const periodYear = Number(String(current.dateFrom).slice(0, 4));
      const balance = await leaveBalanceService.getBalanceItem(
        current.userId,
        current.leaveTypeId,
        periodYear,
        connection
      );
      const remaining = balance ? Number(balance.remaining) : 0;

      if (totalDays > remaining) {
        throw httpError(
          400,
          `Insufficient leave balance for ${current.leaveTypeName || 'this leave type'}. Remaining: ${remaining} day(s), requested: ${totalDays} day(s)`
        );
      }

      const [existing] = await connection.execute(
        `SELECT id FROM leave_balance_ledger WHERE requestId = ? AND entryType = 2 LIMIT 1`,
        [parsedId]
      );

      if (!existing.length) {
        await connection.execute(
          `
            INSERT INTO leave_balance_ledger (
              userId, leaveTypeId, periodYear, entryDate, entryType, amount,
              expireDate, requestId, note, inputDate, inputBy
            )
            VALUES (?, ?, ?, CURDATE(), 2, ?, NULL, ?, ?, NOW(), ?)
          `,
          [
            current.userId,
            current.leaveTypeId,
            periodYear,
            totalDays,
            parsedId,
            `Leave request #${parsedId} approved`,
            actor,
          ]
        );
      }
    }

    const [result] = await connection.execute(
      `
        UPDATE leave_request
        SET status = ?, approvedBy = ?, approvedDate = NOW(), approvalNote = ?,
            updateDate = NOW(), updateBy = ?
        WHERE id = ? AND status = ?
      `,
      [config.status, actor, note, actor, parsedId, LEAVE_STATUS.PENDING]
    );

    // Guard race condition: pengajuan bisa diproses user lain di antara SELECT & UPDATE.
    if (!result.affectedRows) {
      throw httpError(409, `Leave request #${parsedId} has already been processed`);
    }

    await connection.commit();

    return getLeaveRequestDetail(parsedId);
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

module.exports = {
  listLeaveRequests,
  getLeaveRequestDetail,
  getLeaveQuotaSummary,
  listLeaveTypes,
  createLeaveRequest,
  decideLeaveRequest,
};

