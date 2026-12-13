import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {activeBudgetYear,monthKey,loadPlanningMonths,persistPlanningMonths,carryPlan} from "../src/monthlyPlanning.mjs";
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
