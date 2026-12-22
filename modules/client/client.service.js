const { pool } = require('../../config/db');
const userService = require('../user/user.service');

function parseNumeric(value, fallback = null) {
  if (value === undefined || value === null || value === '') {
    return fallback;
  }

  return Number(value);
}

function validateStatus(value) {
  if (![0, 1].includes(value)) {
    const error = new Error('status must be 0 or 1');
    error.statusCode = 400;
    throw error;
  }
}

// Validasi flag boolean (0 / 1) untuk kolom TINYINT(1)
function validateFlag(value, fieldName) {
  if (![0, 1].includes(value)) {
    const error = new Error(`${fieldName} must be 0 or 1`);
    error.statusCode = 400;
    throw error;
  }
}

function buildDeletedEmail(email, userId) {
  const randomPart = `${Date.now()}${Math.floor(Math.random() * 1000000)}`;
  const source = String(email || '').trim() || `${userId || 'user'}@deleted.local`;
  return `delete.${randomPart}.${source}`;
}

async function listClients(filters = {}, userId = null) {
  const conditions = ['c.presence = 1'];
  const params = [];

  if (filters.status !== undefined) {
    conditions.push('c.status = ?');
    params.push(Number(filters.status));
  }

  if (filters.industryId !== undefined) {
    conditions.push('c.industryId = ?');
    params.push(Number(filters.industryId));
  }

  // Optional: only show clients whose products intersect with the current
  // user's products (client_product.productId == user_product.productId).
  const matchUserProduct =
    filters.matchUserProduct === '1' ||
    filters.matchUserProduct === 1 ||
    filters.matchUserProduct === true;

  if (matchUserProduct) {
    conditions.push(
      `EXISTS (
        SELECT 1
        FROM client_product cp
        JOIN user_product up ON up.productId = cp.productId
        WHERE cp.clientId = c.id AND cp.presence = 1
          AND up.userId = ? AND up.presence = 1
      )`
    );
    params.push(userId);
  }

  if (filters.keyword) {
    conditions.push('(c.code LIKE ? OR c.name LIKE ?)');
    params.push(`%${filters.keyword}%`, `%${filters.keyword}%`);
  }

  

  const whereClause = `WHERE ${conditions.join(' AND ')}`;
   const q =  `
      SELECT 
        c.*, 
        i.name as industryName
      FROM client c
      LEFT JOIN industry i ON c.industryId = i.id
      ${whereClause}
      ORDER BY c.id ASC
    `;
  const [rows] = await pool.execute(
    q,
    params
  );
 
    console.log('listClients query:', q, 'params:', params);
  return rows;
}

async function listClientProjects(clientId) {
  const [rows] = await pool.execute(
    `
      SELECT
        p.*, 
        pt.name AS projectTypeName,
        pb.name AS projectBilleableName, 
        pr.name AS productName
      FROM project p 
      LEFT JOIN project_type pt ON pt.id = p.projectTypeId
      LEFT JOIN project_billeable pb ON pb.id = p.projectBilleableId 
      LEFT JOIN product pr ON pr.id = p.productId
      WHERE p.clientId = ? AND p.presence = 1
      ORDER BY p.id ASC
    `,
    [clientId]
  );

  return rows;
}
     
async function getClientDetail(id) {
  const [rows] = await pool.execute(
    `
      SELECT 
        c.*, 
        i.name as industryName,
        '' as projects
      FROM client c
      LEFT JOIN industry i ON c.industryId = i.id
      WHERE c.id = ? AND c.presence = 1
      LIMIT 1
    `,
    [id]
  );

  const row = rows[0];

  if (!row) {
    const error = new Error('Client not found');
    error.statusCode = 404;
    throw error;
  }

  return row;
}

async function createClient(payload) {
  if (!payload.code || !payload.name || !payload.address) {
    const error = new Error('Missing required fields: code, name, address');
    error.statusCode = 400;
    throw error;
  }

  const industryId = parseNumeric(payload.IndustryId, 0);
  const status = parseNumeric(payload.status, 1);
  const showTicketBalance = parseNumeric(payload.showTicketBalance, 0);

  validateStatus(status);
  validateFlag(showTicketBalance, 'showTicketBalance');

  const [result] = await pool.execute(
    `
      INSERT INTO client (code, name, address, IndustryId, status, showTicketBalance, presence, inputDate, inputBy, updateDate, updateBy)
      VALUES (?, ?, ?, ?, ?, ?, 1, NOW(), 1, NOW(), 1)
    `,
    [payload.code, payload.name, payload.address, industryId, status, showTicketBalance]
  );

  return getClientDetail(result.insertId);
}

async function updateClient(id, payload, actorId) {
  const fields = [];
  const params = [];

  if (payload.code !== undefined) {
    fields.push('code = ?');
    params.push(payload.code);
  }

  if (payload.name !== undefined) {
    fields.push('name = ?');
    params.push(payload.name);
  }

  if (payload.address !== undefined) {
    fields.push('address = ?');
    params.push(payload.address);
  }

  if (payload.IndustryId !== undefined) {
    const industryId = Number(payload.IndustryId);
    fields.push('IndustryId = ?');
    params.push(industryId);
  }

   const status = Number(payload.status);
  if (payload.status !== undefined) {
   
    validateStatus(status);
    fields.push('status = ?');
    params.push(status); 
  }

  if (payload.showTicketBalance !== undefined) {
    const showTicketBalance = Number(payload.showTicketBalance);
    validateFlag(showTicketBalance, 'showTicketBalance');
    fields.push('showTicketBalance = ?');
    params.push(showTicketBalance);
  }


  if (!fields.length) {
    const error = new Error('No valid fields provided');
    error.statusCode = 400;
    throw error;
  }

  const [result] = await pool.execute(
    `
      UPDATE client
      SET ${fields.join(', ')}, updateDate = NOW(), updateBy = ?
      WHERE id = ? AND presence = 1
    `,
    [...params, actorId, id]
  );


   const [users] = await pool.execute(
        `
          UPDATE user
          SET status = ?,   updateDate = NOW(), updateBy = ?
          WHERE clientId = ? AND presence = 1
        `,
        [status, actorId, id]
      );

       const [projects] = await pool.execute(
        `
          UPDATE project
          SET status = ?,   updateDate = NOW(), updateBy = ?
          WHERE clientId = ? AND presence = 1
        `,
        [status, actorId, id]
      );

  if (!result.affectedRows) {
    const error = new Error('Client not found');
    error.statusCode = 404;
    throw error;
  }

  return getClientDetail(id);
}

async function deleteClient(id) {
  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    const [clientRows] = await connection.execute(
      'SELECT id FROM client WHERE id = ? AND presence = 1 LIMIT 1',
      [id]
    );

    if (!clientRows[0]) {
      const error = new Error('Client not found');
      error.statusCode = 404;
      throw error;
    }

    const [users] = await connection.execute(
      `
        SELECT id, email
        FROM user
        WHERE clientId = ? AND presence = 1
      `,
      [id]
    );

    for (const user of users) {
      const deletedEmail = buildDeletedEmail(user.email, user.id);
      await connection.execute(
        `
          UPDATE user
          SET email = ?, status = 0, presence = 0, updateDate = NOW(), updateBy = 1
          WHERE id = ? AND presence = 1
        `,
        [deletedEmail, user.id]
      );
    }

    await connection.execute(
      `
        UPDATE client
        SET status = 0, presence = 0, updateDate = NOW(), updateBy = 1
        WHERE id = ? AND presence = 1
      `,
      [id]
    );

    await connection.commit();

    return {
      id: Number(id),
      deletedExternalUserCount: users.length,
    };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function listClientUsers(clientId) {
  return userService.listExternalUsersByClient(Number(clientId));
}

async function createClientUser(clientId, payload) {
  return userService.createExternalUserForClient(Number(clientId), payload);
}
async function removeClientProject(id, payload) {
  const fields = []; 
  const updateBy = payload.updateBy; // This should ideally come from the authenticated user context
  const params = [updateBy];
  const [result] = await pool.execute(
    `
      UPDATE project
      SET clientId = '', updateDate = NOW(), updateBy = ?, status = 0
      WHERE id = ? AND presence = 1
    `,
    [...params, payload.id]
  );

  if (!result.affectedRows) {
    const error = new Error('Project not found');
    error.statusCode = 404;
    throw error;
  }

  return getClientDetail(id);
}

async function listClientUsersByProject(clientId, projectId) {
  console.log('Listing users for clientId:', clientId, 'and projectId:', projectId);
 const [rows] = await pool.execute(
    `
      SELECT u.id, u.email, CONCAT(u.firstName,' ', u.lastName) AS 'name', u.phone, u.mobile,
      IFNULL( t.existing, FALSE) AS 'existing' , u.division, u.position
    FROM user AS u
    LEFT JOIN (
    SELECT userId AS 'id', TRUE AS existing
    FROM project_contact WHERE projectId = ? AND presence = 1
    ) AS t ON t.id = u.id
    WHERE u.presence = 1 AND u.clientId = ? 

    `,
    [projectId, clientId]
  );

  return rows;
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

async function getClientForUpdate(id) {
  const [rows] = await pool.execute(
    'SELECT id FROM client WHERE id = ? AND presence = 1 LIMIT 1',
    [id]
  );

  if (!rows[0]) {
    const error = new Error('Client not found');
    error.statusCode = 404;
    throw error;
  }

  return rows[0];
}

async function listClientProducts(id) {
  await getClientForUpdate(id);

  const [rows] = await pool.execute(
    `
      SELECT
        p.id, p.name, p.parentId, p.status, p.presence,
        CASE WHEN cp.id IS NOT NULL THEN 1 ELSE 0 END AS checked
      FROM product p
      LEFT JOIN client_product cp
        ON cp.productId = p.id AND cp.clientId = ? AND cp.presence = 1
      WHERE p.parentId = 0 AND p.presence = 1
      ORDER BY p.name ASC, p.id ASC
    `,
    [id]
  );

  return rows;
}

async function saveClientProducts(id, payload, actorId) {
  await getClientForUpdate(id);

  const productIds = normalizeProductIds(payload || {});
  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    await connection.execute(
      `
        UPDATE client_product
        SET presence = 0, updateDate = NOW(), updateBy = ?
        WHERE clientId = ? AND presence = 1
      `,
      [actorId, id]
    );

    for (const productId of productIds) {
      await connection.execute(
        `
          INSERT INTO client_product (
            clientId, productId, status, presence, inputDate, inputBy, updateDate, updateBy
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

  return listClientProducts(id);
}

async function listClientsWithoutProducts() {
  const [rows] = await pool.execute(
    `
      SELECT
        c.*,
        i.name as industryName
      FROM client c
      LEFT JOIN industry i ON c.industryId = i.id
      WHERE c.presence = 1
        AND NOT EXISTS (
          SELECT 1
          FROM client_product cp
          WHERE cp.clientId = c.id AND cp.presence = 1
        )
      ORDER BY c.id ASC
    `
  );

  return rows;
}

module.exports = {
  listClients,
  getClientDetail,
  createClient,
  updateClient,
  deleteClient,
  listClientUsers,
  createClientUser,
  listClientProjects,
  removeClientProject,
  listClientUsersByProject,
  listClientProducts,
  saveClientProducts,
  listClientsWithoutProducts,
};
