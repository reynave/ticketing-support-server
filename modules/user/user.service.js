const { randomUUID } = require('crypto');
const bcrypt = require('bcryptjs');
const { pool } = require('../../config/db');

const INTERNAL_USER_TYPE_ID = 1;
const EXTERNAL_USER_TYPE_ID = 2;

function buildUserId(inputId) {
  if (inputId && String(inputId).trim()) {
    return String(inputId).trim();
  }

  return `USR-${randomUUID().split('-')[0].toUpperCase()}`;
}

function parseStatus(value) {
  const status = Number(value);

  if (![0, 1].includes(status)) {
    const error = new Error('status must be 0 or 1');
    error.statusCode = 400;
    throw error;
  }

  return status;
}

function parseUserTypeId(value) {
  const userTypeId = Number(value);

  if (![INTERNAL_USER_TYPE_ID, EXTERNAL_USER_TYPE_ID].includes(userTypeId)) {
    const error = new Error('userTypeId must be 1 (Internal) or 2 (External)');
    error.statusCode = 400;
    throw error;
  }

  return userTypeId;
}

function parseClientId(value) {
  const clientId = Number(value);

  if (!Number.isInteger(clientId) || clientId < 0) {
    const error = new Error('clientId must be an integer greater than or equal to 0');
    error.statusCode = 400;
    throw error;
  }

  return clientId;
}

function buildDeletedEmail(email, userId) {
  const randomPart = `${Date.now()}${Math.floor(Math.random() * 1000000)}`;
  const source = String(email || '').trim() || `${userId || 'user'}@deleted.local`;
  return `delete.${randomPart}.${source}`;
}

async function assertClientExists(clientId) {
  const [rows] = await pool.execute(
    'SELECT id FROM client WHERE id = ? AND presence = 1 LIMIT 1',
    [clientId]
  );

  if (!rows[0]) {
    const error = new Error('Client not found or inactive');
    error.statusCode = 404;
    throw error;
  }
}

function normalizeClientIdInput(clientIdInput) {
  if (clientIdInput === undefined || clientIdInput === null || clientIdInput === '') {
    return null;
  }

  return parseClientId(clientIdInput);
}

async function resolveClientIdByUserType(userTypeId, clientIdInput, currentClientId = null) {
  const parsedInput = normalizeClientIdInput(clientIdInput);

  if (userTypeId === INTERNAL_USER_TYPE_ID) {
    if (parsedInput !== null && parsedInput !== 0) {
      const error = new Error('Internal user must use clientId = 0');
      error.statusCode = 400;
      throw error;
    }

    return 0;
  }

  const candidateClientId = parsedInput === null ? currentClientId : parsedInput;

  if (!Number.isInteger(candidateClientId) || candidateClientId <= 0) {
    const error = new Error('External user must provide a valid clientId > 0');
    error.statusCode = 400;
    throw error;
  }

  await assertClientExists(candidateClientId);
  return candidateClientId;
}

async function getUserForUpdate(id) {
  const [rows] = await pool.execute(
    `
      SELECT id, email, clientId, userTypeId
      FROM user
      WHERE id = ? AND presence = 1
      LIMIT 1
    `,
    [id]
  );

  const user = rows[0];

  if (!user) {
    const error = new Error('User not found');
    error.statusCode = 404;
    throw error;
  }

  return user;
}

async function assertEmailUnique(email, exceptUserId = null) {
  if (!email) {
    return;
  }

  const [rows] = await pool.execute('SELECT id FROM user WHERE email = ? LIMIT 1', [email]);
  const user = rows[0];

  if (!user) {
    return;
  }

  if (exceptUserId && user.id === exceptUserId) {
    return;
  }

  const error = new Error('Email already exists');
  error.statusCode = 409;
  throw error;
}

async function listUsers(filters = {}) {
  const conditions = ['u.presence = 1'];
  const params = [];

  if (filters.status !== undefined) {
    conditions.push('u.status = ?');
    params.push(Number(filters.status));
  }

 
  
  if (filters.userTypeId !== undefined) {
    conditions.push('u.userTypeId = ?');
    params.push(Number(filters.userTypeId));
  }

  if (filters.keyword) {
    conditions.push('(u.id LIKE ? OR u.email LIKE ? OR u.firstName LIKE ? OR u.lastName LIKE ? OR u.phone LIKE ? OR u.mobile LIKE ?)');
    params.push(
      `%${filters.keyword}%`,
      `%${filters.keyword}%`,
      `%${filters.keyword}%`,
      `%${filters.keyword}%`,
      `%${filters.keyword}%`,
      `%${filters.keyword}%`
    );
  }

  const whereClause = `WHERE ${conditions.join(' AND ')}`;
  const [rows] = await pool.execute(
    `
      SELECT u.*, a.name AS 'userAuthLevel', c.name AS 'clientName',
        ag.code AS 'attendanceGroupCode', ag.name AS 'attendanceGroupName'
      FROM user AS u
      LEFT JOIN user_auth_level AS a ON u.userAuthLevelId = a.id
      left join client as c on u.clientId = c.id
      left join attendance_group as ag on u.attendanceGroupId = ag.id and ag.presence = 1
      ${whereClause}
      ORDER BY u.inputDate DESC
    `,
    params
  );

  return rows;
}

async function getUserDetail(id) {
  const [rows] = await pool.execute(
    `
      SELECT
        u.id, u.email, u.clientId, u.userTypeId, u.userAuthLevelId, u.firstName, u.lastName, u.phone, u.mobile,
        u.division, u.position, u.birthday, u.status, u.presence, u.inputDate, u.inputBy, u.updateDate, u.updateBy,
        c.name as clientName
      FROM user as u
      left join client as c on u.clientId = c.id
      WHERE u.id = ? AND u.presence = 1
      LIMIT 1
    `,
    [id]
  );

  const row = rows[0];

  if (!row) {
    const error = new Error('User not found');
    error.statusCode = 404;
    throw error;
  }

  return row;
}

async function createUser(payload) {
  const required = ['email', 'password', 'userAuthLevelId', 'firstName', 'lastName'];
 

  await assertEmailUnique(payload.email);

  const id = buildUserId(payload.id);
  const passwordHash = await bcrypt.hash(String(payload.password), 4);
  const status = payload.status === undefined ? 1 : parseStatus(payload.status);
  const birthday = payload.birthday || '2000-01-01';
  const userTypeId = payload.userTypeId !== undefined ? parseUserTypeId(payload.userTypeId) : INTERNAL_USER_TYPE_ID;
  const clientId = payload.clientId !== undefined ? parseClientId(payload.clientId) : null;

  const q =  `
      INSERT INTO user (
        id, email, clientId, userTypeId, password, userAuthLevelId, firstName, lastName,
        division, position, phone, mobile, birthday, status, presence, inputDate, inputBy, updateDate, updateBy
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NOW(), 1, NOW(), 1)
    `;
  const params =  [
      id,
      payload.email,
      clientId,
      userTypeId,
      passwordHash,
      payload.userAuthLevelId,
      payload.firstName,
      payload.lastName || '',
      payload.division || '',
      payload.position || '',
      payload.phone || '',
      payload.mobile || '',
      birthday,
      status,
    ];
     console.log('User created with ID:', q, params);

  await pool.execute(
    q,
    params
  );
 
  return getUserDetail(id);
}

async function updateUser(id, payload) {
  const currentUser = await getUserForUpdate(id);
  const fields = [];
  const params = [];

  if (payload.email !== undefined) {
    await assertEmailUnique(payload.email, id);
    fields.push('email = ?');
    params.push(payload.email);
  }

  if (payload.clientId !== undefined) {
    // clientId will be validated and set after userTypeId evaluation.
  }

  let nextUserTypeId = currentUser.userTypeId;

  if (payload.userTypeId !== undefined) {
    nextUserTypeId = parseUserTypeId(payload.userTypeId);
    fields.push('userTypeId = ?');
    params.push(nextUserTypeId);
  }

  if (nextUserTypeId === null || nextUserTypeId === undefined) {
    const error = new Error('userTypeId is required for existing user data');
    error.statusCode = 400;
    throw error;
  }

  if (payload.clientId !== undefined || payload.userTypeId !== undefined) {
    const resolvedClientId = await resolveClientIdByUserType(
      nextUserTypeId,
      payload.clientId,
      currentUser.clientId
    );
    fields.push('clientId = ?');
    params.push(resolvedClientId);
  }

  if (payload.userAuthLevelId !== undefined) {
    fields.push('userAuthLevelId = ?');
    params.push(Number(payload.userAuthLevelId));
  }

  if (payload.firstName !== undefined) {
    fields.push('firstName = ?');
    params.push(payload.firstName);
  }

  if (payload.lastName !== undefined) {
    fields.push('lastName = ?');
    params.push(payload.lastName);
  }

  if (payload.division !== undefined) {
    fields.push('division = ?');
    params.push(payload.division);
  }

  if (payload.position !== undefined) {
    fields.push('position = ?');
    params.push(payload.position);
  }

  if (payload.phone !== undefined) {
    fields.push('phone = ?');
    params.push(payload.phone);
  }

  if (payload.mobile !== undefined) {
    fields.push('mobile = ?');
    params.push(payload.mobile);
  }

  if (payload.birthday !== undefined) {
    fields.push('birthday = ?');
    params.push(payload.birthday);
  }

  if (payload.status !== undefined) {
    fields.push('status = ?');
    params.push(parseStatus(payload.status));
  }

  if (payload.password !== undefined) {
    const passwordHash = await bcrypt.hash(String(payload.password), 4);
    fields.push('password = ?');
    params.push(passwordHash);
  }

  if (!fields.length) {
    const error = new Error('No valid fields provided');
    error.statusCode = 400;
    throw error;
  }

  const [result] = await pool.execute(
    `
      UPDATE user
      SET ${fields.join(', ')}, updateDate = NOW(), updateBy = 1
      WHERE id = ? AND presence = 1
    `,
    [...params, id]
  );

  if (!result.affectedRows) {
    const error = new Error('User not found');
    error.statusCode = 404;
    throw error;
  }

  return getUserDetail(id);
}

async function changePassword(id, payload) {
  const password = String(payload.password || '');
  const confirmPassword = String(payload.confirmPassword || '');

  if (!password) {
    const error = new Error('Password is required');
    error.statusCode = 400;
    throw error;
  }

  if (password !== confirmPassword) {
    const error = new Error('Password confirmation does not match');
    error.statusCode = 400;
    throw error;
  }

  await getUserForUpdate(id);
  const passwordHash = await bcrypt.hash(password, 4);

  await pool.execute(
    `
      UPDATE user
      SET password = ?, updateDate = NOW(), updateBy = 1
      WHERE id = ? AND presence = 1
    `,
    [passwordHash, id]
  );
}

async function deleteUser(id) {
  const user = await getUserForUpdate(id);
  const deletedEmail = buildDeletedEmail(user.email, user.id);

  const [result] = await pool.execute(
    `
      UPDATE user
      SET email = ?, status = 0, presence = 0, updateDate = NOW(), updateBy = 1
      WHERE id = ? AND presence = 1
    `,
    [deletedEmail, id]
  );

  if (!result.affectedRows) {
    const error = new Error('User not found');
    error.statusCode = 404;
    throw error;
  }

  return { id, email: deletedEmail };
}

async function listExternalUsersByClient(clientId) {
  await assertClientExists(clientId);

  const [rows] = await pool.execute(
    `
      SELECT
        id, email, clientId, userTypeId, userAuthLevelId, firstName, lastName, phone, mobile,
        birthday, status, presence, inputDate, inputBy, updateDate, updateBy, division, position
      FROM user
      WHERE presence = 1 AND userTypeId = ? AND clientId = ?
      ORDER BY inputDate DESC
    `,
    [EXTERNAL_USER_TYPE_ID, clientId]
  );

  return rows;
}

async function createExternalUserForClient(clientId, payload = {}) {
  const normalizedClientId = parseClientId(clientId);
  const required = ['email', 'password', 'userAuthLevelId', 'firstName'];
  const missing = required.filter((field) => payload[field] === undefined || payload[field] === null || payload[field] === '');

  if (missing.length) {
    const error = new Error(`Missing required fields: ${missing.join(', ')}`);
    error.statusCode = 400;
    throw error;
  }

  await assertEmailUnique(payload.email);

  const id = buildUserId(payload.id);
  const passwordHash = await bcrypt.hash(String(payload.password), 4);
  const status = payload.status === undefined ? 1 : parseStatus(payload.status);
  const birthday = payload.birthday || '2000-01-01';
  const resolvedClientId = await resolveClientIdByUserType(EXTERNAL_USER_TYPE_ID, normalizedClientId, null);

  await pool.execute(
    `
      INSERT INTO user (
        id, email, clientId, userTypeId, password, userAuthLevelId, firstName, lastName,
        division, position, phone, mobile, birthday, status, presence, inputDate, inputBy, updateDate, updateBy
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NOW(), 1, NOW(), 1)
    `,
    [
      id,
      payload.email,
      resolvedClientId,
      EXTERNAL_USER_TYPE_ID,
      passwordHash,
      Number(payload.userAuthLevelId),
      payload.firstName,
      payload.lastName || null,
      payload.division || null,
      payload.position || null,
      payload.phone || null,
      payload.mobile || null,
      birthday,
      status,
    ]
  );

  return getUserDetail(id);
}

function normalizeProductIds(payload) {
  const raw = Array.isArray(payload?.productIds) ? payload.productIds : [];

  if (!raw.length) {
    return [];
  }

  const ids = [];

  for (const value of raw) {
    const parsed = Number(value);

    if (!Number.isInteger(parsed) || parsed < 1) {
      const error = new Error('productIds must be an array of positive integer product ids');
      error.statusCode = 400;
      throw error;
    }

    if (!ids.includes(parsed)) {
      ids.push(parsed);
    }
  }

  return ids;
}

async function listUserProducts(id) {
  await getUserForUpdate(id);

  const [rows] = await pool.execute(
    `
      SELECT
        p.id, p.name, p.parentId, p.status, p.presence,
        CASE WHEN up.id IS NOT NULL THEN 1 ELSE 0 END AS checked
      FROM product p
      LEFT JOIN user_product up
        ON up.productId = p.id AND up.userId = ? AND up.presence = 1
      WHERE p.parentId = 0 AND p.presence = 1
      ORDER BY p.name ASC, p.id ASC
    `,
    [id]
  );

  return rows;
}

async function saveUserProducts(id, payload, actorId) {
  await getUserForUpdate(id);

  const productIds = normalizeProductIds(payload || {});
  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    await connection.execute(
      `
        UPDATE user_product
        SET presence = 0, updateDate = NOW(), updateBy = ?
        WHERE userId = ? AND presence = 1
      `,
      [actorId, id]
    );

    for (const productId of productIds) {
      await connection.execute(
        `
          INSERT INTO user_product (
            userId, productId, status, presence, inputDate, inputBy, updateDate, updateBy
          )
          VALUES (?, ?, 1, 1, NOW(), ?, NOW(), ?)
        `,
        [id, productId, actorId, actorId]
      );
    }

    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }

  return listUserProducts(id);
}

async function listUserProjects(id) {
  await getUserForUpdate(id);

  const [rows] = await pool.execute(
    `
    SELECT
      p.id,
      p.name,
      c.name AS clientName,
      pt.name AS projectTypeName,
      pb.name AS projectBilleableName,
      pr.name AS productName,
      p.startDate,
      p.endDate,
      p.status,
      rel.roleName
    FROM project AS p
    LEFT JOIN client AS c ON c.id = p.clientId
    LEFT JOIN project_type AS pt ON pt.id = p.projectTypeId
    LEFT JOIN project_billeable AS pb ON pb.id = p.projectBilleableId
    LEFT JOIN product AS pr ON pr.id = p.productId
    INNER JOIN (
      SELECT projectId, GROUP_CONCAT(DISTINCT roleName ORDER BY roleName SEPARATOR ', ') AS roleName
      FROM (
        SELECT projectId,
               CASE WHEN asManager = 1 THEN 'Manager' ELSE 'Member' END AS roleName
        FROM project_users
        WHERE userId = ? AND presence = 1
        UNION ALL
        SELECT projectId, 'Contact' AS roleName
        FROM project_contact
        WHERE userId = ? AND presence = 1
      ) AS src
      GROUP BY projectId
    ) AS rel ON rel.projectId = p.id
    WHERE p.presence = 1
    ORDER BY p.inputDate DESC
    `,
    [id, id]
  );

  return rows;
}

async function listUserClients(id) {
  const user = await getUserForUpdate(id);

  const [rows] = await pool.execute(
    `
    SELECT
      c.id,
      c.code,
      c.name,
      c.address,
      c.status,
      i.name AS industryName,
      rel.relation
    FROM client AS c
    LEFT JOIN industry AS i ON i.id = c.IndustryId
    INNER JOIN (
      SELECT clientId, GROUP_CONCAT(DISTINCT relation ORDER BY relation SEPARATOR ', ') AS relation
      FROM (
        SELECT p.clientId AS clientId, 'PIC' AS relation
        FROM project AS p
        INNER JOIN project_users AS pu
          ON pu.projectId = p.id AND pu.userId = ? AND pu.presence = 1
        WHERE p.presence = 1
        UNION ALL
        SELECT p.clientId AS clientId, 'Project Contact' AS relation
        FROM project AS p
        INNER JOIN project_contact AS pc
          ON pc.projectId = p.id AND pc.userId = ? AND pc.presence = 1
        WHERE p.presence = 1
      ) AS src
      GROUP BY clientId
    ) AS rel ON rel.clientId = c.id
    WHERE c.presence = 1
    ORDER BY c.name ASC
    `,
    [id, id]
  );

  const ownClientId = Number(user.clientId);

  if (ownClientId > 0 && !rows.some((row) => Number(row.id) === ownClientId)) {
    const [own] = await pool.execute(
      `
      SELECT
        c.id, c.code, c.name, c.address, c.status,
        i.name AS industryName,
        'Own Client' AS relation
      FROM client AS c
      LEFT JOIN industry AS i ON i.id = c.IndustryId
      WHERE c.id = ? AND c.presence = 1
      LIMIT 1
      `,
      [ownClientId]
    );

    if (own[0]) {
      rows.unshift(own[0]);
    }
  }

  return rows;
}

async function listUserAttendance(id) {
  await getUserForUpdate(id);

  const [rows] = await pool.execute(
    `
      SELECT
        a.id,
        a.userId,
        a.workDate,
        a.checkIn,
        a.checkInDateTime,
        a.checkInLng,
        a.checkInLat,
        a.checkInIp,
        a.checkInUserAgent,
        a.checkInAddress,
        a.checkOut,
        a.checkOutDateTime,
        a.checkOutLng,
        a.checkOutLat,
        a.checkOutIp,
        a.checkOutUserAgent,
        a.checkOutAddress,
        a.presence,
        a.status,
        a.inputDate,
        a.inputBy,
        a.updateDate,
        a.updateBy
      FROM attendance AS a
      WHERE a.userId = ? AND a.presence = 1
      ORDER BY a.checkInDateTime DESC
      LIMIT 60
    `,
    [id]
  );

  return rows;
}

module.exports = {
  INTERNAL_USER_TYPE_ID,
  EXTERNAL_USER_TYPE_ID,
  listUsers,
  getUserDetail,
  createUser,
  updateUser,
  changePassword,
  deleteUser,
  listExternalUsersByClient,
  createExternalUserForClient,
  listUserProducts,
  saveUserProducts,
  listUserProjects,
  listUserClients,
  listUserAttendance,
};
