const request = require('supertest');
const fs = require('fs');
const path = require('path');
const app = require('../App');
const { getTenantDb, dbRun } = require('../db');
const { generateMonthlyReport } = require('../services/report_generator');
const { PDFParse } = require('pdf-parse');

describe('📄 Report generator — NULL account balance', () => {
  let householdId;
  let token;
  let tenantDb;
  const email = `repnull_${Date.now()}@test.com`;

  beforeAll(async () => {
    await request(app)
      .post('/api/auth/register')
      .send({ householdName: 'Rep Null House', email, password: 'Password123!' });
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email, password: 'Password123!' });
    token = loginRes.body.data.token;
    householdId = loginRes.body.data.household?.id;
    await request(app)
      .post(`/api/households/${householdId}/select`)
      .set('Authorization', `Bearer ${token}`);
    tenantDb = await getTenantDb(householdId);
  });

  afterAll(async () => {
    if (householdId) {
      await request(app)
        .delete(`/api/households/${householdId}`)
        .set('Authorization', `Bearer ${token}`);
    }
  });

  test('renders £0 (not £NaN) for an account with a NULL balance', async () => {
    // finance_current_accounts.current_balance is nullable (REAL DEFAULT 0).
    // A client can POST current_balance:null (handleCreateItem inserts body
    // fields verbatim), storing NULL. The summary path guards with
    // `parseFloat(...) || 0`, but the per-account breakdown did not, so the PDF
    // rendered "£NaN".
    await dbRun(
      tenantDb,
      `INSERT INTO finance_current_accounts (household_id, account_name, current_balance) VALUES (?, ?, NULL)`,
      [householdId, 'Test Account']
    );

    const filename = await generateMonthlyReport(householdId, 12, 2026);
    const filePath = path.join(__dirname, '../data/uploads', filename);
    try {
      const buf = fs.readFileSync(filePath);
      const parser = new PDFParse({ data: buf });
      await parser.load();
      const res = await parser.getText();
      await parser.destroy();
      const text = res.text || '';

      expect(text).not.toContain('NaN');
      expect(text).toContain('Test Account: £0');
    } finally {
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    }
  });
});
