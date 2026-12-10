const { pool } = require('../../config/db');
const {
  httpError,
  parseId,
  optionalText,
  normalizeDate,
  normalizeTime,
  normalizeInt,
  normalizeFlag,
  normalizeWorkDays,
} = require('../../helpers/attendanceMaster');

const BASE_SELECT = `
  SELECT s.*, g.code AS groupCode, g.name AS groupName
  FROM attendance_group_schedule s
  LEFT JOIN attendance_group g ON g.id = s.groupId
`;

// Default mengikuti DDL `attendance_group_schedule` (dipakai bila field tidak dikirim).
const DEFAULTS = {
  startTime: '08:30:00',
  endTime: '17:30:00',
  graceUntilTime: '09:00:00',
  latestEndTime: '18:00:00',
  requiredMinutes: 540,
  breakMinutes: 60,
};

async function assertGroupExists(groupId) {
  const [rows] = await pool.execute(
    'SELECT id FROM attendance_group WHERE id = ? AND presence = 1 LIMIT 1',
    [groupId]
  );

  if (!rows[0]) {
    throw httpError(400, `groupId '${groupId}' not found / already deleted`);
  }
}

async function listSchedules(filters = {}) {
  const conditions = ['s.presence = 1'];
  const params = [];

  if (filters.groupId !== undefined && String(filters.groupId).trim() !== '') {
    conditions.push('s.groupId = ?');
    params.push(parseId(filters.groupId, 'groupId'));
  }

  if (filters.status !== undefined && String(filters.status).trim() !== '') {
    conditions.push('s.status = ?');
    params.push(normalizeFlag(filters.status, 'status', 1));
  }

  if (filters.keyword && String(filters.keyword).trim() !== '') {
    const keyword = `%${String(filters.keyword).trim()}%`;
    conditions.push('(s.name LIKE ? OR g.code LIKE ? OR g.name LIKE ?)');
    params.push(keyword, keyword, keyword);
  }

  const [rows] = await pool.execute(
    `
      ${BASE_SELECT}
      WHERE ${conditions.join(' AND ')}
      ORDER BY g.code ASC, s.validFrom IS NULL DESC, s.validFrom ASC, s.id ASC
    `,
    params
  );

  return rows;
}

async function getScheduleDetail(id) {
  const parsedId = parseId(id, 'schedule id');
  const [rows] = await pool.execute(
    `
      ${BASE_SELECT}
      WHERE s.id = ? AND s.presence = 1
      LIMIT 1
    `,
    [parsedId]
  );

  if (!rows[0]) {
    throw httpError(404, 'Attendance group schedule not found');
  }

  return rows[0];
}

async function createSchedule(payload = {}, actorId = '1') {
  const groupId = normalizeInt(payload.groupId, 'groupId', { required: true, min: 1 });

  await assertGroupExists(groupId);

  const name = optionalText(payload.name, 'name', 100);
  const validFrom = normalizeDate(payload.validFrom, 'validFrom');
  const validTo = normalizeDate(payload.validTo, 'validTo');
  const workDays = normalizeWorkDays(payload.workDays);
  const startTime = normalizeTime(payload.startTime, 'startTime') || DEFAULTS.startTime;
  const endTime = normalizeTime(payload.endTime, 'endTime') || DEFAULTS.endTime;
  const graceUntilTime = normalizeTime(payload.graceUntilTime, 'graceUntilTime') || DEFAULTS.graceUntilTime;
  const latestEndTime = normalizeTime(payload.latestEndTime, 'latestEndTime') || DEFAULTS.latestEndTime;
  const requiredMinutes = normalizeInt(payload.requiredMinutes, 'requiredMinutes', {
    min: 0,
    defaultValue: DEFAULTS.requiredMinutes,
  });
  const breakMinutes = normalizeInt(payload.breakMinutes, 'breakMinutes', {
    min: 0,
    defaultValue: DEFAULTS.breakMinutes,
  });
  const status = normalizeFlag(payload.status, 'status', 1);

  if (validFrom && validTo && validTo < validFrom) {
    throw httpError(400, 'validTo cannot be earlier than validFrom');
  }

  const [result] = await pool.execute(
    `
      INSERT INTO attendance_group_schedule (
        groupId, name, validFrom, validTo, workDays,
        startTime, endTime, graceUntilTime, latestEndTime,
        requiredMinutes, breakMinutes, status,
        presence, inputDate, inputBy, updateDate, updateBy
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NOW(), ?, NOW(), ?)
    `,
    [
      groupId,
      name,
      validFrom,
      validTo,
      workDays,
      startTime,
      endTime,
      graceUntilTime,
      latestEndTime,
      requiredMinutes,
      breakMinutes,
      status,
      actorId,
      actorId,
    ]
  );

  return getScheduleDetail(result.insertId);
}

async function updateSchedule(id, payload = {}, actorId = '1') {
  const parsedId = parseId(id, 'schedule id');
  const current = await getScheduleDetail(parsedId);

  const nextValidFrom = payload.validFrom !== undefined
    ? normalizeDate(payload.validFrom, 'validFrom')
    : (current.validFrom ? String(current.validFrom).slice(0, 10) : null);

  const nextValidTo = payload.validTo !== undefined
    ? normalizeDate(payload.validTo, 'validTo')
    : (current.validTo ? String(current.validTo).slice(0, 10) : null);

  if (nextValidFrom && nextValidTo && nextValidTo < nextValidFrom) {
    throw httpError(400, 'validTo cannot be earlier than validFrom');
  }

  const fields = [];
  const params = [];

  if (payload.groupId !== undefined) {
    const groupId = normalizeInt(payload.groupId, 'groupId', { required: true, min: 1 });

    if (groupId !== Number(current.groupId)) {
      await assertGroupExists(groupId);
    }

    fields.push('groupId = ?');
    params.push(groupId);
  }

  if (payload.name !== undefined) {
    fields.push('name = ?');
    params.push(optionalText(payload.name, 'name', 100));
  }

  if (payload.workDays !== undefined) {
    fields.push('workDays = ?');
    params.push(normalizeWorkDays(payload.workDays));
  }

  if (payload.startTime !== undefined) {
    fields.push('startTime = ?');
    params.push(normalizeTime(payload.startTime, 'startTime', { required: true }));
  }

  if (payload.endTime !== undefined) {
    fields.push('endTime = ?');
    params.push(normalizeTime(payload.endTime, 'endTime', { required: true }));
  }

  if (payload.graceUntilTime !== undefined) {
    fields.push('graceUntilTime = ?');
    params.push(normalizeTime(payload.graceUntilTime, 'graceUntilTime', { required: true }));
  }

  if (payload.latestEndTime !== undefined) {
    fields.push('latestEndTime = ?');
    params.push(normalizeTime(payload.latestEndTime, 'latestEndTime', { required: true }));
  }

  if (payload.requiredMinutes !== undefined) {
    fields.push('requiredMinutes = ?');
    params.push(normalizeInt(payload.requiredMinutes, 'requiredMinutes', { required: true, min: 0 }));
  }

  if (payload.breakMinutes !== undefined) {
    fields.push('breakMinutes = ?');
    params.push(normalizeInt(payload.breakMinutes, 'breakMinutes', { required: true, min: 0 }));
  }

  if (payload.validFrom !== undefined) {
    fields.push('validFrom = ?');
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
      UPDATE attendance_group_schedule
      SET ${fields.join(', ')}, updateDate = NOW(), updateBy = ?
      WHERE id = ? AND presence = 1
    `,
    params
  );

  return getScheduleDetail(parsedId);
}

async function deleteSchedule(id, actorId = '1') {
  const parsedId = parseId(id, 'schedule id');
  await getScheduleDetail(parsedId);

  await pool.execute(
    `
      UPDATE attendance_group_schedule
      SET presence = 0, updateDate = NOW(), updateBy = ?
      WHERE id = ? AND presence = 1
    `,
    [actorId, parsedId]
  );

  return { id: parsedId };
}

module.exports = {
  listSchedules,
  getScheduleDetail,
  createSchedule,
  updateSchedule,
  deleteSchedule,
};

