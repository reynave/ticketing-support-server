const { pool } = require('../../config/db');
const { runningNumber } = require('../../helpers/autoNumber');
const PREFIX_SERVER = process.env.PREFIX_SERVER || '/api';
const CASE_TYPE_ID = 2;
const TASK_TYPE_ID = 1;
// Panjang kolom `ticket.id` = VARCHAR(50), jadi ID case wajib muat di angka ini.
const TICKET_ID_MAX_LENGTH = 50;
// Batas percobaan saat mencari nomor urut ID case yang belum terpakai.
const CASE_ID_MAX_ATTEMPT = 1000;
// Digit minimum nomor urut case diambil dari global_setting id = 10 (name 'digit').
const CASE_RUNNING_DIGIT_SETTING_ID = 10;
const DEFAULT_CASE_RUNNING_DIGIT = 4;
const MAX_CASE_RUNNING_DIGIT = 10;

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

/**
 * Validasi & normalisasi datetime MySQL ("YYYY-MM-DD HH:mm:ss").
 *
 * Sengaja TIDAK memakai `new Date(string)` untuk memvalidasi, karena JS
 * melakukan rollover diam-diam (mis. '2026-02-31' jadi 3 Maret) sehingga
 * tanggal tidak valid lolos. Komponennya dicocokkan ulang satu per satu.
 */
function parseSqlDateTime(value, fieldName) {
  const raw = String(value ?? '').trim();

  if (!raw) {
    const error = new Error(`${fieldName} is required`);
    error.statusCode = 400;
    throw error;
  }

  const match = raw.match(
    /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/,
  );

  if (!match) {
    const error = new Error(
      `${fieldName} must use YYYY-MM-DD HH:mm:ss format`,
    );
    error.statusCode = 400;
    throw error;
  }

  const [, year, month, day, hour, minute, second = '0'] = match;

  const date = new Date(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second),
    0,
  );

  const isSameComponents =
    date.getFullYear() === Number(year) &&
    date.getMonth() === Number(month) - 1 &&
    date.getDate() === Number(day) &&
    date.getHours() === Number(hour) &&
    date.getMinutes() === Number(minute) &&
    date.getSeconds() === Number(second);

  if (!isSameComponents) {
    const error = new Error(`${fieldName} is not a valid date/time`);
    error.statusCode = 400;
    throw error;
  }

  return `${year}-${month}-${day} ${hour}:${minute}:${String(second).padStart(2, '0')}`;
}

async function buildTicketId(inputId) {
  if (inputId && String(inputId).trim()) {
    return String(inputId).trim();
  }

  return runningNumber('issue');
}

async function buildTaskId(inputId) {
  if (inputId && String(inputId).trim()) {
    return String(inputId).trim();
  }

  return runningNumber('task');
}

/**
 * Membersihkan satu segmen ID case (kode client / kode project) agar aman
 * dipakai sebagai bagian dari ID: huruf besar, spasi dan karakter lain
 * diubah menjadi '-', lalu '-' berlebih di tepi dibuang.
 */
function sanitizeCaseIdSegment(value) {
  return String(value ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Menyusun nomor urut case dengan padding nol di depan sesuai `digit`
 * (mis. digit 4: 1 -> '0001'). Nomor yang panjangnya sudah melebihi `digit`
 * dibiarkan apa adanya (49035 tetap '49035').
 */
function formatCaseRunningNumber(value, digit) {
  const safeDigit = Number.isFinite(Number(digit)) ? Math.trunc(Number(digit)) : 0;
  const running = String(value ?? '');

  if (safeDigit <= 0) {
    return running;
  }

  return running.padStart(safeDigit, '0');
}

/**
 * Membaca digit minimum nomor urut case dari `global_setting` id = 10
 * (name 'digit', contoh value '4'). Bila setting tidak ada / tidak valid,
 * dipakai default 4 digit.
 */
async function getCaseRunningDigit(connection) {
  const [rows] = await connection.execute(
    `
      SELECT value
      FROM global_setting
      WHERE id = ?
      LIMIT 1
    `,
    [CASE_RUNNING_DIGIT_SETTING_ID]
  );

  const parsed = Number(rows[0]?.value ?? NaN);

  if (!Number.isFinite(parsed) || parsed < 0) {
    return DEFAULT_CASE_RUNNING_DIGIT;
  }

  // Dibatasi supaya salah isi setting tidak membuat ID melebihi panjang kolom.
  return Math.min(Math.trunc(parsed), MAX_CASE_RUNNING_DIGIT);
}

/**
 * Menyusun ID case dengan pola CODE_CLIENT.PROJECT_CODE.YY.RUNNING.
 * TAHUN memakai 2 digit terakhir tahun berjalan (2026 -> 26) dan RUNNING
 * dipad dengan nol sesuai `global_setting.digit` (minimal 4 digit).
 *
 * Karena `ticket.id` hanya VARCHAR(50), kedua segmen kode dipangkas
 * bergantian dari sisi kanan (dimulai dari yang paling panjang) sampai
 * ID muat. Nomor urut di akhir tidak pernah dipotong.
 */
function composeCaseId(clientSegment, projectSegment, runningNumberValue, digit) {
  const yearSuffix = String(new Date().getFullYear()).slice(-2);
  const running = formatCaseRunningNumber(runningNumberValue, digit);
  const separatorLength = 3; // tiga titik pemisah antar segmen
  const maxContentLength =
    TICKET_ID_MAX_LENGTH - yearSuffix.length - running.length - separatorLength;

  let client = clientSegment || 'CLIENT';
  let project = projectSegment || 'PROJECT';

  if (maxContentLength < 2) {
    const error = new Error('case id pattern is too long for ticket id column');
    error.statusCode = 400;
    throw error;
  }

  while (client.length + project.length > maxContentLength) {
    if (client.length >= project.length && client.length > 1) {
      client = client.slice(0, -1);
    } else if (project.length > 1) {
      project = project.slice(0, -1);
    } else {
      break;
    }
  }

  return `${client}.${project}.${yearSuffix}.${running}`;
}

/**
 * Membentuk ID case berikutnya untuk sebuah project sekaligus menaikkan
 * `project.runningNumber`.
 *
 * WAJIB dipanggil di dalam transaksi yang sama dengan INSERT `ticket`
 * (baris project dikunci `FOR UPDATE`) supaya nomor urut tidak dobel ketika
 * ada dua request create case bersamaan.
 */
async function nextCaseId(connection, projectId) {
  const normalizedProjectId = String(projectId ?? '').trim();

  if (!normalizedProjectId) {
    const error = new Error('projectId is required');
    error.statusCode = 400;
    throw error;
  }

  const [projectRows] = await connection.execute(
    `
      SELECT id, code, runningNumber, clientId
      FROM project
      WHERE id = ?
      LIMIT 1
      FOR UPDATE
    `,
    [normalizedProjectId]
  );

  const project = projectRows[0];

  if (!project) {
    const error = new Error(`project not found: ${normalizedProjectId}`);
    error.statusCode = 400;
    throw error;
  }

  // CODE_CLIENT diambil dari client milik project terkait.
  let clientSegment = '';

  if (String(project.clientId ?? '').trim()) {
    const [clientRows] = await connection.execute(
      `
        SELECT id, code
        FROM client
        WHERE id = ?
        LIMIT 1
      `,
      [String(project.clientId).trim()]
    );

    const client = clientRows[0];

    if (client) {
      clientSegment = sanitizeCaseIdSegment(client.code) || sanitizeCaseIdSegment(client.id);
    }
  }

  // PROJECT_CODE memakai `project.code`; kalau masih kosong pakai `project.id`.
  const projectSegment =
    sanitizeCaseIdSegment(project.code) || sanitizeCaseIdSegment(project.id);

  // Digit minimum nomor urut (global_setting id = 10), dipakai untuk padding '0001'.
  const digit = await getCaseRunningDigit(connection);
  let running = Number(project.runningNumber || 0);

  // Kode client/project bisa sama antar project, jadi pastikan ID belum terpakai
  // dengan menaikkan nomor urut sampai dapat ID yang bebas.
  for (let attempt = 0; attempt < CASE_ID_MAX_ATTEMPT; attempt += 1) {
    running += 1;

    const candidateId = composeCaseId(clientSegment, projectSegment, running, digit);
    const [existingRows] = await connection.execute(
      `SELECT id FROM ticket WHERE id = ? LIMIT 1`,
      [candidateId]
    );

    if (!existingRows.length) {
      await connection.execute(
        `UPDATE project SET runningNumber = ? WHERE id = ?`,
        [running, project.id]
      );

      return candidateId;
    }
  }

  const error = new Error('failed to generate a unique case id');
  error.statusCode = 409;
  throw error;
}

async function assertCaseExists(caseId) {
  const [rows] = await pool.execute(
    `
      SELECT id
      FROM ticket
      WHERE id = ? AND presence = 1 AND ticketTypeId = ?
      LIMIT 1
    `,
    [caseId, CASE_TYPE_ID]
  );

  if (!rows[0]) {
    const error = new Error('Case not found');
    error.statusCode = 404;
    throw error;
  }
}

async function listRelatedTasks(caseId) {
  await assertCaseExists(caseId);

  const [rows] = await pool.execute(
    `
      SELECT t.*,
       ts.name AS ticketStatusName,  
       concat(u.firstName, ' ', u.lastName) AS assignToName,
       ts.color AS color
      FROM ticket t
      LEFT JOIN ticket_status ts ON ts.id = t.ticketStatusId
      left join user as u on u.id = t.assignTo
      WHERE t.presence = 1
        AND t.ticketTypeId = ?
        AND t.issueNo = ?
      ORDER BY t.inputDate DESC
    `,
    [TASK_TYPE_ID, caseId]
  );

  return rows;
}

async function createRelatedTask(caseId, payload) {
  await assertCaseExists(caseId);

  const requiredFields = [
    'title',
    'description',
    'projectId',
    'submitBy',
    'submitDate',
    'targetCompletionDate',
    'assignTo',
    'ticketStatusId',
    'productChildId',
  ];

  const missing = requiredFields.filter(
    (field) =>
      payload[field] === undefined || payload[field] === null || payload[field] === '',
  );

  if (missing.length) {
    const error = new Error(`Missing required fields: ${missing.join(', ')}`);
    error.statusCode = 400;
    throw error;
  }

  const generatedId = await buildTaskId(payload.id);
  const ticketCategoryId =
    payload.ticketCategoryId === undefined ||
      payload.ticketCategoryId === null ||
      payload.ticketCategoryId === ''
      ? null
      : parseOptionalNumber(payload.ticketCategoryId, 'ticketCategoryId');

  await pool.execute(
    `
      INSERT INTO ticket (
        id, ticketTypeId, issueNo, title, description, projectId,
        submitBy, submitDate, targetCompletionDate, assignTo,
        actualCompletionDate, ticketStatusId, ticketCategoryId, productChildId,
        presence, inputDate, inputBy, updateDate, updateBy
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NOW(), ?, NOW(), ?)
    `,
    [
      generatedId,
      TASK_TYPE_ID,
      caseId,
      String(payload.title || '').trim(),
      String(payload.description || '').trim(),
      String(payload.projectId || '').trim(),
      (payload.submitBy),
      payload.submitDate,
      payload.targetCompletionDate,
      (payload.assignTo),
      payload.actualCompletionDate || payload.targetCompletionDate,
      parseNonNegativeNumber(payload.ticketStatusId, 'ticketStatusId'),
      ticketCategoryId,
      (payload.productChildId),
      (payload.submitBy),
      (payload.submitBy),
    ]
  );

  const [rows] = await pool.execute(
    `
      SELECT t.*, ts.name AS ticketStatusName
      FROM ticket t
      LEFT JOIN ticket_status ts ON ts.id = t.ticketStatusId
      WHERE t.id = ? AND t.presence = 1 AND t.ticketTypeId = ?
      LIMIT 1
    `,
    [generatedId, TASK_TYPE_ID]
  );

  return rows[0] || { id: generatedId };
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
    ticketTypeId: CASE_TYPE_ID,

    title: String(payload.title || '').trim(),
    description: String(payload.description || '').trim(),
    projectId: String(payload.projectId).trim(),
    submitBy: payload.submitBy,
    submitDate: payload.submitDate,
    targetCompletionDate: payload.targetCompletionDate,
    assignTo: payload.assignTo,
    actualCompletionDate: payload.actualCompletionDate || payload.targetCompletionDate,
    ticketStatusId: parseNonNegativeNumber(payload.ticketStatusId, 'ticketStatusId'),
    ticketCategoryId: payload.ticketCategoryId !== undefined ? parseOptionalNumber(payload.ticketCategoryId, 'ticketCategoryId') : null,
    severityId: payload.severityId !== undefined ? parseOptionalNumber(payload.severityId, 'severityId') : null,
  };
}

async function listTickets(filters = {}) {
 
  const conditions = [];
  const params = [];
  
  // ticketTypeId = 2 artinya CASES
  conditions.push('t.ticketTypeId = 2'); 

     if (filters.projectId !== undefined) {
    conditions.push('t.projectId = ?');
    params.push(String(filters.projectId));
  } 

  
  if (filters.clientId !== undefined) {
    conditions.push('p.clientId = ?');
    params.push(String(filters.clientId));
  } 
  if(filters.userId != '' && filters.userId != undefined) { 
    conditions.push('t.assignTo = ?');
    params.push(filters.userId || '');
  }

 

  if (filters.assignTo !== undefined) {
    conditions.push('t.assignTo = ?');
    params.push(Number(filters.assignTo));
  }

  // Optional: only show cases whose project product matches the current user's products.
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
      whereTicketStatus = ' and t.ticketStatusId < ? ';
      params.push(900);
    } else {
      whereTicketStatus = ' and t.ticketStatusId = ? ';
      params.push(ticketStatusId);
    }
  } else if (isClosedFilter) {
    whereTicketStatus = ' and t.ticketStatusId < ? ';
    params.push(900);
  }

  // CASES
  const q = `
  -- CASES
    SELECT t.id, t.title, t.projectId, t.submitDate, t.targetCompletionDate, t.ticketStatusId, t.ticketCategoryId,
     
        tt.name AS ticketTypeName,
        ts.name AS ticketStatusName,
        ts2.name AS ticketSeverityName,
        ts2.color AS color,
        (
          SELECT COUNT(1)
          FROM ticket tk
          WHERE tk.presence = 1
            AND tk.ticketTypeId = ?
            AND tk.issueNo = t.id
        ) AS taskCount, p.name AS projectName,
         t.assignTo, CONCAT(u.firstName, ' ', u.lastName) AS assignToName,
         c.name AS clientName, 
            c.id AS clientId,
          tc2.name AS parentCategoryName,
              CONCAT(tc2.name, ' - ', tc.name) AS ticketCategoryName
      FROM ticket t
      LEFT JOIN ticket_type tt ON tt.id = t.ticketTypeId
      LEFT JOIN ticket_status ts ON ts.id = t.ticketStatusId
      LEFT JOIN ticket_severity ts2 ON ts2.id = t.ticketSeverityId
      left join project as p on p.id = t.projectId
      LEFT JOIN user AS u ON u.id = t.assignTo
      left join client AS c ON c.id = p.clientId
      left join ticket_categories AS tc ON tc.id = t.ticketCategoryId
      left join ticket_categories AS tc2 ON tc2.id = p.ticketCategoriesParentId
      WHERE t.presence = 1 and (${whereClause}
      ${whereTicketStatus} )  AND t.ticketStatusId < 900
      ORDER BY t.inputDate DESC
    `; 
  const [rows] = await pool.execute(
    q,
    [TASK_TYPE_ID, ...params]
  );

console.log(q, params);
  return rows;
}

async function listTicketsForClient(filters = {}) {
 

  const conditions = ['t.ticketTypeId = 2', 't.ticketStatusId <= 900', 't.presence = 1'];
  const params = [String(filters.userId || '')];

  if (filters.keyword) {
    conditions.push('(t.id LIKE ? OR t.title LIKE ? OR t.crNoRef LIKE ? OR t.issueNo LIKE ?)');
    params.push(`%${filters.keyword}%`, `%${filters.keyword}%`, `%${filters.keyword}%`, `%${filters.keyword}%`);
  }

  const whereClause = conditions.join(' AND ');

  const q = `
    SELECT t.id, t.projectId, a.userId, t.title,   t.assignTo, CONCAT(u.firstName,' ',u.lastName) AS assignToName, 
    a.name AS projectName, t.ticketSeverityId, 
    s.name AS ticketSeverityName, t.ticketStatusId, ts.name AS ticketStatusName, t.submitDate
    FROM ticket AS t
    INNER JOIN (
      SELECT c.id, c.userId, c.projectId, p.name AS name
      FROM project_contact AS c
      LEFT JOIN project AS p ON p.id = c.projectId
      WHERE c.userId = ? AND p.presence = 1 AND c.presence = 1
    ) AS a ON a.projectId = t.projectId
    LEFT JOIN ticket_severity AS s ON s.id = t.ticketSeverityId
    LEFT JOIN user AS u ON u.id = t.assignTo 
    LEFT JOIN ticket_status AS ts ON ts.id = t.ticketStatusId 
    WHERE ${whereClause} and t.ticketStatusId < 900
    ORDER BY t.inputDate DESC
  `; 
  const [rows] = await pool.execute(q, params);

  return rows;
}
async function listTicketsForClientClosed(filters = {}) {
 

  const conditions = ['t.ticketTypeId = 2',   't.presence = 1'];
  const params = [String(filters.userId || '')];

  if (filters.keyword) {
    conditions.push('(t.id LIKE ? OR t.title LIKE ? OR t.crNoRef LIKE ? OR t.issueNo LIKE ?)');
    params.push(`%${filters.keyword}%`, `%${filters.keyword}%`, `%${filters.keyword}%`, `%${filters.keyword}%`);
  }

  const whereClause = conditions.join(' AND ');

  const q = `
    SELECT 
      t.id, t.projectId, a.userId, t.title,   t.assignTo, CONCAT(u.firstName,' ',u.lastName) AS assignToName, 
      a.name AS projectName, t.ticketSeverityId, 
      s.name AS ticketSeverityName, t.ticketStatusId, ts.name AS ticketStatusName, 
      t.submitDate, t.rating, t.ratesBy
    FROM ticket AS t
    INNER JOIN (
      SELECT c.id, c.userId, c.projectId, p.name AS name
      FROM project_contact AS c
      LEFT JOIN project AS p ON p.id = c.projectId
      WHERE c.userId = ? AND p.presence = 1 AND c.presence = 1
    ) AS a ON a.projectId = t.projectId
    LEFT JOIN ticket_severity AS s ON s.id = t.ticketSeverityId
    LEFT JOIN user AS u ON u.id = t.assignTo 
    LEFT JOIN ticket_status AS ts ON ts.id = t.ticketStatusId 
    WHERE ${whereClause} and t.ticketStatusId >= 900
    ORDER BY t.inputDate DESC
  `; 
  console.log('listTicketsForClientClosed', q);
  const [rows] = await pool.execute(q, params);

  return rows;
}

async function listTicketsForClientUser(projectId, userId) {

 
  const conditions = ['t.ticketTypeId = 2', 't.ticketStatusId <= 900', 't.presence = 1'];
  const params = [String(userId || '')];

  const whereClause = conditions.join(' AND ');

  const q = `
    SELECT t.id, t.projectId, a.userId
    FROM ticket AS t
    INNER JOIN (
      SELECT c.id, c.userId, c.projectId, p.name AS name
      FROM project_contact AS c
      LEFT JOIN project AS p ON p.id = c.projectId
      WHERE c.userId = ? AND p.presence = 1 AND c.presence = 1
    ) AS a ON a.projectId = t.projectId
    LEFT JOIN user AS u ON u.id = t.assignTo
    WHERE t.ticketTypeId = 2 AND t.ticketStatusId <= 900 AND t.presence = 1 and t.ticketStatusId < 900
    ORDER BY t.inputDate DESC 
  `;
 
  const [rows] = await pool.execute(q, params);

  return rows;
}



async function getTicketDetail(id) {
  const [rows] = await pool.execute(
    `
      SELECT t.*,
        tt.name AS ticketTypeName,
        ts.name AS ticketStatusName,
        d.name AS productName, c.name AS clientName, pt.name AS projectType, pt.ticketBased, p.name as projectName,
        CONCAT(u.firstName, ' ',u.lastName) AS 'submitByName',
        tc.name as 'ticketCategory', p2.name as 'productChildName',
        0 as taskCount,
        ts2.name AS ticketSeverityName, ts2.color AS color,
        concat(u2.firstName, ' ', u2.lastName) AS 'assignToName',
        '' AS 'ratesDetail',

        CASE t.lockTime
           WHEN 1 THEN t.responseHour
           ELSE (SELECT duration
          FROM ticket_solution_time 
          order by duration ASC
          LIMIT 1)
        END AS 'addHour',


        0 as 'allowVerification',
        '' as 'ticketSolutionTime' 
        
        FROM ticket t
        LEFT JOIN ticket_type tt ON tt.id = t.ticketTypeId
        LEFT JOIN ticket_status ts ON ts.id = t.ticketStatusId
        LEFT JOIN project AS p ON p.id = t.projectId
        LEFT JOIN product AS d ON d.id = p.productId
        LEFT JOIN client AS c ON c.id = p.clientId
        LEFT JOIN project_type AS pt ON pt.id = p.projectTypeId
        LEFT JOIN user AS u ON u.id = t.submitBy
        left join user as u2 on u2.id = t.assignTo
        left join ticket_categories as tc on t.ticketCategoryId = tc.id
        left join product as p2 on p2.id = t.productChildId
        left join ticket_severity as ts2 on ts2.id = t.ticketSeverityId
      WHERE t.id = ? AND t.presence = 1 AND t.ticketTypeId = ?
      LIMIT 1
    `,
    [id, CASE_TYPE_ID]
  );

  const row = rows[0];

  // tolong query taskCount nya diambil dari table ticket dengan kondisi presence = 1, ticketTypeId = 1, issueNo = id
  const [taskCountRows] = await pool.execute(
    `
      SELECT COUNT(1) AS taskCount
      FROM ticket
      WHERE presence = 1 AND ticketTypeId = 1 AND issueNo = ? and ticketStatusId < 900
    `,
    [id]
  );
  row.taskCount = taskCountRows[0].taskCount;


   // tolong query taskCount nya diambil dari table ticket dengan kondisi presence = 1, ticketTypeId = 1, issueNo = id
  const [allowVerificationRows] = await pool.execute(
    `
      SELECT COUNT(id) AS taskCount
      FROM ticket
      WHERE presence = 1 AND ticketTypeId = 1 AND issueNo = ? and ticketStatusId < 900
    `,
    [id]
  );
  row.allowVerification = allowVerificationRows[0].taskCount > 0 ? 0 : 1;


  //  ratesDetail
  const [ratesDetail] = await pool.execute(
    `
      SELECT tr.value, tr.id, r.name FROM ticket_rating AS  tr
      LEFT JOIN rating AS r ON r.id = tr.ratingId
      WHERE tr.ticketId = ? 
    `,
    [id]
  );
  row.ratesDetail = ratesDetail;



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


   //  ratesDetail
  const [ticketSolutionTime] = await pool.execute(
    `
     SELECT *
        FROM ticket_solution_time 
        order by duration ASC 
    `,
    [id]
  );
  row.ticketSolutionTime = ticketSolutionTime;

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

const INSERT_TICKET_QUERY = `
      INSERT INTO ticket (
        id, ticketTypeId,  title, description, projectId,
        submitBy, submitDate, targetCompletionDate, assignTo, 
        actualCompletionDate, ticketStatusId, ticketCategoryId,
        ticketSeverityId,
        presence, inputDate, inputBy, updateDate, updateBy,
        deadlineDateTime,
        productChildId
      )
      VALUES (
        ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,?,
        1, NOW(), '1', NOW(), '1',
        ?, ?
      )
    `;

function buildInsertTicketParams(ticketId, data, payload) {
  return [
    ticketId,
    data.ticketTypeId,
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
    data.severityId,
    payload.deadlineDateTime,
    payload.productChildId,
  ];
}

async function createTicket(payload) {
  const data = normalizeCreatePayload(payload);
  // ID eksplisit dari pemanggil (mis. migrasi data lama) tetap dihormati.
  const inputId = String(payload.id ?? '').trim();

  if (inputId) {
    await pool.execute(INSERT_TICKET_QUERY, buildInsertTicketParams(inputId, data, payload));

    return getTicketDetail(inputId);
  }

  // Case memakai pola CODE_CLIENT.PROJECT_CODE.YY.RUNNING. INSERT `ticket` dan
  // kenaikan `project.runningNumber` harus satu transaksi supaya nomor urut rapat.
  if (data.ticketTypeId === CASE_TYPE_ID) {
    const connection = await pool.getConnection();
    let generatedId = '';

    try {
      await connection.beginTransaction();
      generatedId = await nextCaseId(connection, data.projectId);
      await connection.execute(
        INSERT_TICKET_QUERY,
        buildInsertTicketParams(generatedId, data, payload)
      );
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }

    return getTicketDetail(generatedId);
  }

  const generatedId = await buildTicketId(inputId);

  await pool.execute(INSERT_TICKET_QUERY, buildInsertTicketParams(generatedId, data, payload));

  return getTicketDetail(generatedId);
}

 
async function createTicketLog(payload, files = [], req, submitBy) { 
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



async function updateTicket(id, payload) {
  const fields = [];

  const q = `
  UPDATE ticket
  SET   
    assignTo = ?, 
    ticketSeverityId = ?,
    targetCompletionDate = ?,
    ticketStatusId = ?,
    actualCompletionDate = NOW(),
    description = ?,
    taskSolution = ?,
    title = ?,
    updateDate = NOW(),
    updateBy = ?,
    deadlineDateTime = ?,
    ticketEstimationCost = ?,
    ticketCategoryId = ?,
    hours = ?
  WHERE id = ? AND presence = 1 AND ticketTypeId = ?
`;

  const params = [
    String(payload.assignTo || '').trim(),
    parseOptionalNumber(payload.ticketSeverityId, 'ticketSeverityId'),
  payload.deadlineDateTime || null,
    parseNonNegativeNumber(payload.ticketStatusId, 'ticketStatusId'),
 
    String(payload.description || '').trim(),
    String(payload.taskSolution || '').trim(),
    String(payload.title || '').trim(),
    payload.submitBy,
    payload.deadlineDateTime || null,
    payload.ticketEstimationCost || null,
    payload.ticketCategoryId !== undefined ? parseOptionalNumber(payload.ticketCategoryId, 'ticketCategoryId') : null,
    payload.hours || 0,
    id,
    CASE_TYPE_ID,
  ];


 
  const [result] = await pool.execute(q, params);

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
        1, NOW(),  '${payload.submitBy}', NOW(),  '${payload.submitBy}'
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

    const description = 'Update Status from <strong>' + history[0]['name'] + '</strong> To  <strong>' + history[1]['name'] + '</strong>';

    const q = `
      INSERT INTO ticket_logs (
        ticketId, description, starDateTime, closeDateTime,
        presence, inputDate, inputBy, updateDate, updateBy
      )
      VALUES (
        ?, ?, IFNULL(?, NOW()), IFNULL(?, NOW()),
        1, NOW(),  '${payload.submitBy}', NOW(),  '${payload.submitBy}'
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

    if(payload.ticketStatusId >= 900 && payload.ticketStatusId < 990){
      // ticketEstimationCost di input ke table ticket_balanace
      const q2 = `
        INSERT INTO ticket_balance (
          projectId, ticketId, ticketOut, date,  
          inputDate, inputBy
        )
        VALUES (
          ?, ?, ?, NOW(), 
          NOW(), ?
        )
      `;
      const obj2 = [
        payload.projectId, 
        id, 
        payload.ticketEstimationCost,
        payload.submitBy
      ]; 
      await pool.execute(q2, obj2);
    }



  if (!result.affectedRows) {
    const error = new Error('Ticket not found');
    error.statusCode = 404;
    throw error;
  }

  return getTicketDetail(id);
}

async function updateCaseStatusByClient(id, ticketStatusId, submitBy) {
  const parsedStatusId = parseNonNegativeNumber(ticketStatusId, 'ticketStatusId');

  const [rows] = await pool.execute(
    `
      SELECT id, ticketStatusId, projectId, assignTo, ticketEstimationCost
      FROM ticket
      WHERE id = ? AND presence = 1 AND ticketTypeId = ?
      LIMIT 1
    `,
    [id, CASE_TYPE_ID]
  );

  const ticket = rows[0];

  if (!ticket) {
    const error = new Error('Case not found');
    error.statusCode = 404;
    throw error;
  }

  const [result] = await pool.execute(
    `
      UPDATE ticket
      SET ticketStatusId = ?, actualCompletionDate = NOW(), updateDate = NOW(), updateBy = ?
      WHERE id = ? AND presence = 1 AND ticketTypeId = ?
    `,
    [parsedStatusId, submitBy, id, CASE_TYPE_ID]
  );

  if (!result.affectedRows) {
    const error = new Error('Case not found');
    error.statusCode = 404;
    throw error;
  }

  if (ticket.ticketStatusId !== parsedStatusId) {
    const [statusNames] = await pool.execute(
      `
      SELECT id, name FROM ticket_status WHERE id = ?
      UNION
      SELECT id, name FROM ticket_status WHERE id = ?
    `,
      [ticket.ticketStatusId, parsedStatusId]
    );

    const description =
      'Update Status from <strong>' + statusNames[0]?.name + '</strong> To <strong>' + statusNames[1]?.name + '</strong>';

    await pool.execute(
      `
        INSERT INTO ticket_logs (
          ticketId, description, starDateTime, closeDateTime,
          presence, inputDate, inputBy, updateDate, updateBy
        )
        VALUES (?, ?, IFNULL(?, NOW()), IFNULL(?, NOW()), 1, NOW(), ?, NOW(), ?)
      `,
      [id, description, null, null, submitBy, submitBy]
    );

    if (parsedStatusId >= 900 && parsedStatusId < 990) {
      await pool.execute(
        `
          INSERT INTO ticket_balance (
            projectId, ticketId, ticketOut, date, inputDate, inputBy
          )
          VALUES (?, ?, ?, NOW(), NOW(), ?)
        `,
        [ticket.projectId, id, ticket.ticketEstimationCost || 0, submitBy]
      );
    }
  }

  return getTicketDetail(id);
}

/**
 * Submit IN-PROGRESS: menyimpan Response DateTime, Target Completion DateTime,
 * Ticket Solution Time, Response Hour, dan Assign To untuk sebuah case.
 */
async function updateCaseInProgress(id, payload, actorId = '1') {
  const data = payload || {};

  let responseDateTime;
  let targetCompletationDateTime;
  let ticketSolutionTimeId;
  let responseHour;
  let assignTo;

  // Validasi input. Error validasi (mis. target < response / jam negatif)
  // ditandai sebagai "warning" supaya frontend menampilkannya sebagai
  // peringatan (alert-warning), bukan error yang membingungkan.
  try {
    // Frontend mengirim `responseDateTIme` (mengikuti nama kolom di DB).
    // `responseDateTime` juga diterima agar tidak silent gagal kalau typo.
    responseDateTime = parseSqlDateTime(
      data.responseDateTIme ?? data.responseDateTime,
      'responseDateTIme',
    );
    targetCompletationDateTime = parseSqlDateTime(
      data.targetCompletationDateTime,
      'targetCompletationDateTime',
    );

    if (
      new Date(targetCompletationDateTime.replace(' ', 'T')) <=
      new Date(responseDateTime.replace(' ', 'T'))
    ) {
      const error = new Error(
        'targetCompletationDateTime must be greater than responseDateTIme',
      );
      error.statusCode = 400;
      throw error;
    }

    ticketSolutionTimeId = parseNonNegativeNumber(
      data.ticketSolutionTimeId,
      'ticketSolutionTimeId',
    );
    responseHour = parseNonNegativeNumber(
      data.responseHour,
      'responseHour',
    );
    assignTo = String(data.assignTo ?? '').trim();

    if (!assignTo) {
      const error = new Error('assignTo is required');
      error.statusCode = 400;
      throw error;
    }
  } catch (error) {
    error.isWarning = true;
    throw error;
  }

  const updateBy = String(data.updateBy || actorId || '1');

  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();

    const q =  `
      UPDATE ticket
      SET
        responseDateTIme = ?,
        targetCompletationDateTime = ?,
        ticketSolutionTimeId = ?,
        responseHour = ?,
        assignTo = ?,
        updateDate = NOW(),
        updateBy = ?,
        lockTime = 1,
        ticketStatusId = 100
      WHERE id = ? 
    `;
    const qd =  [
        responseDateTime,
        targetCompletationDateTime,
        ticketSolutionTimeId,
        responseHour,
        assignTo,
        updateBy,
        id
      ];
    const [result] = await conn.execute(q,qd,
    );
    console.log(q,qd)

    if (!result.affectedRows) {
      const error = new Error('Case not found');
      error.statusCode = 404;
      throw error;
    }

    // Jejak audit, konsisten dengan updateTicket() yang juga menulis ticket_logs.
    await conn.execute(
      `
      INSERT INTO ticket_logs (
        ticketId, description, starDateTime, closeDateTime,
        presence, inputDate, inputBy, updateDate, updateBy
      )
      VALUES (
        ?, ?, ?, ?,
        1, NOW(), ?, NOW(), ?
      )
    `,
      [
        id,
        'Submit IN-PROGRESS: response <strong>' +
          responseDateTime +
          '</strong>, target completion <strong>' +
          targetCompletationDateTime +
          '</strong>, response hour <strong>' +
          responseHour +
          '</strong>, ticket solution time id <strong>' +
          ticketSolutionTimeId +
          '</strong>',
        responseDateTime,
        targetCompletationDateTime,
        updateBy,
        updateBy,
      ],
    );

    await conn.commit();
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }

  return getTicketDetail(id);
}

async function updateCaseVerification(id, payload, actorId = '1') {
  const data = payload || {};
 
  const assignTo = String(data.assignTo ?? '').trim();

  if (!assignTo) {
    const error = new Error('assignTo is required');
    error.statusCode = 400;
    throw error;
  }

  const taskSolution = String(data.taskSolution ?? '').trim();
   if (!taskSolution) {
    const error = new Error('Case Solution is required');
    error.statusCode = 400;
    throw error;
  }

  const updateBy = String(data.updateBy || actorId || '1');

  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();

    const q =  `
      UPDATE ticket
      SET 
        verificationDateTime = NOW(),
        actualWorkingDateTime = NOW(),
        assignTo = ?,
        updateDate = NOW(),
        updateBy = ?,
        lockTime = 1,
        ticketStatusId = 400
      WHERE id = ? 
    `;
    const qd =  [
        
        assignTo,
        updateBy,
        id
      ];
    const [result] = await conn.execute(q,qd,);
    

    if (!result.affectedRows) {
      const error = new Error('Case not found');
      error.statusCode = 404;
      throw error;
    }

  
     const [getData] = await pool.execute(
      `
        select  verificationDateTime, responseDateTime , TIMESTAMPDIFF(SECOND,  responseDateTime, verificationDateTime) / 3600 AS totalHour
        from ticket where id = ? 
      `,
      [id]
    );

    let totalHour = getWorkingHours(getData[0].responseDateTime, getData[0].verificationDateTime) 
   const q2 =  `
      UPDATE ticket
      SET 
        actualWorkingHour = ? 
      WHERE id = ? 
    `;
    const qd2 =  [ 
        totalHour,
        id
      ];
    const [result2] = await conn.execute(q2,qd2,);

 const [assignToName] = await pool.execute(
      `
        select  concat(firstName, ' ', lastName) as name
        from user where id = ? 
      `,
      [assignTo]
    );


    // Jejak audit, konsisten dengan updateTicket() yang juga menulis ticket_logs.
    await conn.execute(
      `
      INSERT INTO ticket_logs (
        ticketId, description, starDateTime, closeDateTime,
        presence, inputDate, inputBy, updateDate, updateBy
      )
      VALUES (
        ?, ?,  NOW(),  NOW(),
        1, NOW(), ?, NOW(), ?
      )
    `,
      [
        id,
        'Submit Verification: assign to <strong>' + assignToName[0].name +
          '</strong>' ,
        updateBy,
        updateBy,
      ],
    );

    await conn.commit();
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }

  return getTicketDetail(id);
}

const toDate = (v) => (v instanceof Date ? v : new Date(String(v).replace(' ', 'T')));

const getWorkingHours = (startValue, endValue) => {
  const start = toDate(startValue);
  const end = toDate(endValue);

  if (isNaN(start) || isNaN(end) || end <= start) return 0;

  const diffHours = (end - start) / (1000 * 60 * 60);

  let weekendDays = 0;
  const cursor = new Date(start.getFullYear(), start.getMonth(), start.getDate());

  while (cursor < end) {
    const day = cursor.getDay(); // 0 = Minggu, 6 = Sabtu
    if (day === 0 || day === 6) weekendDays++;
    cursor.setDate(cursor.getDate() + 1);
  }

  return Math.max(0, Math.round((diffHours - weekendDays * 24) * 100) / 100);
};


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
  WHERE id = ? AND presence = 1 AND ticketTypeId = ?
`;

  const params = [
    String(payload.taskSolution || '').trim(),
    String(payload.rating || '').trim(),
    payload.updateBy,
    payload.updateBy,
    id,
    CASE_TYPE_ID,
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
      WHERE id = ? AND presence = 1 AND ticketTypeId = ?
    `,
    [id, CASE_TYPE_ID]
  );

  if (!result.affectedRows) {
    const error = new Error('Ticket not found');
    error.statusCode = 404;
    throw error;
  }

  return { id };
}



module.exports = {
  listTickets,
  listTicketsForClient,
  listTicketsForClientUser,
  listTicketsForClientClosed,
  listRelatedTasks,
  getTicketDetail,
  createTicket,
  createRelatedTask,
  createTicketLog,
  updateTicket,
  updateCaseInProgress,
  updateCaseStatusByClient,
  deleteTicket,
  getTicketLogs,
  submitRateService,
  updateCaseVerification,
};
