import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {activeBudgetYear,monthKey,loadPlanningMonths,persistPlanningMonths,carryPlan,yearEndProjection,daysUntilBudgetCutoff} from "../src/monthlyPlanning.mjs";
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
