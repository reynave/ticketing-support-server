/**
 * Utilitas bersama untuk master data `attendance_*`
 * (group, group member, group schedule, period, reason).
 *
 * Semua fungsi melempar `Error` dengan properti `statusCode` agar ditangani
 * `middlewares/errorHandler.js` (pola yang sama dengan service modul lain).
 * Helper ini HANYA berisi validasi/normalisasi nilai — tidak ada query SQL.
 */

function httpError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function parseId(id, label = 'id') {
  const parsed = Number(id);

  if (!Number.isInteger(parsed) || parsed < 1) {
    throw httpError(400, `Invalid ${label} parameter`);
  }

  return parsed;
}

function toText(value) {
  if (value === undefined || value === null) {
    return '';
  }

  return String(value).trim();
}

function requireText(value, field, maxLength = 0) {
  const text = toText(value);

  if (!text) {
    throw httpError(400, `Missing required field: ${field}`);
  }

  if (maxLength > 0 && text.length > maxLength) {
    throw httpError(400, `Field ${field} must be at most ${maxLength} characters`);
  }

  return text;
}

function optionalText(value, field, maxLength = 0) {
  const text = toText(value);

  if (maxLength > 0 && text.length > maxLength) {
    throw httpError(400, `Field ${field} must be at most ${maxLength} characters`);
  }

  return text;
}

/**
 * Normalisasi tanggal ke format `YYYY-MM-DD`.
 * Mengembalikan `null` bila kosong dan `required = false`.
 */
function normalizeDate(value, field, options = {}) {
  const { required = false } = options;
  const text = toText(value);

  if (!text) {
    if (required) {
      throw httpError(400, `Missing required field: ${field}`);
    }

    return null;
  }

  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);

  if (!match) {
    throw httpError(400, `Field ${field} must use the YYYY-MM-DD format`);
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));

  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw httpError(400, `Field ${field} is not a valid date`);
  }

  return text;
}

/**
 * Normalisasi jam ke `HH:MM:SS`. Menerima `HH:MM` maupun `HH:MM:SS`.
 */
function normalizeTime(value, field, options = {}) {
  const { required = false } = options;
  const text = toText(value);

  if (!text) {
    if (required) {
      throw httpError(400, `Missing required field: ${field}`);
    }

    return null;
  }

  const match = /^([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(text);

  if (!match) {
    throw httpError(400, `Field ${field} must use the HH:MM or HH:MM:SS format`);
  }

  const hour = String(match[1]).padStart(2, '0');
  const minute = match[2];
  const second = match[3] || '00';

  return `${hour}:${minute}:${second}`;
}

function normalizeInt(value, field, options = {}) {
  const { required = false, min = null, max = null, defaultValue = null } = options;
  const text = toText(value);

  if (!text) {
    if (required) {
      throw httpError(400, `Missing required field: ${field}`);
    }

    return defaultValue;
  }

  const parsed = Number(text);

  if (!Number.isInteger(parsed)) {
    throw httpError(400, `Field ${field} must be an integer`);
  }

  if (min !== null && parsed < min) {
    throw httpError(400, `Field ${field} must be at least ${min}`);
  }

  if (max !== null && parsed > max) {
    throw httpError(400, `Field ${field} must be at most ${max}`);
  }

  return parsed;
}

/**
 * Normalisasi flag 0/1. Menerima `0`/`1`, `'0'`/`'1'`, `true`/`false`.
 */
function normalizeFlag(value, field, defaultValue = 0) {
  if (value === undefined || value === null || value === '') {
    return defaultValue;
  }

  if (value === true || value === 1 || value === '1' || value === 'true') {
    return 1;
  }

  if (value === false || value === 0 || value === '0' || value === 'false') {
    return 0;
  }

  throw httpError(400, `Field ${field} must be 0 or 1`);
}

/**
 * Normalisasi `workDays` (ISO weekday) menjadi `'1,2,3,4,5'`.
 * Input `'1,3,5'`, `'1, 3, 5'`, atau `'5,1,3'` → `'1,3,5'` (unik & urut).
 */
function normalizeWorkDays(value, field = 'workDays') {
  const text = toText(value);

  if (!text) {
    return '1,2,3,4,5';
  }

  const parts = text.split(',').map((part) => part.trim()).filter((part) => part !== '');
  const days = new Set();

  for (const part of parts) {
    if (!/^[1-7]$/.test(part)) {
      throw httpError(400, `Field ${field} must contain numbers 1-7 separated by commas (ISO weekday)`);
    }

    days.add(Number(part));
  }

  if (days.size === 0) {
    throw httpError(400, `Field ${field} is required`);
  }

  return Array.from(days).sort((a, b) => a - b).join(',');
}

/**
 * Actor dari token. Fallback `'1'` mengikuti pola modul staff lain
 * (`inputBy`/`updateBy` tabel attendance bertipe varchar(50)).
 */
function getActorId(req) {
  return req.user?.id ? String(req.user.id) : '1';
}

module.exports = {
  httpError,
  parseId,
  toText,
  requireText,
  optionalText,
  normalizeDate,
  normalizeTime,
  normalizeInt,
  normalizeFlag,
  normalizeWorkDays,
  getActorId,
};
