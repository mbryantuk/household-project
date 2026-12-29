const express = require('express');
const router = express.Router({ mergeParams: true });
const { dbAll } = require('../db');
const { authenticateToken, requireHouseholdRole } = require('../middleware/auth');
const { useTenantDb } = require('../middleware/tenant');
const multer = require('multer');
const { parse } = require('csv-parse');
const fs = require('fs');
const { extractTransactionsFromPdf } = require('../services/pdf_import');
const { extractReceiptData } = require('../services/ocr_service');

// Cap upload size to prevent disk-exhaustion DoS via /tmp
const upload = multer({ dest: '/tmp/', limits: { fileSize: 10 * 1024 * 1024 } });

const normalizeDescription = (desc) => {
  if (!desc) return '';
  // Remove dates, reference numbers, etc. to find common patterns
  return desc.replace(/\d+/g, '').replace(/\s\s+/g, ' ').trim().toUpperCase();
};

/**
 * Item 294: Receipt OCR Analysis
 */
router.post(
  '/analyze-receipt',
  authenticateToken,
  requireHouseholdRole('member'),
  useTenantDb,
  upload.single('receipt'),
  async (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });

    try {
      const data = await extractReceiptData(fs.readFileSync(req.file.path));

      // Convert OCR items to transaction format
      const transactions = data.items.map((item) => ({
        date: new Date().toISOString().split('T')[0], // Use today as fallback
        description: item.description,
        amount: -item.amount, // Receipts are usually expenses
      }));

      const analysis = await analyzeTransactions(req.tenantDb, req.hhId, transactions);
      res.json({ ...analysis, total: data.total });
    } catch (err) {
      res.status(400).json({ error: err.message });
    } finally {
      if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
    }
  }
);

const CATEGORY_KEYWORDS = {
  groceries: [
    'TESCO',
    'SAINSBURY',
    'ASDA',
    'ALDI',
    'LIDL',
    'WAITROSE',
    'MARKS & SPENCER',
    'CO-OP',
    'MORRISONS',
    'OCADO',
  ],
  utilities: [
    'BRITISH GAS',
    'EDF',
    'OCTOPUS',
    'THAMES WATER',
    'SEVERN TRENT',
    'BT ',
    'VIRGIN MEDIA',
    'SKY ',
    'EE ',
    'VODAFONE',
  ],
  transport: [
    'SHELL',
    'BP ',
    'ESSO',
    'TEXACO',
    'TRAINLINE',
    'UBER',
    'BOLT',
    'TFL',
    'PARKING',
    'EURO GARAGES',
  ],
  leisure: [
    'NETFLIX',
    'SPOTIFY',
    'DISNEY+',
    'AMAZON PRIME',
    'STEAM',
    'PLAYSTATION',
    'XBOX',
    'PUB ',
    'RESTAURANT',
    'CINEMA',
  ],
  health: ['BOOTS', 'SUPERDRUG', 'NHS', 'DENTIST', 'GYM', 'PUREGYM', 'DAVID LLOYD'],
  finance: [
    'AMEX',
    'BARCLAYCARD',
    'HSBC',
    'LLOYDS',
    'NATIONWIDE',
    'SANTANDER',
    'HALIFAX',
    'LOAN',
    'INTEREST',
  ],
};

/**
 * SHARED ANALYSIS LOGIC
 *
 * Groups raw transactions by their normalized description, flags recurring
 * patterns (2+ occurrences), auto-categorizes via CATEGORY_KEYWORDS, matches a
 * household member by name, and detects duplicates against existing recurring
 * costs. Returns `{ suggestions, vehicles, categories }` — the shape consumed by
 * BankingView.jsx. (Previously a hollow stub that returned undefined, causing
 * /process-statement and /analyze-receipt to silently return nothing.)
 */
async function analyzeTransactions(tenantDb, householdId, rawTransactions) {
  const transactions = (rawTransactions || []).map((t) => ({
    ...t,
    normalized: t.normalized || normalizeDescription(t.description),
  }));

  const groups = {};
  transactions.forEach((t) => {
    if (!groups[t.normalized]) groups[t.normalized] = [];
    groups[t.normalized].push(t);
  });

  const suggestions = [];

  // Fetch existing recurring costs (duplicate detection), members, vehicles, categories
  const existingCosts = await new Promise((resolve) => {
    tenantDb.all(
      'SELECT * FROM recurring_costs WHERE household_id = ? AND is_active = 1',
      [householdId],
      (err, rows) => resolve(rows || [])
    );
  });

  const members = await new Promise((resolve) => {
    tenantDb.all('SELECT * FROM members WHERE household_id = ?', [householdId], (err, rows) =>
      resolve(rows || [])
    );
  });

  const vehicles = await new Promise((resolve) => {
    tenantDb.all('SELECT * FROM vehicles WHERE household_id = ?', [householdId], (err, rows) =>
      resolve(rows || [])
    );
  });

  const categories = await new Promise((resolve) => {
    tenantDb.all(
      'SELECT * FROM finance_budget_categories WHERE household_id = ?',
      [householdId],
      (err, rows) => resolve(rows || [])
    );
  });

  for (const [norm, txs] of Object.entries(groups)) {
    const isRecurring = txs.length >= 2;
    const avgAmount = txs.reduce((sum, t) => sum + t.amount, 0) / txs.length;
    const lastTx = txs[txs.length - 1];

    // Try to identify category via keywords
    let autoCategory = null;
    for (const [cat, keywords] of Object.entries(CATEGORY_KEYWORDS)) {
      if (keywords.some((kw) => lastTx.description.toUpperCase().includes(kw))) {
        autoCategory = cat;
        break;
      }
    }

    // Try to identify member by full name or first name
    let memberId = null;
    for (const m of members) {
      const mName = m.name?.toUpperCase();
      const mFirstName = m.first_name?.toUpperCase();
      if (
        (mName && lastTx.description.toUpperCase().includes(mName)) ||
        (mFirstName && lastTx.description.toUpperCase().includes(mFirstName))
      ) {
        memberId = m.id;
        break;
      }
    }

    // Check against existing recurring costs
    const existing = existingCosts.find(
      (ec) =>
        normalizeDescription(ec.name) === norm ||
        (ec.name && lastTx.description.toUpperCase().includes(ec.name.toUpperCase()))
    );

    suggestions.push({
      name: lastTx.description,
      normalized: norm,
      amount: Math.abs(avgAmount),
      is_income: avgAmount > 0,
      category_id: autoCategory || (avgAmount > 0 ? 'income' : 'utility'),
      frequency: 'monthly',
      count: txs.length,
      last_date: lastTx.date,
      is_recurring: isRecurring,
      member_id: memberId,
      existing_id: existing?.id || null,
      already_exists: !!existing,
    });
  }

  return {
    suggestions: suggestions
      .filter((s) => s.is_recurring || s.already_exists || s.amount > 50)
      .sort((a, b) => b.count - a.count),
    vehicles,
    categories,
  };
}

/**
 * Item 274: Advanced Statement Processing (CSV or PDF)
 */
router.post(
  '/process-statement',
  authenticateToken,
  requireHouseholdRole('member'),
  useTenantDb,
  upload.single('statement'),
  async (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });

    let transactions = [];

    try {
      if (req.file.mimetype === 'application/pdf') {
        transactions = await extractTransactionsFromPdf(req.file.path);
      } else {
        // CSV Parsing
        const results = [];
        const parser = fs
          .createReadStream(req.file.path)
          .pipe(parse({ columns: true, skip_empty_lines: true, trim: true }));
        for await (const record of parser) results.push(record);

        if (results.length === 0) throw new Error('CSV is empty');

        // Identify columns
        const keys = Object.keys(results[0]);
        const dateKey = keys.find((k) => k.toLowerCase().includes('date'));
        const descKey = keys.find(
          (k) => k.toLowerCase().includes('desc') || k.toLowerCase().includes('memo')
        );
        const amountKey = keys.find(
          (k) => k.toLowerCase().includes('amount') || k.toLowerCase().includes('value')
        );

        if (!dateKey || !descKey || !amountKey) {
          throw new Error('Could not identify Date, Description, and Amount columns in CSV');
        }

        transactions = results.map((r) => ({
          date: r[dateKey],
          description: r[descKey],
          amount: parseFloat(r[amountKey].replace(/[^0-9.-]+/g, '')),
        }));
      }

      const analysis = await analyzeTransactions(req.tenantDb, req.hhId, transactions);
      res.json(analysis);
    } catch (err) {
      res.status(400).json({ error: err.message });
    } finally {
      if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
    }
  }
);

router.post(
  '/analyze-statement',
  authenticateToken,
  requireHouseholdRole('member'),
  useTenantDb,
  upload.single('statement'),
  async (req, res) => {
    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded' });
    }

    const results = [];
    const parser = fs.createReadStream(req.file.path).pipe(
      parse({
        columns: true,
        skip_empty_lines: true,
        trim: true,
      })
    );

    try {
      for await (const record of parser) {
        results.push(record);
      }
    } catch (err) {
      return res.status(400).json({ error: 'Failed to parse CSV: ' + err.message });
    } finally {
      fs.unlinkSync(req.file.path);
    }

    // Try to find columns for Date, Description, and Amount
    const sample = results[0];
    if (!sample) {
      return res.status(400).json({ error: 'CSV is empty' });
    }

    const keys = Object.keys(sample);
    const dateKey = keys.find((k) => k.toLowerCase().includes('date'));
    const descKey = keys.find(
      (k) =>
        k.toLowerCase().includes('desc') ||
        k.toLowerCase().includes('memo') ||
        k.toLowerCase().includes('transaction')
    );
    const amountKey = keys.find(
      (k) =>
        k.toLowerCase().includes('amount') ||
        k.toLowerCase().includes('value') ||
        k.toLowerCase().includes('subtotal')
    );
    const creditKey = keys.find((k) => k.toLowerCase().includes('credit'));
    const debitKey = keys.find((k) => k.toLowerCase().includes('debit'));

    if (!dateKey || !descKey || (!amountKey && (!creditKey || !debitKey))) {
      return res
        .status(400)
        .json({ error: 'Could not identify Date, Description, and Amount columns', columns: keys });
    }

    const transactions = results.map((r) => {
      let amount = 0;
      if (amountKey) {
        amount = parseFloat(r[amountKey].replace(/[^0-9.-]+/g, ''));
      } else {
        const credit = parseFloat(r[creditKey]?.replace(/[^0-9.-]+/g, '') || 0);
        const debit = parseFloat(r[debitKey]?.replace(/[^0-9.-]+/g, '') || 0);
        amount = credit !== 0 ? credit : -debit;
      }

      return {
        date: r[dateKey],
        description: r[descKey],
        amount: amount,
        normalized: normalizeDescription(r[descKey]),
      };
    });

    // Analyze for recurring patterns using the shared analysis logic
    // (deduplicated — previously this endpoint carried its own inline copy of the
    // grouping/matching logic, which is exactly the drift that hollowed out
    // analyzeTransactions() above.)
    const analysis = await analyzeTransactions(req.tenantDb, req.hhId, transactions);
    res.json(analysis);
  }
);

module.exports = router;
