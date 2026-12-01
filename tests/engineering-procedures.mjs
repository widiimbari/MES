import assert from "node:assert/strict";
import {test} from "node:test";
import {routeProcedures} from "../apps/portal/src/workflows/routeProcedures.ts";

function positions(procedures){
  const steps=procedures.map((procedure,index)=>({position:index+1,step_settings:{procedure}}));
  return routeProcedures(steps).map(group=>group.map(step=>step.position));
}

test("a returning procedure stays after the intervening operation",()=>{
  assert.deepEqual(positions(["A","A","B","A"]),[[1,2],[3],[4]]);
  assert.deepEqual(positions(["A","B","A"]),[[1],[2],[3]]);
});

test("missing procedure names group only adjacent steps",()=>{
  assert.deepEqual(positions([]),[]);
  assert.deepEqual(positions([null,undefined,"","Test",""]),[[1,2,3],[4],[5]]);
});
