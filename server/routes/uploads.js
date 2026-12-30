const express = require('express');
const router = express.Router({ mergeParams: true });
const multer = require('multer');
const fs = require('fs');
const { uploadFile, getFileLocation } = require('../services/storage');
const { authenticateToken, requireHouseholdRole } = require('../middleware/auth');

// Cap upload size to prevent disk-exhaustion DoS via the temp dir. The temp dir
// is configurable (UPLOAD_TMP_DIR) so tests can point multer at a dedicated dir
// and assert cleanup deterministically; defaults to /tmp/ in production. Mirrors
// the TENANT_DATA_DIR override in db.js.
const UPLOAD_TMP_DIR = process.env.UPLOAD_TMP_DIR || '/tmp/';
const upload = multer({ dest: UPLOAD_TMP_DIR, limits: { fileSize: 10 * 1024 * 1024 } });

router.post(
  '/',
  authenticateToken,
  requireHouseholdRole('member'),
  upload.single('file'),
  async (req, res, next) => {
    try {
      const file = req.file;
      if (!file) return res.status(400).json({ error: 'No file uploaded' });

      const body = fs.readFileSync(file.path);
      const key = await uploadFile(req.params.hhId, file.originalname, body, file.mimetype);

      res.json({ success: true, data: { key, url: getFileLocation(key) } });
    } catch (err) {
      next(err);
    } finally {
      // Clean up the multer temp file regardless of success/failure. Without this,
      // a failed uploadFile (storage error, validation, etc.) would leak the temp
      // file in /tmp/ — a slow disk-exhaustion DoS vector.
      if (req.file?.path) {
        try {
          fs.unlinkSync(req.file.path);
        } catch {
          // File may not exist (already deleted or never created) — ignore
        }
      }
    }
  }
);

module.exports = router;
