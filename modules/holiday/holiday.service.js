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

// Tabel `holiday` TIDAK punya kolom `presence` → DELETE = hard delete.
// `holidayDate` UNIQUE (`uqHolidayDate`) → tanggal duplikat ditolak `409`.
const BASE_SELECT = 'SELECT * FROM holiday';

// dayType: 1=libur nasional, 2=cuti bersama, 3=libur perusahaan,
// 4=hari kerja khusus (masuk di akhir pekan).
function normalizeDayType(value, options = {}) {
  const { required = false, defaultValue = 1 } = options;

  return normalizeInt(value, 'dayType', {
    required,
    min: 1,
    max: 4,
    defaultValue,
  });
}

async function listHolidays(filters = {}) {
  const conditions = [];
  const params = [];

  if (filters.status !== undefined && String(filters.status).trim() !== '') {
    conditions.push('status = ?');
    params.push(normalizeFlag(filters.status, 'status', 1));
  }

  if (filters.dayType !== undefined && String(filters.dayType).trim() !== '') {
    conditions.push('dayType = ?');
    params.push(normalizeDayType(filters.dayType, { required: true }));
  }

  if (filters.deductLeave !== undefined && String(filters.deductLeave).trim() !== '') {
    conditions.push('deductLeave = ?');
    params.push(normalizeFlag(filters.deductLeave, 'deductLeave', 0));
  }

  if (filters.year !== undefined && String(filters.year).trim() !== '') {
    const year = String(filters.year).trim();

    if (!/^\d{4}$/.test(year)) {
      throw httpError(400, 'Field year must be 4 digits (example: 2026)');
    }

    conditions.push('holidayDate LIKE ?');
    params.push(`${year}-%`);
  }

  if (filters.keyword && String(filters.keyword).trim() !== '') {
    const keyword = `%${String(filters.keyword).trim()}%`;
    conditions.push('(name LIKE ? OR note LIKE ?)');
    params.push(keyword, keyword);
  }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

  const [rows] = await pool.execute(
    `
      ${BASE_SELECT}
      ${where}
      ORDER BY holidayDate ASC, id ASC
    `,
    params
  );

  return rows;
}

async function getHolidayDetail(id) {
  const parsedId = parseId(id, 'holiday id');
  const [rows] = await pool.execute(
    `
      ${BASE_SELECT}
      WHERE id = ?
      LIMIT 1
    `,
    [parsedId]
  );

  if (!rows[0]) {
    throw httpError(404, 'Holiday not found');
  }

  return rows[0];
}

/**
 * Cari baris lain dengan `holidayDate` yang sama (selain `excludeId`).
 * Dipakai sebelum insert/update supaya duplikat dibalas `409` dengan pesan jelas,
 * bukan error `ER_DUP_ENTRY` dari MySQL.
 */
async function findHolidayByDate(holidayDate, excludeId = null) {
  const params = [holidayDate];
  let extra = '';

  if (excludeId !== null) {
    extra = ' AND id <> ?';
    params.push(excludeId);
  }

  const [rows] = await pool.execute(
    `SELECT * FROM holiday WHERE holidayDate = ?${extra} LIMIT 1`,
    params
  );

  return rows[0] || null;
}

async function createHoliday(payload = {}, actorId = '1') {
  const holidayDate = normalizeDate(payload.holidayDate, 'holidayDate', { required: true });
  const name = requireText(payload.name, 'name', 250);
  const dayType = normalizeDayType(payload.dayType, { defaultValue: 1 });
  const deductLeave = normalizeFlag(payload.deductLeave, 'deductLeave', 0);
  const note = optionalText(payload.note, 'note', 500);
  const status = normalizeFlag(payload.status, 'status', 1);

  const existing = await findHolidayByDate(holidayDate);

  if (existing) {
    throw httpError(409, `Holiday on '${holidayDate}' already exists`);
  }

  const [result] = await pool.execute(
    `
      INSERT INTO holiday (
        holidayDate, name, dayType, deductLeave, note, status,
        inputDate, inputBy, updateDate, updateBy
      )
      VALUES (?, ?, ?, ?, ?, ?, NOW(), ?, NOW(), ?)
    `,
    [holidayDate, name, dayType, deductLeave, note, status, actorId, actorId]
  );

  return getHolidayDetail(result.insertId);
}

async function updateHoliday(id, payload = {}, actorId = '1') {
  const parsedId = parseId(id, 'holiday id');
  const current = await getHolidayDetail(parsedId);

  const fields = [];
  const params = [];

  if (payload.holidayDate !== undefined) {
    const holidayDate = normalizeDate(payload.holidayDate, 'holidayDate', { required: true });
    const currentDate = String(current.holidayDate).slice(0, 10);

    if (holidayDate !== currentDate) {
      const existing = await findHolidayByDate(holidayDate, parsedId);

      if (existing) {
        throw httpError(409, `Holiday on '${holidayDate}' already exists`);
      }
    }

    fields.push('holidayDate = ?');
    params.push(holidayDate);
  }

  if (payload.name !== undefined) {
    fields.push('name = ?');
    params.push(requireText(payload.name, 'name', 250));
  }

  if (payload.dayType !== undefined) {
    fields.push('dayType = ?');
    params.push(normalizeDayType(payload.dayType, { required: true }));
  }

  if (payload.deductLeave !== undefined) {
    fields.push('deductLeave = ?');
    params.push(normalizeFlag(payload.deductLeave, 'deductLeave', 0));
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
      UPDATE holiday
      SET ${fields.join(', ')}, updateDate = NOW(), updateBy = ?
      WHERE id = ?
    `,
    params
  );

  return getHolidayDetail(parsedId);
}

async function deleteHoliday(id) {
  const parsedId = parseId(id, 'holiday id');
  await getHolidayDetail(parsedId);

  // Tabel tanpa `presence` → hapus permanen.
  await pool.execute('DELETE FROM holiday WHERE id = ?', [parsedId]);

  return { id: parsedId };
}

module.exports = {
  listHolidays,
  getHolidayDetail,
  createHoliday,
  updateHoliday,
  deleteHoliday,
};
