import assert from "node:assert/strict";
import { processes } from "../../apps/portal/src/parameters/catalog.ts";
import { finishLineStep, isAutoLine, lineGroups, newLineExample, startLineStep } from "../../apps/portal/src/workflows/autoLineDemo.ts";

assert.deepEqual(lineGroups.map(({start,end})=>[start,end]),[[1,5],[6,16],[17,25],[26,27]]);
assert.deepEqual([5,6,16,17].map(isAutoLine),[false,true,true,false]);
assert.equal(processes.length,27);
assert.deepEqual(processes.slice(10,12).map(([,label])=>label),["Unloading Meter (Aging)","Loading Meter (Aging)"]);

const manual=newLineExample(1);
assert.equal(startLineStep(manual,2),manual);
assert.equal(finishLineStep(manual,1,"PASS"),manual);
const busy=startLineStep(manual,1);
assert.equal(busy.state,"busy");
assert.equal(startLineStep(busy,1),busy);
const next=finishLineStep(busy,1,"PASS");
assert.equal(next.next,2);
assert.equal(next.results[0].outcome,"PASS");

const wvt=finishLineStep(startLineStep(newLineExample(8),8),8,"PASS");
assert.equal(wvt.next,9);
const held=finishLineStep(startLineStep(wvt,9),9,"NG");
assert.equal(held.state,"hold");
assert.equal(held.next,9);
assert.equal(startLineStep(held,10),held);
const fault=finishLineStep(startLineStep(newLineExample(10),10),10,"Gangguan alat");
assert.equal(fault.state,"hold");
assert.equal(fault.next,10);

const packing=finishLineStep(startLineStep(newLineExample(25),25),25,"PASS");
assert.equal(packing.next,26);
assert.equal(startLineStep(packing,26),packing);
console.log("PASS AutoLine: batas 27 proses, manual, PLC, ulang trigger, hold, dan serah terima packing.");
