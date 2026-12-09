const fs = require("fs");
const path = require("path");

// Shared multer options for photo uploads (profile pictures, coach avatars,
// physique photos). The stored filename keeps the client's extension and some
// of these land in public/uploads, so the extension, MIME type, AND file magic
// bytes are checked: an "image/png" called evil.html or a renamed script must
// not be stored or served.
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const IMAGE_MIME = /^image\/(jpe?g|png|webp|heic|heif|gif)$/i;
const IMAGE_EXT = new Set([".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif", ".gif"]);
const HEIF_BRANDS = new Set(["heic", "heix", "hevc", "hevx", "mif1", "msf1", "heim", "heis", "hevm", "hevs", "avif"]);

/**
 * Inspects the leading magic bytes of a Buffer to verify it is genuinely one of
 * the supported raster image formats (JPEG, PNG, GIF, WebP, HEIC/HEIF).
 * Returns the detected format string or null if unrecognized.
 */
function detectImageFormat(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpeg";
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return "png";
  }
  // GIF: GIF87a or GIF89a
  if (
    buf[0] === 0x47 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x38 &&
    (buf[4] === 0x37 || buf[4] === 0x39) &&
    buf[5] === 0x61
  ) {
    return "gif";
  }
  // WebP: RIFF....WEBP
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return "webp";
  }
  // HEIC / HEIF (ISO BMFF): ....ftyp<brand>
  if (buf[4] === 0x66 && buf[5] === 0x74 && buf[6] === 0x79 && buf[7] === 0x70) {
    const brand = buf.subarray(8, 12).toString("ascii").toLowerCase();
    if (HEIF_BRANDS.has(brand)) return "heic";
  }
  return null;
}

function isValidImageBuffer(buf) {
  return detectImageFormat(buf) !== null;
}

function readLeadingBytes(filePath, count = 16) {
  const fd = fs.openSync(filePath, "r");
  try {
    const buf = Buffer.alloc(count);
    const bytesRead = fs.readSync(fd, buf, 0, count, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Post-multer middleware: verifies the saved file's magic bytes actually match
 * a real image format. If not, removes the file from disk and rejects with 400.
 */
function verifyUploadedImage(req, res, next) {
  if (!req.file || !req.file.path) return next();
  try {
    const head = readLeadingBytes(req.file.path, 16);
    if (!isValidImageBuffer(head)) {
      fs.unlink(req.file.path, () => {});
      return res.status(400).json({ error: "Uploaded file is not a valid image." });
    }
    return next();
  } catch (err) {
    fs.unlink(req.file.path, () => {});
    return res.status(400).json({ error: "Uploaded file is not a valid image." });
  }
}

function imageFileFilter(req, file, cb) {
  const ext = path.extname(file.originalname || "").toLowerCase();
  if (IMAGE_MIME.test(file.mimetype || "") && IMAGE_EXT.has(ext)) return cb(null, true);
  const err = new Error("Only JPEG, PNG, WebP, HEIC or GIF images can be uploaded.");
  err.status = 400;
  err.code = "UNSUPPORTED_FILE_TYPE";
  cb(err);
}

const imageUploadOptions = {
  limits: { fileSize: MAX_IMAGE_BYTES, files: 1 },
  fileFilter: imageFileFilter,
};

module.exports = {
  imageUploadOptions,
  MAX_IMAGE_BYTES,
  detectImageFormat,
  isValidImageBuffer,
  verifyUploadedImage,
};
