const ticketService = require('./ticket.service');
const { success } = require('../../helpers/response');
const { runMiddleware, uploadImage, normalizeUploadError } = require('../../middlewares/upload.middleware');

const PREFIX_SERVER = process.env.PREFIX_SERVER || '/api';

function parseId(id) {
  if (!id || !String(id).trim()) {
    const error = new Error('Invalid id parameter');
    error.statusCode = 400;
    throw error;
  }

  return String(id).trim();
}

async function list(req, res, next) {
  try { 
    const userId = req.user?.id ? String(req.user.id) : '';
  
    const filters = {
      ...(req.query || {}),
      userId,
    };

    const data = await ticketService.listTickets(filters);
    return res.json(success('Ticket list() fetched', data));
  } catch (error) {
    return next(error);
  }
}

async function detail(req, res, next) {
  try {
    const id = parseId(req.params.id);
    const data = await ticketService.getTicketDetail(id);
    return res.json(success('Ticket detail fetched', data));
  } catch (error) {
    return next(error);
  }
}

async function detailLogs(req, res, next) {
  try {
    const id = parseId(req.params.id);
    const data = await ticketService.getTicketLogs(id);
    return res.json(success('Ticket logs fetched', data));
  } catch (error) {
    return next(error);
  }
}


async function create(req, res, next) {
  try {

    console.log('create ticket payload', req.body);
    const data = await ticketService.createTicket(req.body || {});
    return res.status(201).json(success('Ticket created', data));
  } catch (error) {
    return next(error);
  }
}

async function createLog(req, res, next) {
  try {
    const id = parseId(req.params.id);
    const submitBy = req.user?.id ? String(req.user.id) : '';
    console.log('create ticket log payload', req.body, 'submitBy', submitBy);
    if (!submitBy) {
      const error = new Error('Unauthorized');
      error.statusCode = 401;
      throw error;
    }
    // Handle multipart/form-data (text fields + files)
    await runMiddleware(req, res, upload.array('files', 20));
    const files = req.files || [];
    const data = await ticketService.createTicketLog(req.body || {}, files, req,submitBy);
    return res.status(201).json(success('Ticket log created', data));
  } catch (error) {
    return next(error);
  }
}

async function update(req, res, next) {
  try {
    const id = parseId(req.params.id);
    console.log('update ticket payload', req.body);

 const submitBy = req.user?.id ? String(req.user.id) : '';

    if (!submitBy) {
      const error = new Error('Unauthorized');
      error.statusCode = 401;
      throw error;
    }

    const data = await ticketService.updateTicket(id, req.body || {}, submitBy);
    return res.json(success('Ticket updated', data));
  } catch (error) {
    return next(error);
  }
}

async function updateStatus(req, res, next) {
  try {
    const id = parseId(req.params.id);
    const submitBy = req.user?.id ? String(req.user.id) : '';

    if (!submitBy) {
      const error = new Error('Unauthorized');
      error.statusCode = 401;
      throw error;
    }

    const data = await ticketService.updateTicketStatus(id, req.body?.ticketStatusId, submitBy);
    return res.json(success('Ticket status updated', data));
  } catch (error) {
    return next(error);
  }
}

async function submitRate(req, res, next) {
  try {
    const id = parseId(req.params.id);
    console.log('update ticket payload', req.body);
    const submitBy = req.user?.id ? String(req.user.id) : '';
    if (!submitBy) {
      const error = new Error('Unauthorized');
      error.statusCode = 401;
      throw error;
    }
    const data = await ticketService.submitRateService(id, req.body || {}, submitBy);
    return res.json(success('Ticket updated', data));
  } catch (error) {
    return next(error);
  }
}

async function remove(req, res, next) {
  try {
    const id = parseId(req.params.id);
    const submitBy = req.user?.id ? String(req.user.id) : '';
    if (!submitBy) {
      const error = new Error('Unauthorized');
      error.statusCode = 401;
      throw error;
    }
    const data = await ticketService.deleteTicket(id, submitBy);
    return res.json(success('Ticket deleted', data));
  } catch (error) {
    return next(error);
  }
}

async function getContent(req, res, next) {
  try {
    const id = parseId(req.params.id);
    const data = await ticketService.getContent(id, req.params.field);
    return res.json(success('Ticket content fetched', data));
  } catch (error) {
    return next(error);
  }
}

async function saveContent(req, res, next) {
  try {
    const id = parseId(req.params.id);
    const actorId = req.user?.id ? String(req.user.id) : '1';
    // Terima dua bentuk body: { json: <editorData> } ATAU langsung objek Editor.js { blocks: [...] }.
    const body = req.body || {};
    const jsonValue = Object.prototype.hasOwnProperty.call(body, 'json') ? body.json : body;
    const data = await ticketService.saveContentDraft(id, req.params.field, jsonValue, actorId);
    return res.json(success('Ticket content draft saved', data));
  } catch (error) {
    return next(error);
  }
}

async function publishContent(req, res, next) {
  try {
    const id = parseId(req.params.id);
    const actorId = req.user?.id ? String(req.user.id) : '1';
    const data = await ticketService.publishContent(id, req.params.field, actorId);
    return res.json(success('Ticket content published', data));
  } catch (error) {
    return next(error);
  }
}

// Upload gambar untuk konten rich (Editor.js Image tool).
// Editor.js mengirim multipart/form-data dengan field name "image".
async function uploadContentImage(req, res, next) {
  try {
    const id = parseId(req.params.id);

    // Validasi field & pastikan ticket ada SEBELUM file disimpan ke disk.
    await ticketService.getContent(id, req.params.field);

    try {
      await runMiddleware(req, res, uploadImage.single('image'));
    } catch (uploadError) {
      // 413 bila melebihi 5MB, 400 bila field/tipe file salah.
      throw normalizeUploadError(uploadError);
    }

    const file = req.file;

    if (!file) {
      const error = new Error('File gambar wajib dikirim dengan field name "image"');
      error.statusCode = 400;
      throw error;
    }

    const url = `${req.protocol}://${req.get('host')}${PREFIX_SERVER}/uploads/${file.filename}`;

    return res.status(201).json(
      success('Ticket content image uploaded', {
        url,
        originalName: file.originalname,
        filename: file.filename,
        mimetype: file.mimetype,
        size: file.size,
      })
    );
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  list,
  detail,
  create,
  update,
  updateStatus,
  remove,
  createLog,
  detailLogs,
  submitRate,
  getContent,
  saveContent,
  publishContent,
  uploadContentImage
};
