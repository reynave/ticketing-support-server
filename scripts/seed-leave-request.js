/**
 * Seed data dummy `leave_request` + `leave_request_day` untuk demo UI Leave Request
 * (`frontEnd/absen-admin` → `/leave/request`).
 *
 * Jalankan dari folder `server`: `npm run seed:leave`
 *
 * Marker data dummy: kolom `inputBy` / `updateBy` = 'SEED-DUMMY'. Script menghapus data
 * dummy lama (berdasarkan marker) lalu mengisi ulang, jadi aman dijalankan berulang.
 * Bersihkan manual bila perlu:
 *   DELETE FROM leave_request_day WHERE requestId IN
 *     (SELECT id FROM leave_request WHERE inputBy = 'SEED-DUMMY');
 *   DELETE FROM leave_request WHERE inputBy = 'SEED-DUMMY';
 */
require('dotenv').config();

const { pool } = require('../config/db');
const leaveRequestService = require('../modules/leave-request/leave-request.service');

const MARKER = 'SEED-DUMMY';
const APPROVER_EDO = 'USR-088FDE72'; // Edo Suhendra — Director
const APPROVER_RAHMAT = 'USR-C0A58576'; // Rahmat Muharam — IT Manager
const APPROVER_ANDREAS = 'USR-7B115AB4'; // Andreas Purjanto — Project Manager

/** Satu objek = satu baris `leave_request` + daftar `leave_request_day`. */
const REQUESTS = [
  {
    userId: 'USR-2D67873A', // Riska Safitri
    leaveTypeId: 1, // ANNUAL
    reason: 'Year-end family holiday in Bali.',
    attachment: '',
    status: 1, // pending
    requestDate: '2026-12-05 09:12:00',
    days: [
      { leaveDate: '2026-12-21', dayValue: 1.0 },
      { leaveDate: '2026-12-22', dayValue: 1.0 },
      { leaveDate: '2026-12-23', dayValue: 1.0 },
    ],
  },
  {
    userId: 'USR-29FA6F6D', // Jefri Napitupulu
    leaveTypeId: 2, // SICK (wajib lampiran)
    reason: 'Dengue fever, doctor advised 1 day rest.',
    attachment: 'http://localhost:3000/uploads/leave/surat-dokter-jefri.pdf',
    status: 2, // approved
    requestDate: '2026-12-10 07:45:00',
    approvedBy: APPROVER_EDO,
    approvedDate: '2026-12-10 08:15:00',
    approvalNote: 'Approved — get well soon.',
    days: [{ leaveDate: '2026-12-11', dayValue: 1.0 }],
  },
  {
    userId: 'USR-41162CA3', // Naily Pribawa
    leaveTypeId: 3, // PERMIT (boleh setengah hari)
    reason: 'Half day: renew passport at immigration office.',
    attachment: '',
    status: 2,
    requestDate: '2026-12-08 16:30:00',
    approvedBy: APPROVER_RAHMAT,
    approvedDate: '2026-12-09 10:40:00',
    approvalNote: 'Approved (half day).',
    days: [{ leaveDate: '2026-12-14', dayValue: 0.5 }],
  },
  {
    userId: 'USR-71FB49CA', // Bima Seno
    leaveTypeId: 4, // UNPAID
    reason: 'Personal matter, no remaining annual leave balance.',
    attachment: '',
    status: 3, // rejected
    requestDate: '2026-11-18 13:05:00',
    approvedBy: APPROVER_RAHMAT,
    approvedDate: '2026-11-19 09:25:00',
    approvalNote: 'Rejected — peak delivery week, please reschedule.',
    days: [
      { leaveDate: '2026-11-24', dayValue: 1.0 },
      { leaveDate: '2026-11-25', dayValue: 1.0 },
      { leaveDate: '2026-11-26', dayValue: 1.0 },
    ],
  },
  {
    userId: 'USR-D75CD0F1', // Dini Azzahra
    leaveTypeId: 5, // SPECIAL
    reason: 'Sister wedding ceremony out of town.',
    attachment: 'http://localhost:3000/uploads/leave/undangan-pernikahan.pdf',
    status: 1, // pending
    requestDate: '2026-12-08 14:05:00',
    days: [
      { leaveDate: '2027-01-06', dayValue: 1.0 },
      { leaveDate: '2027-01-07', dayValue: 1.0 },
      { leaveDate: '2027-01-08', dayValue: 1.0 },
    ],
  },
  {
    userId: 'USR-CF53FDA6', // Indah Putri Ratana
    leaveTypeId: 1, // ANNUAL
    reason: 'New year holiday with family.',
    attachment: '',
    status: 2,
    requestDate: '2026-12-01 08:20:00',
    approvedBy: APPROVER_ANDREAS,
    approvedDate: '2026-12-02 09:00:00',
    approvalNote: 'Approved — enjoy the holiday.',
    days: [
      { leaveDate: '2026-12-28', dayValue: 1.0 },
      { leaveDate: '2026-12-29', dayValue: 1.0 },
      { leaveDate: '2026-12-30', dayValue: 1.0 },
      { leaveDate: '2026-12-31', dayValue: 1.0 },
    ],
  },
  {
    userId: 'USR-E3FA8A75', // Ifan Firmansyah
    leaveTypeId: 2, // SICK
    reason: 'Fever and flu, initially planned 2 days.',
    attachment: 'http://localhost:3000/uploads/leave/surat-dokter-ifan.pdf',
    status: 4, // cancelled
    requestDate: '2026-12-01 19:10:00',
    approvedBy: APPROVER_EDO,
    approvedDate: '2026-12-02 08:05:00',
    approvalNote: 'Cancelled by employee — recovered early.',
    days: [
      { leaveDate: '2026-12-03', dayValue: 1.0 },
      { leaveDate: '2026-12-04', dayValue: 1.0 },
    ],
  },
  {
    userId: 'USR-F89F0289', // Dany Nugraha
    leaveTypeId: 1, // ANNUAL
    reason: 'Annual leave (already approved by IT Manager).',
    attachment: '',
    status: 2,
    requestDate: '2026-10-01 10:15:00',
    approvedBy: APPROVER_RAHMAT,
    approvedDate: '2026-10-05 11:20:00',
    approvalNote: 'Approved.',
    days: [
      { leaveDate: '2026-10-12', dayValue: 1.0 },
      { leaveDate: '2026-10-13', dayValue: 1.0 },
      { leaveDate: '2026-10-14', dayValue: 1.0 },
      { leaveDate: '2026-10-15', dayValue: 1.0 },
      { leaveDate: '2026-10-16', dayValue: 1.0 },
    ],
  },
  {
    userId: 'USR-BDB9333A', // Sarah Aulia Utami
    leaveTypeId: 3, // PERMIT
    reason: 'Attend campus thesis defense (1 day).',
    attachment: '',
    status: 1, // pending
    requestDate: '2026-12-09 11:45:00',
    days: [{ leaveDate: '2026-12-17', dayValue: 1.0 }],
  },
  {
    userId: 'USR-58751EA8', // Nina Ginting
    leaveTypeId: 1, // ANNUAL
    reason: 'Half day for medical check-up, then full day for recovery.',
    attachment: '',
    status: 2,
    requestDate: '2026-11-30 09:05:00',
    approvedBy: APPROVER_RAHMAT,
    approvedDate: '2026-12-01 08:30:00',
    approvalNote: 'Approved (1.5 day total).',
    days: [
      { leaveDate: '2026-12-07', dayValue: 0.5 },
      { leaveDate: '2026-12-08', dayValue: 1.0 },
    ],
  },
];

/** Hapus data dummy lama berdasarkan marker (supaya script bisa dijalankan berulang). */
async function cleanup(connection) {
  const [dummy] = await connection.execute('SELECT id FROM leave_request WHERE inputBy = ?', [MARKER]);
  const ids = dummy.map((row) => row.id);

  if (!ids.length) {
    console.log('Tidak ada data dummy sebelumnya.');
    return 0;
  }

  const placeholders = ids.map(() => '?').join(', ');
  await connection.execute(`DELETE FROM leave_request_day WHERE requestId IN (${placeholders})`, ids);
  await connection.execute(`DELETE FROM leave_request WHERE id IN (${placeholders})`, ids);
  console.log(`Data dummy lama dihapus: ${ids.length} request (id ${ids.join(', ')}).`);
  return ids.length;
}

async function seed() {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    await cleanup(connection);

    const inserted = [];

    for (const item of REQUESTS) {
      const totalDays = item.days.reduce((sum, day) => sum + day.dayValue, 0);
      const leaveDates = item.days.map((day) => day.leaveDate).sort();
      const dateFrom = leaveDates[0];
      const dateTo = leaveDates[leaveDates.length - 1];

      const [result] = await connection.execute(
        `INSERT INTO leave_request
           (userId, leaveTypeId, dateFrom, dateTo, totalDays, reason, attachment, status,
            requestDate, approvedBy, approvedDate, approvalNote,
            inputDate, inputBy, updateDate, updateBy)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          item.userId,
          item.leaveTypeId,
          dateFrom,
          dateTo,
          totalDays,
          item.reason,
          item.attachment,
          item.status,
          item.requestDate,
          item.approvedBy || '',
          item.approvedDate || null,
          item.approvalNote || '',
          item.requestDate,
          MARKER,
          item.approvedDate || item.requestDate,
          MARKER,
        ]
      );

      const requestId = result.insertId;

      for (const day of item.days) {
        await connection.execute(
          'INSERT INTO leave_request_day (requestId, userId, leaveDate, dayValue) VALUES (?, ?, ?, ?)',
          [requestId, item.userId, day.leaveDate, day.dayValue]
        );
      }

      inserted.push({ id: requestId, userId: item.userId, status: item.status, totalDays, dateFrom, dateTo });
    }

    await connection.commit();
    console.log(
      `\nBerhasil insert ${inserted.length} leave request + ${REQUESTS.reduce((n, r) => n + r.days.length, 0)} hari.`
    );
    inserted.forEach((row) =>
      console.log(
        `  #${row.id} ${row.userId} status=${row.status} ${row.dateFrom}..${row.dateTo} total=${row.totalDays}`
      )
    );
  } catch (err) {
    await connection.rollback();
    throw err;
  } finally {
    connection.release();
  }
}

/** Verifikasi lewat service yang dipakai API (bukan query mentah). */
async function verify() {
  const rows = await leaveRequestService.listLeaveRequests();
  console.log(`\n=== service.listLeaveRequests() → ${rows.length} baris ===`);
  rows.forEach((row) => {
    console.log(
      `  #${row.id} ${row.userName} | ${row.leaveTypeCode} | ${row.dateFrom}..${row.dateTo} | ` +
        `${row.totalDays} hari | status=${row.status} | approver=${row.approverName || '-'}`
    );
  });

  if (rows.length) {
    const detail = await leaveRequestService.getLeaveRequestDetail(rows[0].id);
    console.log(`\n=== Detail #${detail.id} (${detail.userName}) → ${detail.days.length} hari ===`);
    detail.days.forEach((day) => console.log(`  ${day.leaveDate} = ${day.dayValue}`));
  }

  const types = await leaveRequestService.listLeaveTypes({ status: 1 });
  console.log(`\n=== Lookup leave type aktif → ${types.length} ===`);
  console.log(types.map((t) => `${t.id}:${t.code}`).join(', '));

  const byStatus = rows.reduce((acc, row) => {
    acc[row.status] = (acc[row.status] || 0) + 1;
    return acc;
  }, {});
  console.log('\n=== Jumlah per status ===');
  console.log(JSON.stringify(byStatus));
}

(async () => {
  try {
    await seed();
    await verify();
  } catch (err) {
    console.error('ERROR:', err.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
})();


