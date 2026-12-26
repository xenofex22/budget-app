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

// The 27th is the salary rollover day, not an additional forecast spending day.
// Keep the calendar year's December balance visible after its cutoff, without
// counting next year's January budget or inventing a remaining spending day.
export function yearEndProjection(storage, period, forecastAverage, now=new Date()) {
  const year = new Date(now.getTime() + 4 * 3600000).getUTCFullYear();
  const activeIndex = period.year > year ? 11 : period.monthIndex;
  const monthly = readYear(storage, year);
  const activeMonth = monthly[months[activeIndex]] || {};
  const expected = (activeMonth.expenses || []).reduce(
    (sum, item) => sum + Number(item.expected || 0), 0
  );
  let forecastBalance = Number(activeMonth.current || 0) - expected;
  for (let i = activeIndex + 1; i <= 11; i += 1) {
    forecastBalance += Number(monthly[months[i]]?.income || 0) -
      Number(monthly[months[i]]?.expense || 0);
  }

  const daysRemaining = calendarDaysUntilBudgetCutoff(monthKey(year, 11), now);
  return {
    daysRemaining,
    dailyAllowance: daysRemaining > 0 ? forecastBalance / daysRemaining : null,
    projectedAdditionalSaving: forecastBalance - forecastAverage * daysRemaining,
  };
}
