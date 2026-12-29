const { parseScheduleItems } = require('../services/shopping_scheduler');

// Defense-in-depth for the nightly shopping scheduler. The API now rejects
// non-array `items`, but rows written BEFORE that fix (or via direct DB access)
// may still hold malformed / non-array JSON. processSchedules does
// JSON.parse(schedule.items).forEach(...) inside an un-awaited async callback,
// so a throw there is an unhandled rejection that crashes the whole process.
// parseScheduleItems must NEVER throw and must ALWAYS return an array.
describe('🛒 parseScheduleItems — never throws, always returns an array', () => {
  test('valid JSON array passes through', () => {
    expect(parseScheduleItems('[{"name":"milk","quantity":2}]')).toEqual([
      { name: 'milk', quantity: 2 },
    ]);
  });

  test('empty array passes through', () => {
    expect(parseScheduleItems('[]')).toEqual([]);
  });

  test('malformed JSON returns [] (does not throw)', () => {
    expect(parseScheduleItems('not json at all')).toEqual([]);
  });

  test('JSON string (non-array) returns []', () => {
    expect(parseScheduleItems('"milk, eggs"')).toEqual([]);
  });

  test('JSON object (non-array) returns []', () => {
    expect(parseScheduleItems('{"milk":1}')).toEqual([]);
  });

  test('JSON number (non-array) returns []', () => {
    expect(parseScheduleItems('42')).toEqual([]);
  });

  test('JSON "null" returns []', () => {
    expect(parseScheduleItems('null')).toEqual([]);
  });

  test('null input returns []', () => {
    expect(parseScheduleItems(null)).toEqual([]);
  });

  test('undefined input returns []', () => {
    expect(parseScheduleItems(undefined)).toEqual([]);
  });

  test('empty string returns []', () => {
    expect(parseScheduleItems('')).toEqual([]);
  });
});
