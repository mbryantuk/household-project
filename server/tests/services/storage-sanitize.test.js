const { sanitizeFileName } = require('../../services/storage');

/**
 * Regression tests for the path-traversal guard on client-supplied upload
 * filenames. A crafted originalname such as '../../../../tmp/x' must never
 * escape the upload directory.
 */
describe('storage sanitizeFileName (path-traversal guard)', () => {
  it('strips ../ traversal segments', () => {
    expect(sanitizeFileName('../../evil.txt')).toBe('evil.txt');
    expect(sanitizeFileName('a/../../b.txt')).toBe('a/b.txt');
    // Leading ../ are removed; the remaining path stays a safe relative subpath.
    expect(sanitizeFileName('../../../../etc/passwd')).toBe('etc/passwd');
  });

  it('blocks backslash traversal', () => {
    expect(sanitizeFileName('..\\..\\win.txt')).toBe('win.txt');
  });

  it('preserves legitimate subdirectories (e.g. S3 backup keys)', () => {
    expect(sanitizeFileName('backups/hh-1-backup.zip')).toBe('backups/hh-1-backup.zip');
  });

  it('falls back to a generated name for empty or dot-only input', () => {
    expect(sanitizeFileName('')).toMatch(/^upload-\d+$/);
    expect(sanitizeFileName('..')).toMatch(/^upload-\d+$/);
    expect(sanitizeFileName('.')).toMatch(/^upload-\d+$/);
    expect(sanitizeFileName(null)).toMatch(/^upload-\d+$/);
    expect(sanitizeFileName(undefined)).toMatch(/^upload-\d+$/);
  });

  it('never leaves a .. segment in the output', () => {
    const out = sanitizeFileName('foo/../../../bar');
    expect(out.split('/')).not.toContain('..');
  });
});
