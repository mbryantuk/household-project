const request = require('supertest');
const fs = require('fs');
const path = require('path');

// POST /uploads reads the multer temp file, uploads to storage, then deletes the
// temp file. If uploadFile throws (storage error, validation, etc.), the old code
// never reached the unlink — leaking the temp file in /tmp/ on every failure.
// This is a slow disk-exhaustion DoS vector. The fix uses a finally block to
// ensure cleanup regardless of success/failure.
//
// The route destructures uploadFile at import time, so we must jest.mock the
// storage module BEFORE requiring the app.
jest.mock('../services/storage', () => ({
  uploadFile: jest.fn(),
  getFileLocation: jest.fn((key) => `https://storage.test/${key}`),
}));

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
  });

  beforeEach(() => {
    uploadFile.mockReset();
  });

  // Snapshot the set of files in /tmp so we can detect leaked multer temp files.
  const snapshotTmp = () => new Set(fs.readdirSync('/tmp'));

  test('temp file is cleaned up even when uploadFile throws', async () => {
    // Simulate a storage failure
    uploadFile.mockRejectedValue(new Error('Storage failure'));

    const testFilePath = path.join('/tmp', `test-upload-${Date.now()}.txt`);
    fs.writeFileSync(testFilePath, 'test content');

    const before = snapshotTmp();
    try {
      const res = await request(app)
        .post(`/api/households/${householdId}/uploads`)
        .set('Authorization', `Bearer ${token}`)
        .attach('file', testFilePath);

      // Should get an error response (500 from the error handler)
      expect(res.status).toBe(500);

      // The multer temp file must be gone: after the request, /tmp must contain
      // no new files beyond the one we created ourselves (which we delete below).
      const after = snapshotTmp();
      const newFiles = [...after].filter(
        (f) => !before.has(f) && f !== path.basename(testFilePath)
      );
      expect(newFiles).toEqual([]);
    } finally {
      if (fs.existsSync(testFilePath)) {
        fs.unlinkSync(testFilePath);
      }
    }
  });

  test('temp file is cleaned up on success too', async () => {
    uploadFile.mockResolvedValue('some/storage/key.png');

    const testFilePath = path.join('/tmp', `test-upload-ok-${Date.now()}.txt`);
    fs.writeFileSync(testFilePath, 'test content');

    const before = snapshotTmp();
    try {
      const res = await request(app)
        .post(`/api/households/${householdId}/uploads`)
        .set('Authorization', `Bearer ${token}`)
        .attach('file', testFilePath);

      expect(res.status).toBe(200);
      expect(res.body.data.key).toBe('some/storage/key.png');

      // Same leak check on the success path.
      const after = snapshotTmp();
      const newFiles = [...after].filter(
        (f) => !before.has(f) && f !== path.basename(testFilePath)
      );
      expect(newFiles).toEqual([]);
    } finally {
      if (fs.existsSync(testFilePath)) {
        fs.unlinkSync(testFilePath);
      }
    }
  });
});
