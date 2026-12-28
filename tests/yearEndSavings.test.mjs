import test from "node:test";
import assert from "node:assert/strict";
import savings from "../lib/server/yearEndSavings.js";
const {activeSavingsYear, closingRecord, captureClosedYears} = savings;

function fakeRedis() {
  const hashes = new Map();
  return async (op, key, field, value) => {
    if (!hashes.has(key)) hashes.set(key, new Map());
    const hash = hashes.get(key);
    if (op === "HGETALL") return [...hash.entries()].flat();
    if (op === "HSETNX") {
      if (hash.has(field)) return 0;
      hash.set(field,value);
      return 1;
    }
    throw Error(op);
  };
}
const before = new Date("2026-12-26T19:59:59Z");
const after = new Date("2026-12-26T20:00:00Z");
const budget = {general:{currency:"AED"},monthly:{
  2026:{December:{current:15000,expenses:[{expected:2000,actual:300}]}},
  2027:{January:{current:99999,expenses:[]}},
}};

test("closing record is based only on saved December data after Dubai cutoff",()=>{
  assert.equal(activeSavingsYear(before),2026);
  assert.equal(activeSavingsYear(after),2027);
  assert.equal(closingRecord(budget,2026,before),null);
  assert.equal(closingRecord(budget,2027,after),null);
  assert.equal(closingRecord(budget,2026,after).amount,13000);
  assert.equal(closingRecord({monthly:{2026:{December:{expenses:[]}}}},2026,after),null);
  assert.equal(closingRecord({monthly:{2026:{December:{current:0,expenses:[]}}}},2026,after).amount,0);
});

test("recorded closing years remain frozen and isolated across accounts and future edits",async()=>{
  const command = fakeRedis();
  const original = JSON.stringify(budget);
  assert.deepEqual(await captureClosedYears(command,"account-A",budget,before),[]);
  const first = await captureClosedYears(command,"account-A",budget,after);
  assert.equal(first[0].amount,13000);
  assert.equal(JSON.stringify(budget),original);
  const edited = {monthly:{2026:{December:{current:99999,expenses:[]}},2027:{December:{current:50000,expenses:[{expected:1000}]}}}};
  assert.deepEqual(await captureClosedYears(command,"account-A",edited,after),first);
  assert.equal((await captureClosedYears(command,"account-B",edited,after))[0].amount,99999);
  const rollover = new Date("2027-12-26T20:00:00Z");
  const next = await captureClosedYears(command,"account-A",edited,rollover);
  assert.equal(next[0].amount,13000);
  assert.equal(next[1].amount,49000);
  assert.deepEqual(await captureClosedYears(command,"account-A",{},rollover),next);
});