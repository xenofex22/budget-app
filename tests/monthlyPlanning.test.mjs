import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {activeBudgetYear,monthKey,loadPlanningMonths,persistPlanningMonths,carryPlan,yearEndProjection,daysUntilBudgetCutoff,yearEndForecastDetails,forecastBalanceForMonths,compareYearEndSavings} from "../src/monthlyPlanning.mjs";
const source=readFileSync(new URL("../src/budgetPeriod.js",import.meta.url),"utf8");
const {getBudgetPeriod}=await import("data:text/javascript;base64,"+Buffer.from(source).toString("base64"));
test("Dubai salary-year cutoff remains correct across New Year and future years",()=>{
 for(const [stamp,year,index] of [
 ["2026-12-26T19:59:59Z",2026,11],["2026-12-26T20:00:00Z",2027,0],
 ["2026-12-31T20:00:00Z",2027,0],["2027-01-26T20:00:00Z",2027,1],
 ["2027-12-26T20:00:00Z",2028,0]]){
 const period=getBudgetPeriod(new Date(stamp));assert.equal(period.year,year);assert.equal(period.monthIndex,index);assert.equal(activeBudgetYear(2026,period.year),year);
 }
});
test("January preview preserves historical data and saved zero forecasts",()=>{
 const dec={current:12000,income:21000,expense:7000,expenses:[{name:"Rent",expected:1000,actual:500},{name:"Cards",expected:600,actual:0}]};
 const original=JSON.stringify({December:dec});const map=new Map([["monthlyData_2026",original]]);
 const storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v)};
 const view=loadPlanningMonths(storage,2026);assert.equal(Object.keys(view).length,13);
 const jan=view["2027:January"];assert.equal(jan.income,21000);assert.equal(jan.current,0);assert.deepEqual(jan.expenses,[{name:"Rent",expected:1000,actual:0}]);assert.equal(map.size,1);
 persistPlanningMonths(storage,{"2027:January":{...jan,income:0}},2026);
 assert.equal(map.get("monthlyData_2026"),original);
 const next=loadPlanningMonths(storage,2027);assert.equal(next["2027:January"].income,0);assert.equal(next["2027:February"].income,0);assert.equal(monthKey(2027,12),"2028:January");
});
test("copy missing plan preserves existing balances and rows",()=>{
 const existing={current:420,income:0,expenses:[{name:"Rent",expected:80,actual:10}]};
 const result=carryPlan({current:800,income:900,expense:200,expenses:[{name:"Rent",expected:90,actual:40},{name:"Internet",expected:20,actual:10}]},existing);
 assert.equal(result.current,420);assert.equal(result.income,0);assert.deepEqual(result.expenses,[existing.expenses[0],{name:"Internet",expected:20,actual:0}]);
});


test("26 December: one remaining day, not two, and January preview is excluded", () => {
  const data = new Map([
    ["monthlyData_2026", JSON.stringify({December: {current: 17000, expenses: [{expected: 1000}]}})],
    ["monthlyData_2027", JSON.stringify({January: {current: 50000, income: 30000, expense: 1000}})],
  ]);
  const storage = {getItem: key => data.get(key) ?? null};
  const now = new Date("2026-12-26T19:59:59Z");
  const result = yearEndProjection(storage, getBudgetPeriod(now), 450, now);
  assert.equal(daysUntilBudgetCutoff("2026:December", now), 1);
  assert.deepEqual(result, {year: 2026, daysRemaining: 1, dailyAllowance: 16000, projectedAdditionalSaving: 15550});
});

test("projection uses the same day count as monthly budget before cutoff", () => {
  const storage = {getItem: () => JSON.stringify({
    November: {current: 10000, expenses: [{expected: 1000}]},
    December: {income: 8000, expense: 2000},
  })};
  const now = new Date("2026-11-25T12:00:00Z");
  const result = yearEndProjection(storage, getBudgetPeriod(now), 300, now);
  assert.equal(result.daysRemaining, 32);
  assert.equal(result.dailyAllowance, 15000 / 32);
  assert.equal(result.projectedAdditionalSaving, 15000 - 300 * 32);
});

test("27 December Dubai midnight rolls year-end forecast to next budget year", () => {
  const data = new Map([
    ["monthlyData_2026", JSON.stringify({December: {current: 16000}})],
    ["monthlyData_2027", JSON.stringify({January: {current: 10000, income: 2000, expense: 1000, expenses: [{expected: 500}]}})],
    ["monthlyData_2028", JSON.stringify({January: {current: 999999, income: 999999}})],
  ]);
  const original = [...data.entries()];
  const storage = {getItem: key => data.get(key) ?? null};
  for (const [stamp, days] of [
    ["2026-12-26T20:00:00Z", 365], // Dubai 27 Dec
    ["2026-12-27T20:00:00Z", 364], // Dubai 28 Dec
    ["2026-12-30T20:00:00Z", 361], // Dubai 31 Dec
    ["2026-12-31T20:00:00Z", 360], // Dubai 1 Jan
  ]) {
    const now = new Date(stamp);
    const result = yearEndProjection(storage, getBudgetPeriod(now), 30, now);
    assert.equal(result.year, 2027);
    assert.equal(result.daysRemaining, days);
    // Active January current less expected expenses plus eleven months of
    // carried forecast income and expense, excluding the 2028 January preview.
    assert.equal(result.dailyAllowance, 20500 / days);
    assert.equal(result.projectedAdditionalSaving, 20500 - 30 * days);
  }
  assert.deepEqual([...data.entries()], original);
});

test("future salary-year rollover remains automatic", () => {
  const storage = {getItem: key => key === "monthlyData_2028"
    ? JSON.stringify({January: {current: 10000}}) : null};
  const now = new Date("2027-12-26T20:00:00Z");
  const result = yearEndProjection(storage, getBudgetPeriod(now), 10, now);
  assert.equal(result.year, 2028);
  assert.equal(result.daysRemaining, 366);
  assert.equal(result.projectedAdditionalSaving, 10000 - 3660);
});

test("New Year's Day uses new calendar year and excludes the following January", () => {
  const storage = {getItem: key => key === "monthlyData_2027"
    ? JSON.stringify({January: {current: 10000}, December: {income: 5000}})
    : JSON.stringify({December: {current: 999999}, January: {current: 999999}})};
  const now = new Date("2026-12-31T20:00:00Z");
  const result = yearEndProjection(storage, getBudgetPeriod(now), 30, now);
  assert.equal(result.daysRemaining, 360);
  assert.equal(result.projectedAdditionalSaving, 15000 - 360 * 30);
});

test("reconcile all later months, preserve saved zeroes, and exclude active salary and next January", () => {
  const monthly = {January: {current: 15000, income: 99999, expense: 99999, expenses: [{expected: 2000, actual: 9999}]}};
  // Distinct values make skipping or repeating any month detectable.
  for (let i=1; i<=11; i++) {
    monthly[monthKey(2027,i).split(":")[1]] = {income: 1000*i, expense: i*200};
  }
  monthly.June = {income: 0, expense: 0};
  const storage = {getItem: key => key==="monthlyData_2027" ? JSON.stringify(monthly)
    : key==="monthlyData_2028" ? JSON.stringify({January:{income:999999,expense:1}}) : null};
  const now = new Date("2026-12-27T20:00:00Z");
  const projection = yearEndForecastDetails(storage, getBudgetPeriod(now), 50, now);
  assert.equal(projection.currentBalance, 15000);
  assert.equal(projection.expectedExpenses, 2000);
  assert.equal(projection.futureMonths.length, 11);
  assert.equal(projection.futureIncome, 61000);
  assert.equal(projection.futureExpenses, 12200);
  assert.equal(projection.forecastDailySpend, 50*364);
  assert.equal(projection.projectedAdditionalSaving, 43600);
  const monthlyView = loadPlanningMonths(storage, 2027);
  assert.equal(forecastBalanceForMonths(monthlyView,"2027:January","2027:December").forecastBalance, projection.forecastBalance);
  assert.equal(projection.futureMonths.find(row=>row.key==="2027:June").inherited,false);
});

test("new annual savings is the increase from the prior closing balance, not double counted", () => {
  const records = [{year:2026, amount:12000, currency:"AED"},{year:2025, amount:5000, currency:"AED"}];
  assert.deepEqual(compareYearEndSavings(records,2027,42000,"AED"), {prior:records[0], netChange:30000});
  assert.equal(compareYearEndSavings(records,2027,10000,"AED").netChange,-2000);
  assert.equal(compareYearEndSavings(records,2027,42000,"USD").netChange,null);
  assert.equal(compareYearEndSavings(records,2028,42000,"AED").netChange,null);
});
