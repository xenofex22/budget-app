const validNumber = value => value != null && value !== "" && Number.isFinite(Number(value));
const cents = value => Math.round(Number(value) * 100);

function activeSavingsYear(now = new Date()) {
  const dubai = new Date(now.getTime() + 4 * 3600000);
  return dubai.getUTCFullYear() + (dubai.getUTCMonth() === 11 && dubai.getUTCDate() >= 27 ? 1 : 0);
}

function closingRecord(budget, year, now = new Date()) {
  if (!Number.isInteger(year) || year < 1900 || year >= activeSavingsYear(now)) return null;
  const december = budget?.monthly?.[year]?.December;
  if (!validNumber(december?.current) || !Array.isArray(december.expenses)) return null;
  if (december.expenses.some(row => row.expected != null && row.expected !== "" && !validNumber(row.expected))) return null;
  const current = cents(december.current);
  const expected = december.expenses.reduce((sum, row) => sum + cents(row.expected || 0), 0);
  return {
    year, amount: (current - expected) / 100, currentBalance: current / 100,
    expectedExpenses: expected / 100, currency: budget?.general?.currency || "AED",
    cutoff: year + "-12-27", recordedAt: now.toISOString(),
    source: "saved-december-budget",
  };
}

function parseRecords(raw) {
  const entries = Array.isArray(raw)
    ? Array.from({length: Math.floor(raw.length / 2)}, (_, i) => [raw[i * 2], raw[i * 2 + 1]])
    : Object.entries(raw || {});
  const rows = [];
  for (const [key, value] of entries) {
    try {
      const row = typeof value === "string" ? JSON.parse(value) : value;
      if (row?.year === Number(key) && Number.isFinite(row.amount) && row.currency) rows.push(row);
    } catch { /* Leave malformed records alone. */ }
  }
  return rows.sort((a, b) => a.year - b.year);
}

async function captureClosedYears(command, key, budget, now = new Date()) {
  const existing = parseRecords(await command("HGETALL", key));
  const known = new Set(existing.map(row => row.year));
  let attempted = false;
  for (const yearKey of Object.keys(budget?.monthly || {})) {
    const year = Number(yearKey);
    if (known.has(year)) continue;
    const record = closingRecord(budget, year, now);
    if (!record) continue;
    // Do not overwrite a previously closed year, even from another device.
    await command("HSETNX", key, String(year), JSON.stringify(record));
    attempted = true;
  }
  const records = attempted ? parseRecords(await command("HGETALL", key)) : existing;
  return records.filter(row => row.year < activeSavingsYear(now));
}
module.exports = { activeSavingsYear, closingRecord, parseRecords, captureClosedYears };
