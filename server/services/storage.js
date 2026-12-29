const {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} = require('@aws-sdk/client-s3');
const fs = require('fs');
const path = require('path');
const config = require('../config');
const logger = require('../utils/logger');
const sharp = require('sharp');

let s3Client = null;

if (config.STORAGE_DRIVER === 's3') {
  s3Client = new S3Client({
    endpoint: config.S3_ENDPOINT,
    region: config.S3_REGION,
    credentials: {
      accessKeyId: config.S3_ACCESS_KEY,
      secretAccessKey: config.S3_SECRET_KEY,
    },
    forcePathStyle: true, // Needed for many S3-compatible providers like Minio
  });
}

/**
 * SECURITY: Sanitize a client-supplied filename to prevent path traversal.
 * Normalizes backslashes, then drops empty/'.'/'..' path segments — this blocks
 * ../ sequences while preserving legitimate subdirectories (e.g. the trusted
 * "backups/x.zip" key used by the S3 backup service). Falls back to a generated
 * name if nothing safe remains.
 * @param {string} fileName
 * @returns {string} a traversal-safe relative path
 */
function sanitizeFileName(fileName) {
  return (
    String(fileName || '')
      .replace(/\\/g, '/')
      .split('/')
      .filter((seg) => seg && seg !== '.' && seg !== '..')
      .join('/') || `upload-${Date.now()}`
  );
}

/**
 * UPLOAD FILE
 * Item 247: Image Transformation Pipeline (Resize & Compress)
 * @param {number} householdId
 * @param {string} fileName
 * @param {Buffer|Stream} body
 * @param {string} contentType
 */
async function uploadFile(householdId, fileName, body, contentType) {
  const safeName = sanitizeFileName(fileName);
  const key = `household-${householdId}/${safeName}`;
  let finalBody = body;

  // Item 247: Optimize Images
  if (contentType.startsWith('image/') && !safeName.endsWith('.gif')) {
    try {
      finalBody = await sharp(body)
        .resize(1200, 1200, { fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 80, progressive: true })
        .toBuffer();
      logger.info(
        `[STORAGE] Optimized image ${fileName} (${body.length} -> ${finalBody.length} bytes)`
      );
    } catch (err) {
      logger.warn(
        `[STORAGE] Image optimization failed for ${fileName}, uploading raw:`,
        err.message
      );
    }
  }

  if (config.STORAGE_DRIVER === 's3') {
    try {
      const command = new PutObjectCommand({
        Bucket: config.S3_BUCKET,
        Key: key,
        Body: finalBody,
        ContentType: contentType,
      });
      await s3Client.send(command);
      return key;
    } catch (err) {
      logger.error(`[STORAGE] S3 Upload failed for ${key}:`, err);
      throw err;
    }
  } else {
    // Local Storage
    const uploadRoot = path.resolve(__dirname, '..', config.UPLOAD_DIR);
    const fullPath = path.resolve(uploadRoot, key);
    // SECURITY: Defense-in-depth — ensure the resolved path stays inside the
    // upload directory even if filename sanitization were ever bypassed.
    if (fullPath !== uploadRoot && !fullPath.startsWith(uploadRoot + path.sep)) {
      throw new Error('Invalid upload path');
    }
    const dir = path.dirname(fullPath);

    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    fs.writeFileSync(fullPath, finalBody);
    return key;
  }
}

/**
 * DELETE FILE
 */
async function deleteFile(key) {
  if (config.STORAGE_DRIVER === 's3') {
    try {
      const command = new DeleteObjectCommand({
        Bucket: config.S3_BUCKET,
        Key: key,
      });
      await s3Client.send(command);
    } catch (err) {
      logger.error(`[STORAGE] S3 Delete failed for ${key}:`, err);
    }
  } else {
    const fullPath = path.join(__dirname, '..', config.UPLOAD_DIR, key);
    if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
  }
}

/**
 * GET FILE PATH (for local) or URL (for S3)
 */
function getFileLocation(key) {
  if (config.STORAGE_DRIVER === 's3') {
    // Return a signed URL or public URL depending on bucket config
    return `${config.S3_ENDPOINT}/${config.S3_BUCKET}/${key}`;
  } else {
    return path.join(__dirname, '..', config.UPLOAD_DIR, key);
  }
}

module.exports = { uploadFile, deleteFile, getFileLocation, sanitizeFileName };
