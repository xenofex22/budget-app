export const months = ["January","February","March","April","May","June","July","August","September","October","November","December"];
export function activeBudgetYear(configuredYear, periodYear) {
  return Math.max(Number(configuredYear) || periodYear, periodYear);
}
export function monthKey(year, index) {
  const d = new Date(Date.UTC(year, index, 1));
  return d.getUTCFullYear() + ":" + months[d.getUTCMonth()];
}
export function monthParts(key) {
  const [year, month] = key.split(":");
  return { year: Number(year), month, index: months.indexOf(month) };
}
export function monthLabel(key, baseYear) {
  const {year, month} = monthParts(key);
  return year === baseYear ? month : month + " " + year;
}
export function blankMonth() { return {current:0, expenses:[], income:0, expense:0}; }
export function carryPlan(previous, existing) {
  const prior = previous || blankMonth();
  const target = existing || {};
  const rows = Array.isArray(target.expenses) ? target.expenses : [];
  // Existing plans, including deliberately zero amounts, remain authoritative.
  // A bank-created month can contain only the live Cards row; seed other rows.
  const names = new Set(rows.map(r => String(r.name || "").trim().toLowerCase()));
  const copied = (prior.expenses || []).filter(r => String(r.name || "").trim() && String(r.name).trim().toLowerCase() !== "cards")
    .map(r => ({name:r.name, expected:Number(r.expected || 0), actual:0}));
  return {
    ...blankMonth(), ...target,
    income: target.income ?? prior.income ?? 0,
    expense: target.expense ?? prior.expense ?? 0,
    expenses: [...rows, ...copied.filter(r => !names.has(String(r.name).trim().toLowerCase()))],
    planInitialized: true,
  };
}
export function readYear(storage, year) {
  try { const value = JSON.parse(storage.getItem("monthlyData_"+year) || "{}"); return value && typeof value === "object" && !Array.isArray(value) ? value : {}; }
  catch { return {}; }
}
export function loadPlanningMonths(storage, year) {
  const data = {};
  // Load preceding December as the rollover template, but never write it.
  const previousYear = readYear(storage, year-1);
  const current = readYear(storage, year);
  const next = readYear(storage, year+1);
  let prior = previousYear.December;
  for(let i=0;i<13;i++) {
    const key=monthKey(year,i), p=monthParts(key);
    const saved=(p.year===year?current:next)[p.month];
    // Only initialize missing months. A saved month is never overwritten.
    data[key]=saved ? {...blankMonth(), ...saved} : (prior ? carryPlan(prior) : blankMonth());
    prior=data[key];
  }
  return data;
}
export function persistPlanningMonths(storage, data, year) {
  const years = new Map();
  for(const [key, value] of Object.entries(data)) {
    const p=monthParts(key);
    if(p.year!==year && !(p.year===year+1 && p.index===0)) continue;
    if(!years.has(p.year)) years.set(p.year,readYear(storage,p.year));
    years.get(p.year)[p.month]=value;
  }
  for(const [y, value] of years) {
    const k="monthlyData_"+y, json=JSON.stringify(value);
    if(storage.getItem(k)!==json) storage.setItem(k,json);
  }
}
function calendarDaysUntilBudgetCutoff(key, date) {
  const p=monthParts(key);
  const today=new Date(date.getTime()+4*3600000);
  return Math.max(0,Math.round((Date.UTC(p.year,p.index,27)-Date.UTC(today.getUTCFullYear(),today.getUTCMonth(),today.getUTCDate()))/86400000));
}


export function daysUntilBudgetCutoff(key, date=new Date()) {
  return Math.max(1, calendarDaysUntilBudgetCutoff(key, date));
}

// Shared with Monthly Budget: the active account is already the live balance.
// Only later months contribute forecast income and expense.
export function forecastBalanceForMonths(planning, activeKey, targetKey) {
  const active = monthParts(activeKey);
  const target = monthParts(targetKey);
  const activeMonth = planning[activeKey] || {};
  const currentBalance = Number(activeMonth.current || 0);
  const expectedExpenses = (activeMonth.expenses || []).reduce(
    (sum, row) => sum + Number(row.expected || 0), 0
  );
  const futureMonths = [];
  const count = (target.year - active.year) * 12 + target.index - active.index;
  for (let i = 1; i <= count; i++) {
    const key = monthKey(active.year, active.index + i);
    const month = planning[key] || {};
    futureMonths.push({key, income: Number(month.income || 0), expense: Number(month.expense || 0)});
  }
  const futureIncome = futureMonths.reduce((sum, month) => sum + month.income, 0);
  const futureExpenses = futureMonths.reduce((sum, month) => sum + month.expense, 0);
  return { currentBalance, expectedExpenses, futureIncome, futureExpenses, futureMonths,
    forecastBalance: currentBalance - expectedExpenses + futureIncome - futureExpenses };
}

// The 27th is the salary rollover day, not an additional forecast spending day.
export function yearEndForecastDetails(storage, period, forecastAverage, now=new Date()) {
  const year = period.year;
  const activeKey = monthKey(year, period.monthIndex);
  const targetKey = monthKey(year, 11);
  const monthly = loadPlanningMonths(storage, year);
  const saved = readYear(storage, year);
  const balance = forecastBalanceForMonths(monthly, activeKey, targetKey);
  const daysRemaining = calendarDaysUntilBudgetCutoff(targetKey, now);
  const forecastDailySpend = forecastAverage * daysRemaining;
  const savedCurrent = saved[period.month]?.current;
  return {
    ...balance,
    year,
    activeMonth: period.month,
    hasSavedCurrent: savedCurrent != null && savedCurrent !== "" && Number.isFinite(Number(savedCurrent)),
    futureMonths: balance.futureMonths.map(row => ({...row, inherited: !saved[monthParts(row.key).month]})),
    daysRemaining,
    dailyAllowance: daysRemaining > 0 ? balance.forecastBalance / daysRemaining : null,
    forecastDailySpend,
    projectedAdditionalSaving: balance.forecastBalance - forecastDailySpend,
  };
}

export function yearEndProjection(storage, period, forecastAverage, now=new Date()) {
  const {year, daysRemaining, dailyAllowance, projectedAdditionalSaving} =
    yearEndForecastDetails(storage, period, forecastAverage, now);
  return {year, daysRemaining, dailyAllowance, projectedAdditionalSaving};
}

// The closing balance might already be carried into the active bank account.
// The difference is comparable balance growth, not an assumption about transfers.
export function compareYearEndSavings(closedYears, forecastYear, projectedBalance, currency) {
  const prior = closedYears.find(row => row.year === forecastYear - 1 && row.currency === currency);
  return { prior: prior || null, netChange: prior ? projectedBalance - prior.amount : null };
}
