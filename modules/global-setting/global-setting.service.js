const { pool } = require('../../config/db');
const { httpError, parseId, toText, optionalText } = require('../../helpers/attendanceMaster');

/**
 * Master data `global_setting` — hanya blok id 7000 s/d 7999
 * (setting aplikasi & absensi: start/close hour, cutoff periode, reminder, kuota cuti).
 *
 * Aturan modul ini (permintaan produk):
 * - **Hanya update** — tidak ada create/delete, sehingga route hanya GET & PUT.
 *   `id` di luar rentang 7000–7999 diperlakukan sebagai data yang tidak ada (`404`).
 * - `name` adalah kunci pembacaan konfigurasi di kode (mis. `attCutoffStartDay`,
 *   `attRemindCheckInMinutes`), jadi yang boleh diubah hanya `value` dan `note`.
 */
const MIN_ID = 7000;
const MAX_ID = 8000; // eksklusif → id 7000 s/d 7999

const BASE_SELECT = `
  SELECT g.id, g.name, g.value, g.note,
         g.inputDate, g.inputBy, g.updateDate, g.updateBy
  FROM global_setting g
`;

function assertInRange(id) {
  if (id < MIN_ID || id >= MAX_ID) {
    // 404 (bukan 403): baris di luar blok dianggap tidak tersedia di modul ini.
    throw httpError(404, 'Global setting not found');
  }

  return id;
}

/**
 * Kolom `updateBy` bertipe `smallint`, sedangkan `req.user.id` bertipe string (`USR-...`).
 * Nilai non-numerik jatuh ke `1` (pola sama dengan `modules/master/master.service.js`).
 */
function normalizeActor(actorId) {
  const parsed = Number(actorId);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 1;
}

async function listGlobalSettings(filters = {}) {
  const conditions = ['g.id >= ?', 'g.id < ?'];
  const params = [MIN_ID, MAX_ID];

  if (filters.keyword && String(filters.keyword).trim() !== '') {
    const keyword = `%${String(filters.keyword).trim()}%`;
    conditions.push('(g.name LIKE ? OR g.note LIKE ?)');
    params.push(keyword, keyword);
  }

  const [rows] = await pool.execute(
    `
      ${BASE_SELECT}
      WHERE ${conditions.join(' AND ')}
      ORDER BY g.id ASC
    `,
    params
  );

  return rows;
}

async function getGlobalSettingDetail(id) {
  const parsedId = assertInRange(parseId(id, 'global setting id'));

  const [rows] = await pool.execute(
    `
      ${BASE_SELECT}
      WHERE g.id = ?
      LIMIT 1
    `,
    [parsedId]
  );

  if (!rows[0]) {
    throw httpError(404, 'Global setting not found');
  }

  return rows[0];
}

async function updateGlobalSetting(id, payload = {}, actorId = 1) {
  const current = await getGlobalSettingDetail(id);

  // `name` read-only: hanya ditolak bila memang diubah (frontend boleh mengirim ulang nilai lama).
  if (payload.name !== undefined && toText(payload.name) !== toText(current.name)) {
    throw httpError(400, 'Field name is read-only');
  }

  const fields = [];
  const params = [];

  if (payload.value !== undefined) {
    fields.push('value = ?');
    params.push(optionalText(payload.value, 'value', 50));
  }

  if (payload.note !== undefined) {
    fields.push('note = ?');
    params.push(optionalText(payload.note, 'note', 500));
  }

  if (!fields.length) {
    throw httpError(400, 'No valid fields provided');
  }

  params.push(normalizeActor(actorId), current.id);

  await pool.execute(
    `
      UPDATE global_setting
      SET ${fields.join(', ')}, updateDate = NOW(), updateBy = ?
      WHERE id = ?
    `,
    params
  );

  return getGlobalSettingDetail(current.id);
}

module.exports = {
  MIN_ID,
  MAX_ID,
  listGlobalSettings,
  getGlobalSettingDetail,
  updateGlobalSetting,
};
