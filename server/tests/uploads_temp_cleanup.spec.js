const request = require('supertest');
const fs = require('fs');
const os = require('os');
const path = require('path');

// POST /uploads reads the multer temp file, uploads to storage, then deletes the
// temp file. If uploadFile throws (storage error, validation, etc.), the old code
// never reached the unlink — leaking the temp file on every failure. This is a
// slow disk-exhaustion DoS vector. The fix uses a finally block to ensure cleanup
// regardless of success/failure.
//
// The route destructures uploadFile at import time, so we must jest.mock the
// storage module BEFORE requiring the app.
jest.mock('../services/storage', () => ({
  uploadFile: jest.fn(),
  getFileLocation: jest.fn((key) => `https://storage.test/${key}`),
}));

// Multer writes its temp file to UPLOAD_TMP_DIR (uploads.js reads it at module
// load when constructing multer), so set it BEFORE requiring the app. Pointing it
// at a dedicated dir makes the leak check deterministic: scanning all of /tmp also
// catches runtime artifacts the Postgres Testcontainer drops there (e.g.
// runc-process*), which a broad scan mistakes for a leaked upload — that is what
// made this test flaky in the full suite. The dedicated dir only ever holds multer
// temp files, so "empty after the request" is an unambiguous leak signal.
const uploadTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hearth-upload-test-'));
process.env.UPLOAD_TMP_DIR = uploadTmpDir;

const app = require('../App');
const { uploadFile } = require('../services/storage');

describe('📤 Uploads temp file cleanup', () => {
  let householdId;
  let token;
  const email = `uploads_cleanup_${Date.now()}@test.com`;

  beforeAll(async () => {
    await request(app)
      .post('/api/auth/register')
      .send({ householdName: 'Uploads House', email, password: 'Password123!' });
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email, password: 'Password123!' });
    token = loginRes.body.data.token;
    householdId = loginRes.body.data.user?.defaultHouseholdId || loginRes.body.data.household?.id;
    await request(app)
      .post(`/api/households/${householdId}/select`)
      .set('Authorization', `Bearer ${token}`);
  });

  afterAll(async () => {
    if (householdId) {
      await request(app)
        .delete(`/api/households/${householdId}`)
        .set('Authorization', `Bearer ${token}`);
    }
    fs.rmSync(uploadTmpDir, { recursive: true, force: true });
    delete process.env.UPLOAD_TMP_DIR;
  });

  beforeEach(() => {
    uploadFile.mockReset();
  });

  test('temp file is written to UPLOAD_TMP_DIR and cleaned up even when uploadFile throws', async () => {
    // Simulate a storage failure. While uploadFile runs, the multer temp file must
    // already be on disk in the dedicated dir (the route unlinks it in finally,
    // only after this returns) — that proves the env var is honoured.
    let tempFileInTmpDir = false;
    uploadFile.mockImplementation(async () => {
      tempFileInTmpDir = fs.readdirSync(uploadTmpDir).length > 0;
      throw new Error('Storage failure');
    });

    const testFilePath = path.join(os.tmpdir(), `test-upload-${Date.now()}.txt`);
    fs.writeFileSync(testFilePath, 'test content');

    try {
      const res = await request(app)
        .post(`/api/households/${householdId}/uploads`)
        .set('Authorization', `Bearer ${token}`)
        .attach('file', testFilePath);

      // Should get an error response (500 from the error handler)
      expect(res.status).toBe(500);

      // The temp file went to the dedicated dir (UPLOAD_TMP_DIR honoured)...
      expect(tempFileInTmpDir).toBe(true);
      // ...and was cleaned up afterwards: the dir must be empty (no leak).
      expect(fs.readdirSync(uploadTmpDir)).toEqual([]);
    } finally {
      if (fs.existsSync(testFilePath)) {
        fs.unlinkSync(testFilePath);
      }
    }
  });

  test('temp file is cleaned up on success too', async () => {
    let tempFileInTmpDir = false;
    uploadFile.mockImplementation(async () => {
      tempFileInTmpDir = fs.readdirSync(uploadTmpDir).length > 0;
      return 'some/storage/key.png';
    });

    const testFilePath = path.join(os.tmpdir(), `test-upload-ok-${Date.now()}.txt`);
    fs.writeFileSync(testFilePath, 'test content');

    try {
      const res = await request(app)
        .post(`/api/households/${householdId}/uploads`)
        .set('Authorization', `Bearer ${token}`)
        .attach('file', testFilePath);

      expect(res.status).toBe(200);
      expect(res.body.data.key).toBe('some/storage/key.png');

      // Same dedicated-dir leak check on the success path.
      expect(tempFileInTmpDir).toBe(true);
      expect(fs.readdirSync(uploadTmpDir)).toEqual([]);
    } finally {
      if (fs.existsSync(testFilePath)) {
        fs.unlinkSync(testFilePath);
      }
    }
  });
});
