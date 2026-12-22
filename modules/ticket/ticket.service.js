const { pool } = require('../../config/db');
const { runningNumber } = require('../../helpers/autoNumber');
const { renderAndSanitize } = require('../../helpers/editorjsHtml');
const PREFIX_SERVER = process.env.PREFIX_SERVER || '/api';

function parseNonNegativeNumber(value, fieldName) {
  const parsed = Number(value);

  if (!Number.isFinite(parsed) || parsed < 0) {
    const error = new Error(`${fieldName} must be a non-negative number`);
    error.statusCode = 400;
    throw error;
  }

  return parsed;
}

function parseOptionalNumber(value, fieldName) {
  if (value === undefined || value === null || value === '') {
    return null;
  }

  return parseNonNegativeNumber(value, fieldName);
}

async function buildTicketId(inputId) {
  if (inputId && String(inputId).trim()) {
    return String(inputId).trim();
  }

  return runningNumber('task');
}

function validateRequiredCreateFields(payload) {
  const requiredFields = [
    'ticketTypeId',
    'title',
    'description',
    'projectId',
    'submitBy',
    'submitDate',
    'targetCompletionDate',
    'assignTo',
    'ticketStatusId',
  ];

  const missing = requiredFields.filter((field) => payload[field] === undefined || payload[field] === null || payload[field] === '');

  if (missing.length) {
    const error = new Error(`Missing required fields: ${missing.join(', ')}`);
    error.statusCode = 400;
    throw error;
  }
}

function normalizeCreatePayload(payload) {


  return {
    ticketTypeId: parseNonNegativeNumber(payload.ticketTypeId, 'ticketTypeId'),

    title: String(payload.title || '').trim(),
    description: String(payload.description || '').trim(),
    projectId: String(payload.projectId).trim(),
    submitBy: payload.submitBy,
    submitDate: payload.submitDate,
    targetCompletionDate: payload.targetCompletionDate,
    assignTo: payload.assignTo,
    actualCompletionDate: payload.actualCompletionDate || payload.targetCompletionDate,
    ticketStatusId: parseNonNegativeNumber(payload.ticketStatusId, 'ticketStatusId'),
    ticketCategoryId: payload.ticketCategoryId,
    issueNo: String(payload.issueNo || '').trim(),
  };
}

// ---- Rich content (Editor.js): draft JSON + published HTML ----
// Nama kolom diambil HANYA dari map ini (tidak pernah dari input user) -> aman dari SQL injection.
const CONTENT_FIELD_MAP = {
  description: {
    json: 'descriptionJson',
    html: 'description',
    published: 'descriptionPublished',
    publishedDate: 'descriptionPublishedDate',
    publishedBy: 'descriptionPublishedBy',
  },
  taskSolution: {
    json: 'taskSolutionJson',
    html: 'taskSolution',
    published: 'taskSolutionPublished',
    publishedDate: 'taskSolutionPublishedDate',
    publishedBy: 'taskSolutionPublishedBy',
  },
};

function resolveContentField(field) {
  const key = String(field || '').trim();
  const map = CONTENT_FIELD_MAP[key];

  if (!map) {
    const error = new Error(`Invalid content field: ${field}. Allowed: ${Object.keys(CONTENT_FIELD_MAP).join(', ')}`);
    error.statusCode = 400;
    throw error;
  }

  return { key, ...map };
}

function parseJsonMaybe(value) {
  if (value === undefined || value === null) {
    return null;
  }

  if (typeof value === 'object') {
    return value;
  }

  const text = String(value).trim();
  if (!text) {
    return null;
  }

  try {
    return JSON.parse(text);
  } catch (e) {
    return null;
  }
}

async function listTickets(filters = {}) {
  const conditions = [];
  const params = [];
 

  let ticketTypeId = 1;


  const ticketTypeCondition = 't.ticketTypeId = ' + ticketTypeId;


   if (filters.projectId !== undefined) {
    conditions.push('t.projectId = ?');
    params.push(String(filters.projectId));
  } 


  if (filters.clientId !== undefined) {
    conditions.push('p.clientId = ?');
    params.push(String(filters.clientId));
  } 
  
 
    if (filters.userId != '' && filters.userId != undefined) {
      conditions.push('t.assignTo = ?');
      params.push(filters.userId || '');
    }
 

  

  // Optional: only show tickets whose project product matches the current user's products.
  const matchUserProduct =
    filters.matchUserProduct === '1' ||
    filters.matchUserProduct === 1 ||
    filters.matchUserProduct === true;

  if (matchUserProduct) {
    conditions.push(
      `EXISTS (
        SELECT 1
        FROM user_product up
        WHERE up.productId = p.productId AND up.userId = ? AND up.presence = 1
      )`
    );
    params.push(filters.userId || '');
  }

  if (filters.issueNo !== undefined && String(filters.issueNo).trim() !== '') {
    conditions.push('t.issueNo = ?');
    params.push(String(filters.issueNo).trim());
  }

  if (filters.keyword) {
    conditions.push('(t.id LIKE ? OR t.title LIKE ? OR t.crNoRef LIKE ? OR t.issueNo LIKE ?)');
    params.push(`%${filters.keyword}%`, `%${filters.keyword}%`, `%${filters.keyword}%`, `%${filters.keyword}%`);
  }

  const whereClause = conditions.join(' AND ');

  let whereTicketStatus = '';
  const isClosedFilter = String(filters.closed || '').trim().toLowerCase() === 'true';
  if (
    filters.ticketStatusId !== undefined &&
    filters.ticketStatusId !== null &&
    String(filters.ticketStatusId).trim() !== ''
  ) {
    const ticketStatusId = Number(filters.ticketStatusId);

    if (!Number.isFinite(ticketStatusId)) {
      const error = new Error('ticketStatusId must be a valid number');
      error.statusCode = 400;
      throw error;
    }

    if (isClosedFilter || ticketStatusId === 1) {
      whereTicketStatus = ' AND t.ticketStatusId < ? ';
      params.push(900);
    } else {
      whereTicketStatus = ' AND t.ticketStatusId = ? ';
      params.push(ticketStatusId);
    }
  } else if (isClosedFilter) {
    whereTicketStatus = ' AND t.ticketStatusId < ? ';
    params.push(900);
  }
  const q = `
      SELECT t.id, t.title, t.projectId, t.submitDate, t.targetCompletionDate, t.ticketStatusId, t.ticketCategoryId,
        tt.name AS ticketTypeName,
        ts.name AS ticketStatusName,
        p.name AS projectName,
        CONCAT(tc2.name, ' - ', tc.name) AS ticketCategoryName,
        c.name AS clientName, tc2.name AS parentCategoryName,
        c.id AS clientId,
        t.assignTo, CONCAT(u.firstName, ' ', u.lastName) AS assignToName,
        (SELECT MAX(inputDate) FROM ticket_logs WHERE ticketId = t.id) AS lastActivityDate,
        (SELECT CONCAT(u2.firstName, ' ', u2.lastName) FROM ticket_logs AS tl LEFT JOIN user AS u2 ON u2.id = tl.inputBy WHERE tl.ticketId = t.id ORDER BY tl.inputDate DESC LIMIT 1) AS lastActivityByName
      FROM ticket t
      LEFT JOIN ticket_type tt ON tt.id = t.ticketTypeId
      LEFT JOIN ticket_status ts ON ts.id = t.ticketStatusId 
      left join project AS p ON p.id = t.projectId
      left join ticket_categories AS tc ON tc.id = t.ticketCategoryId
      left join ticket_categories AS tc2 ON tc2.id = p.ticketCategoriesParentId
      left join client AS c ON c.id = p.clientId
      left join user AS u ON u.id = t.assignTo
      WHERE t.presence = 1 AND ${ticketTypeCondition} AND (
      ${whereClause}
      ${whereTicketStatus} )  AND t.ticketStatusId < 900
      ORDER BY t.inputDate DESC
    `;
  const [rows] = await pool.execute(
    q,
    params
  );

  

  return rows;
}

async function getTicketDetail(id) {
  const [rows] = await pool.execute(
    `
      SELECT t.*,
        tt.name AS ticketTypeName,
        ts.name AS ticketStatusName,  p.name AS projectName,
        d.name AS productName, c.name AS clientName, pt.name AS projectType,
        CONCAT(u.firstName, ' ',u.lastName) AS 'submitByName',
        tc.name as 'ticketCategory',
        p2.name as 'productChildName' 
        FROM ticket t
          LEFT JOIN ticket_type tt ON tt.id = t.ticketTypeId
          LEFT JOIN ticket_status ts ON ts.id = t.ticketStatusId
          LEFT JOIN project AS p ON p.id = t.projectId
          LEFT JOIN product AS d ON d.id = p.productId
          LEFT JOIN client AS c ON c.id = p.clientId
          LEFT JOIN project_type AS pt ON pt.id = p.projectTypeId
          LEFT JOIN user AS u ON u.id = t.submitBy
          left join ticket_categories as tc on t.ticketCategoryId = tc.id
          left join product as p2 on p2.id = t.productChildId
      WHERE t.id = ? AND t.presence = 1
      LIMIT 1
    `,
    [id]
  );

  const [categoryRows] = await pool.execute(
    `
      SELECT p.ticketCategoriesParentId , c.name
      FROM project AS p 
      LEFT JOIN ticket_categories AS c ON c.id = p.ticketCategoriesParentId
      WHERE p.id = ?
    `,
    [rows[0]?.projectId]
  );

  if (categoryRows.length > 0) {
    rows[0].ParentCategoryName = categoryRows[0].name;
    rows[0].ticketCategoriesParentId = categoryRows[0].ticketCategoriesParentId;
  }



  const row = rows[0];


  if (!row) {
    const error = new Error('Ticket not found');
    error.statusCode = 404;
    throw error;
  }

  return row;
}
async function getTicketLogs(id) {
  const [rows] = await pool.execute(
    `
   SELECT t.* , 
      CONCAT(u.firstName, ' ', u.lastName) AS 'inputName',
      CONCAT(u2.firstName, ' ', u2.lastName) AS 'updateName',
      t.parentId, t2.description as 'replyFrom'
        FROM ticket_logs AS t
      LEFT JOIN user AS u ON u.id = t.inputBy 
      LEFT JOIN user AS u2 ON u2.id = t.updateBy
      left join ticket_logs as t2 on t2.id = t.parentId
    WHERE t.presence = 1 AND t.ticketId = ?
    ORDER BY t.inputDate DESC
    `,
    [id]
  );

  const [rowsImgs] = await pool.execute(
    `
    SELECT  *
    FROM ticket_logs_attachments 
    WHERE  ticketId = ?
    ORDER BY id ASC
    `,
    [id]
  );

  const row = rows;
  const data = {
    logs: rows,
    img: rowsImgs
  }


  // Merge img ke dalam setiap log berdasarkan ticketLogId
  const logs = rows.map((log) => ({
    ...log,
    attachments: rowsImgs.filter((img) => img.ticketLogId === log.id),
  }));

  if (!row) {
    const error = new Error('Ticket not found');
    error.statusCode = 404;
    throw error;
  }

  return logs;
}

async function createTicket(payload) {
  const data = normalizeCreatePayload(payload);
  const generatedId = await buildTicketId(payload.id); 
 
  await pool.execute(
    `
      INSERT INTO ticket (
        id, ticketTypeId, issueNo, title, description, projectId,
        submitBy, submitDate, targetCompletionDate, assignTo, 
        actualCompletionDate, ticketStatusId, ticketCategoryId,
        presence, inputDate, inputBy, updateDate, updateBy,
        productChildId
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
      1, NOW(), '1', NOW(), '1',?)
    `,
    [
      generatedId,
      data.ticketTypeId,
      data.issueNo,
      data.title,
      data.description,
      data.projectId,
      data.submitBy,
      data.submitDate,
      data.targetCompletionDate,
      data.assignTo,
      data.actualCompletionDate,
      1,
      data.ticketCategoryId,
      payload.productChildId
    ]
  );

  return getTicketDetail(generatedId);
}

 
async function createTicketLog(payload, files = [], req,submitBy) { 
  const data = payload;

  if (!String(data.starDateTime || '').trim() || !String(data.closeDateTime || '').trim()) {
    const error = new Error('starDateTime and closeDateTime are required');
    error.statusCode = 400;
    throw error;
  }

  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();

    // 1. Insert ticket_logs
    const logQuery = `
      INSERT INTO ticket_logs (
        ticketId, description, parentId, starDateTime, closeDateTime,
        presence, inputDate, inputBy, updateDate, updateBy
      )
      VALUES (
        ?, ?, ?, IFNULL(?, NOW()), IFNULL(?, NOW()),
        1, NOW(), ?, NOW(), ?
      )
    `;

    const logParams = [
      data.ticketId,
      data.description,
      data.parentId || '',
      data.starDateTime,
      data.closeDateTime,
      submitBy,
      submitBy,
    ];

    const [logResult] = await conn.execute(logQuery, logParams);
    const ticketLogId = logResult.insertId;

    // 2. Insert attachments kalau ada file
    if (files.length > 0) {
      const attachmentQuery = `
        INSERT INTO ticket_logs_attachments (
          ticketId,
           ticketLogId, originalName, filename,
          mimetype, size, url,
          inputDate, inputBy
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, NOW(), ?)
      `;

      for (const file of files) {
        const fileUrl = `${req.protocol}://${req.get('host')}${PREFIX_SERVER}/uploads/${file.filename}`;

        await conn.execute(attachmentQuery, [
          data.ticketId,
          ticketLogId,
          file.originalname,
          file.filename,
          file.mimetype,
          file.size,
          fileUrl,
          submitBy,
        ]);
      }
    }

    await conn.commit();

    return {
      ticketLogId,
      ticketId: data.ticketId,
      totalAttachments: files.length,
    };

  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}



async function updateTicket(id, payload, submitBy) {
  const fields = [];

  // Module (productChildId) hanya boleh diubah bila ticket belum terhubung
  // ke issue/case, yaitu issueNo masih kosong ('' / NULL).
  const hasProductChildId =
    payload.productChildId !== undefined && payload.productChildId !== null;

  const q = `
 
  UPDATE ticket
  SET   
    assignTo = ?, 
    targetCompletionDate = ?,
    ticketStatusId = ?,
    actualCompletionDate = ?,
    description = ?,
    taskSolution = ?,
    title = ?,
    ticketCategoryId = ?,
    ${hasProductChildId ? "productChildId = IF(issueNo IS NULL OR TRIM(issueNo) = '', ?, productChildId)," : ''}
    updateDate = NOW(),
    updateBy = ?
  WHERE id = ? AND presence = 1
`;

  const params = [
    String(payload.assignTo || '').trim(),
    payload.targetCompletionDate || null,
    parseNonNegativeNumber(payload.ticketStatusId, 'ticketStatusId'),
    payload.actualCompletionDate || null,
    String(payload.description || '').trim(),
    String(payload.taskSolution || '').trim(),
    String(payload.title || '').trim(),
    payload.ticketCategoryId,
    ...(hasProductChildId ? [String(payload.productChildId || '').trim()] : []),
    submitBy,
    id,
  ]; 
  const [result] = await pool.execute(q, params);


  const qt = `
   SELECT  TIMESTAMPDIFF(MINUTE,   submitDate, actualCompletionDate) / 60  AS totalHour
    FROM ticket WHERE id = '${id}' 
  `;

  const [totalHour] = await pool.execute(qt);
  
 const qu = ` 
  UPDATE ticket
    SET    actualWorkingHour = ?
    WHERE id = ?
  `; 
  const params2 = [
    totalHour[0].totalHour,
    id
  ]; 
  const [result2] = await pool.execute(qu, params2);


  if (payload.wasAssignTo !== payload.assignTo) {
    const [history] = await pool.execute(
      `
      SELECT id, concat(firstName, ' ', lastName) AS name FROM user WHERE id = ?
      UNION 
       SELECT id, concat(firstName, ' ', lastName) AS name FROM user WHERE id = ?
    `,
      [payload.wasAssignTo, payload.assignTo]
    );

    const description = 'Update Assignee from <strong>' + history[0]['name'] + '</strong> To  <strong>' + history[1]['name'] + '</strong> ';

    const q = `
      INSERT INTO ticket_logs (
        ticketId, description, starDateTime, closeDateTime,
        presence, inputDate, inputBy, updateDate, updateBy
      )
      VALUES (
        ?, ?, IFNULL(?, NOW()), IFNULL(?, NOW()),
        1, NOW(),  '${submitBy}', NOW(),  '${submitBy}'
      )
    `;
    const obj = [
      id,
      description
      , null
      , null
    ];


    await pool.execute(q, obj);
  }

  if (payload.wasTicketStatusId != payload.ticketStatusId) {
    const [history] = await pool.execute(
      `
      SELECT id, name FROM ticket_status WHERE id = ?
      UNION 
      SELECT id,name FROM ticket_status WHERE id = ?
    `,
      [payload.wasTicketStatusId, payload.ticketStatusId]
    );

    const description = 'Update Status from <strong>' + history[0]['name'] + '</strong> To  <strong>' + history[1]['name'] + '</strong> ';

    const q = `
      INSERT INTO ticket_logs (
        ticketId, description, starDateTime, closeDateTime,
        presence, inputDate, inputBy, updateDate, updateBy
      )
      VALUES (
        ?, ?, IFNULL(?, NOW()), IFNULL(?, NOW()),
        1, NOW(),  '${submitBy}', NOW(),  '${submitBy}'
      )
    `;
    const obj = [
      id,
      description
      , null
      , null
    ]; 

    await pool.execute(q, obj);
  }

  if (!result.affectedRows) {
    const error = new Error('Ticket not found');
    error.statusCode = 404;
    throw error;
  }

  return true;
}

async function updateTicketStatus(id, ticketStatusId, submitBy) {
  const statusId = parseNonNegativeNumber(ticketStatusId, 'ticketStatusId');

  if (!Number.isInteger(statusId) || statusId < 1) {
    const error = new Error('ticketStatusId must be a positive integer');
    error.statusCode = 400;
    throw error;
  }

  const [existing] = await pool.execute(
    `SELECT id, ticketStatusId FROM ticket WHERE id = ? AND presence = 1 LIMIT 1`,
    [String(id)]
  );

  if (!existing.length) {
    const error = new Error('Ticket not found');
    error.statusCode = 404;
    throw error;
  }

  const previousStatusId = existing[0].ticketStatusId;

  await pool.execute(
    `
      UPDATE ticket
      SET ticketStatusId = ?, updateDate = NOW(), updateBy = ?
      WHERE id = ? AND presence = 1
    `,
    [statusId, String(submitBy || ''), String(id)]
  );

  if (Number(previousStatusId) !== statusId) {
    const [history] = await pool.execute(
      `
        SELECT id, name FROM ticket_status WHERE id = ?
        UNION
        SELECT id, name FROM ticket_status WHERE id = ?
      `,
      [previousStatusId, statusId]
    );

    const previousRow = history.find((row) => Number(row.id) === Number(previousStatusId));
    const nextRow = history.find((row) => Number(row.id) === statusId);

    const description =
      'Update Status from <strong>' +
      (previousRow?.name ?? previousStatusId) +
      '</strong> To  <strong>' +
      (nextRow?.name ?? statusId) +
      '</strong> ';

    await pool.execute(
      `
        INSERT INTO ticket_logs (
          ticketId, description, starDateTime, closeDateTime,
          presence, inputDate, inputBy, updateDate, updateBy
        )
        VALUES (
          ?, ?, IFNULL(?, NOW()), IFNULL(?, NOW()),
          1, NOW(), ?, NOW(), ?
        )
      `,
      [String(id), description, null, null, String(submitBy || ''), String(submitBy || '')]
    );
  }

  return { id: String(id), ticketStatusId: statusId };
}

async function submitRateService(id, payload) {
  const fields = [];

  const q = `
  UPDATE ticket
  SET    
    taskSolution = ?,
    rating = ?,
    ratesBy = ?,
    updateDate = NOW(),
    updateBy = ?
  WHERE id = ? AND presence = 1
`;

  const params = [
    String(payload.taskSolution || '').trim(),
    String(payload.rating || '').trim(),
    payload.updateBy,
    payload.updateBy,
    id,
  ];
 
  const [result] = await pool.execute(q, params);

  if (!result.affectedRows) {
    const error = new Error('Ticket not found');
    error.statusCode = 404;
    throw error;
  }

  return getTicketDetail(id);
}

async function deleteTicket(id) {
  const [result] = await pool.execute(
    `
      UPDATE ticket
      SET presence = 0, updateDate = NOW(), updateBy = 1
      WHERE id = ? AND presence = 1
    `,
    [id]
  );

  if (!result.affectedRows) {
    const error = new Error('Ticket not found');
    error.statusCode = 404;
    throw error;
  }

  return { id };
}



async function getContent(id, field) {
  const f = resolveContentField(field);

  const [rows] = await pool.execute(
    `
      SELECT id,
        ${f.json} AS contentJson,
        ${f.html} AS contentHtml,
        ${f.published} AS published,
        ${f.publishedDate} AS publishedDate,
        ${f.publishedBy} AS publishedBy
      FROM ticket
      WHERE id = ? AND presence = 1
      LIMIT 1
    `,
    [id]
  );

  if (!rows[0]) {
    const error = new Error('Ticket not found');
    error.statusCode = 404;
    throw error;
  }

  const row = rows[0];

  return {
    field: f.key,
    json: parseJsonMaybe(row.contentJson),
    html: row.contentHtml || '',
    published: Number(row.published) === 1,
    publishedDate: row.publishedDate || null,
    publishedBy: row.publishedBy || null,
  };
}

async function saveContentDraft(id, field, jsonValue, actorId = 1) {
  const f = resolveContentField(field);

  let jsonString;

  if (jsonValue === undefined || jsonValue === null) {
    jsonString = '';
  } else if (typeof jsonValue === 'object') {
    jsonString = JSON.stringify(jsonValue);
  } else {
    const raw = String(jsonValue).trim();

    if (raw) {
      try {
        JSON.parse(raw);
      } catch (e) {
        const error = new Error('json must be valid JSON');
        error.statusCode = 400;
        throw error;
      }
    }

    jsonString = raw;
  }

  const [result] = await pool.execute(
    `
      UPDATE ticket
      SET ${f.json} = ?, ${f.published} = 0, updateDate = NOW(), updateBy = ?
      WHERE id = ? AND presence = 1
    `,
    [jsonString, String(actorId || 1), id]
  );

  if (!result.affectedRows) {
    const error = new Error('Ticket not found');
    error.statusCode = 404;
    throw error;
  }

  return getContent(id, field);
}

async function publishContent(id, field, actorId = 1) {
  const f = resolveContentField(field);

  const [rows] = await pool.execute(
    `SELECT ${f.json} AS contentJson FROM ticket WHERE id = ? AND presence = 1 LIMIT 1`,
    [id]
  );

  if (!rows[0]) {
    const error = new Error('Ticket not found');
    error.statusCode = 404;
    throw error;
  }

  const json = parseJsonMaybe(rows[0].contentJson);

  if (!json) {
    const error = new Error('Tidak ada konten JSON untuk dipublish. Simpan draft terlebih dahulu.');
    error.statusCode = 400;
    throw error;
  }

  let html;

  try {
    html = renderAndSanitize(json);
  } catch (e) {
    const error = new Error('Konten JSON tidak valid untuk di-render');
    error.statusCode = 400;
    throw error;
  }

  await pool.execute(
    `
      UPDATE ticket
      SET ${f.html} = ?, ${f.published} = 1,
          ${f.publishedDate} = NOW(), ${f.publishedBy} = ?,
          updateDate = NOW(), updateBy = ?
      WHERE id = ? AND presence = 1
    `,
    [html, String(actorId || 1), String(actorId || 1), id]
  );

  return getContent(id, field);
}

module.exports = {
  listTickets,
  getTicketDetail,
  createTicket,
  createTicketLog,
  updateTicket,
  updateTicketStatus,
  deleteTicket,
  getTicketLogs,
  submitRateService,
  getContent,
  saveContentDraft,
  publishContent,
};
