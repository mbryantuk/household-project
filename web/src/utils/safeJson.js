// Safe JSON parsing for render-time data that may be malformed (bad webhook
// records, corrupt schema columns). A throw here would crash the whole route
// via the error boundary, so every parse goes through these helpers.

export const parseJson = (raw, fallback = null) => {
  if (raw == null) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
};

export const parseJsonArray = (raw) => {
  const value = parseJson(raw, []);
  return Array.isArray(value) ? value : [];
};
