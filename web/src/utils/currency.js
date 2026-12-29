// household.currency is stored as an ISO code by the server default ('GBP',
// see server/routes/households.js) but the UI treats it as a display symbol
// (HouseholdDetailsView's "Currency Symbol" select offers '£', '$', '€', '¥').
// Widgets concatenate it directly as a prefix, so a code like "GBP" would render
// as "GBP0". Normalize to a symbol for display.
const CODE_TO_SYMBOL = {
  GBP: '£',
  USD: '$',
  EUR: '€',
  JPY: '¥',
};

export const currencySymbol = (value) => {
  if (!value) return '£';
  return CODE_TO_SYMBOL[value] || value;
};
