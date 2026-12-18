const { pool } = require('../../config/db');
const { httpError, toText, normalizeInt } = require('../../helpers/attendanceMaster');

/**
 * Modul saldo cuti (tabel `leave_balance_ledger`).
 *
 * Saldo dihitung dari ledger per `(userId, leaveTypeId, periodYear)`:
 * - `entryType` 1=jatah, 3=penyesuaian, 4=carry over, 6=refund → **menambah** saldo
 *   (`entitlement`); baris dengan `expireDate` yang sudah lewat tidak dihitung.
 * - `entryType` 2=terpakai → **mengurangi** saldo (`used`); diisi saat approve
 *   leave request yang `leave_type.deductBalance = 1`.
 * - `entryType` 5=hangus → **mengurangi** saldo (`expired`).
 * - `remaining = entitlement - used - expired`.
 *
 * Fallback jatah awal: bila user belum punya satu pun baris kredit (1/3/4/6) untuk
 * jenis cuti yang memotong saldo (`deductBalance = 1`), `entitlement` dianggap sama
 * dengan `global_setting` id 7008 (`leaveAnnualQuota`, default 12 hari).
 *
 * Tabel `leave_balance_ledger` tidak punya kolom `presence`/`updateBy` → modul ini
 * hanya membaca (penulisan ledger dilakukan oleh `leave-request.service` saat approve).
 */

const DEFAULT_ANNUAL_QUOTA = 12;
const ANNUAL_QUOTA_SETTING_ID = 7008;

function round1(value) {
  return Math.round((Number(value) || 0) * 10) / 10;
}

/** Jatah cuti tahunan default dari `global_setting` id 7008 (`leaveAnnualQuota`). */
async function getDefaultQuota(executor = pool) {
  const [rows] = await executor.execute(
    'SELECT value FROM global_setting WHERE id = ? LIMIT 1',
    [ANNUAL_QUOTA_SETTING_ID]
  );

  const parsed = Number(rows[0]?.value);

  if (!Number.isFinite(parsed) || parsed < 0) {
    return DEFAULT_ANNUAL_QUOTA;
  }

  return round1(parsed);
}

/**
 * Ringkasan saldo satu user untuk satu tahun cuti (`periodYear`).
 * Mengembalikan entri untuk semua `leave_type` aktif (urut `sortOrder`), termasuk
 * jenis cuti yang tidak memotong saldo (`deductBalance = 0`, nilainya 0).
 */
async function getBalancesForUser(userId, periodYear, executor = pool) {
  const [types] = await executor.execute(
    `SELECT lt.id, lt.code, lt.name, lt.deductBalance, lt.allowHalfDay,
            lt.requireAttachment, lt.minNoticeDays
       FROM leave_type lt
      WHERE lt.status = 1
      ORDER BY lt.sortOrder ASC, lt.id ASC`
  );

  const [ledgerRows] = await executor.execute(
    `SELECT
       leaveTypeId,
       SUM(CASE WHEN entryType IN (1, 3, 4, 6) THEN 1 ELSE 0 END) AS creditCount,
       SUM(CASE WHEN entryType IN (1, 3, 4, 6)
                 AND (expireDate IS NULL OR expireDate >= CURDATE())
                THEN amount ELSE 0 END) AS entitlement,
       SUM(CASE WHEN entryType = 2 THEN amount ELSE 0 END) AS used,
       SUM(CASE WHEN entryType = 5 THEN amount ELSE 0 END) AS expired
     FROM leave_balance_ledger
     WHERE userId = ? AND periodYear = ?
     GROUP BY leaveTypeId`,
    [userId, periodYear]
  );

  const ledgerByType = new Map(
    ledgerRows.map((row) => [Number(row.leaveTypeId), row])
  );
  const defaultQuota = await getDefaultQuota(executor);

  const items = types.map((type) => {
    const ledger = ledgerByType.get(Number(type.id));
    const deductBalance = Number(type.deductBalance) === 1;
    const creditCount = Number(ledger?.creditCount || 0);
    const used = round1(ledger?.used);
    const expired = round1(ledger?.expired);
    // Jatah awal default hanya dipakai bila belum ada baris kredit sama sekali.
    const useDefaultQuota = deductBalance && creditCount === 0;
    const entitlement = useDefaultQuota ? defaultQuota : round1(ledger?.entitlement);
    const remaining = round1(entitlement - used - expired);

    return {
      leaveTypeId: Number(type.id),
      code: type.code,
      name: type.name,
      deductBalance: deductBalance ? 1 : 0,
      allowHalfDay: Number(type.allowHalfDay) === 1 ? 1 : 0,
      requireAttachment: Number(type.requireAttachment) === 1 ? 1 : 0,
      minNoticeDays: Number(type.minNoticeDays) || 0,
      entitlement,
      used,
      expired,
      remaining,
      defaultQuotaApplied: useDefaultQuota ? 1 : 0,
    };
  });

  return { userId, periodYear, defaultQuota, items };
}

/**
 * Saldo satu jenis cuti — dipakai validasi `POST /leave-request` dan
 * pemotongan saldo saat approve. `null` bila jenis cuti tidak aktif/tidak ada.
 */
async function getBalanceItem(userId, leaveTypeId, periodYear, executor = pool) {
  const summary = await getBalancesForUser(userId, periodYear, executor);

  return (
    summary.items.find((item) => item.leaveTypeId === Number(leaveTypeId)) || null
  );
}

/** `GET /api/leave-balance` — default user dari token, `periodYear` default tahun berjalan. */
async function getLeaveBalance(query = {}, actorId = '') {
  const userId = toText(query.userId) || toText(actorId);

  if (!userId) {
    throw httpError(401, 'Unauthorized');
  }

  const periodYear = normalizeInt(query.periodYear, 'periodYear', {
    min: 2000,
    max: 2100,
    defaultValue: new Date().getFullYear(),
  });

  return getBalancesForUser(userId, periodYear);
}

module.exports = {
  DEFAULT_ANNUAL_QUOTA,
  getDefaultQuota,
  getBalancesForUser,
  getBalanceItem,
  getLeaveBalance,
};
