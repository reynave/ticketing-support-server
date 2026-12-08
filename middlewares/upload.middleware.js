const multer = require('multer');
const path = require('path');
const fs = require('fs');

const uploadDir = path.join(__dirname, '..', 'uploads');

if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    // Clipboard/paste kadang mengirim nama file tanpa ekstensi. Tanpa ekstensi,
    // express.static tidak bisa menentukan Content-Type → fallback ke MIME.
    const ext = path.extname(file.originalname || '').toLowerCase() || extFromMime(file.mimetype);
    const uniqueName = `${Date.now()}-${Math.round(Math.random() * 1e9)}${ext}`;
    cb(null, uniqueName);
  },
});

const MIME_EXT = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
};

function extFromMime(mimetype) {
  return MIME_EXT[String(mimetype || '').toLowerCase()] || '';
}

const fileFilter = (req, file, cb) => {
  const blockedExt = /\.(js|exe|py|php|html)$/i;

  if (!blockedExt.test(path.extname(file.originalname))) {
    cb(null, true);
  } else {
    cb(new Error(`File type not allowed: ${file.originalname}`));
  }
};

const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: 5 * 1024 * 1024, // 5MB
    files: 20,
  },
});

// Upload khusus gambar konten rich (blok Image Editor.js). Hanya raster yang
// diterima; SVG sengaja ditolak karena `/api/uploads` disajikan same-origin dan
// SVG bisa dipakai untuk XSS.
const allowedImageExt = /\.(png|jpe?g|gif|webp)$/i;
const allowedImageMime = /^image\/(png|jpe?g|gif|webp)$/i;

const imageFileFilter = (req, file, cb) => {
  const extOk = allowedImageExt.test(path.extname(file.originalname || ''));
  const mimeOk = allowedImageMime.test(file.mimetype || '');

  if (extOk || mimeOk) {
    cb(null, true);
    return;
  }

  const error = new Error('Gambar harus berformat PNG, JPG, GIF, atau WEBP');
  error.statusCode = 400;
  cb(error);
};

const uploadImage = multer({
  storage,
  fileFilter: imageFileFilter,
  limits: {
    fileSize: 5 * 1024 * 1024, // 5MB
    files: 1,
  },
});

const runMiddleware = (req, res, fn) => {
  return new Promise((resolve, reject) => {
    fn(req, res, (err) => {
      if (err) reject(err);
      else resolve(null);
    });
  });
};

/**
 * Multer 2.x melempar error dengan `code`, bukan `statusCode`, sehingga
 * errorHandler akan menjawab 500. Petakan ke status yang bisa ditampilkan client.
 */
function normalizeUploadError(error) {
  if (error && error.statusCode) {
    return error;
  }

  const normalized = new Error(error?.message || 'Upload file gagal');

  if (error?.code === 'LIMIT_FILE_SIZE') {
    normalized.statusCode = 413;
    normalized.message = 'Ukuran file maksimal 5MB';
  } else if (error?.code === 'LIMIT_UNEXPECTED_FILE') {
    normalized.statusCode = 400;
    normalized.message = `File wajib dikirim dengan field name "${error?.field || 'image'}"`;
  } else {
    normalized.statusCode = 400;
  }

  return normalized;
}

module.exports = { upload, uploadImage, runMiddleware, normalizeUploadError };