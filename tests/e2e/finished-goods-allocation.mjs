import assert from "node:assert/strict";
import { confirmJimatek, finishedPallets, packingCsv, pickQuantity, placeDemoPallet, planJimatek } from "../../apps/portal/src/workflows/finishedGoodsDemo.ts";

const stock = { documents: [] };
const preview = planJimatek(stock, 10_000);
assert.equal(preview.picks.length, 25);
assert.equal(preview.picks.reduce((total, pick) => total + pickQuantity(pick), 0), 10_000);
const first = confirmJimatek(stock, preview);
const rows = packingCsv(first.doc).trimEnd().split("\r\n").slice(1).map(line => line.split(","));
assert.equal(rows.length, 10_000);
assert.equal(new Set(rows.map(row => row[7])).size, 10_000);
assert.equal(new Set(rows.map(row => row[8])).size, 10_000);
assert.equal(new Set(rows.map(row => row[6])).size, 500);
assert.equal(new Set(rows.map(row => row[4])).size, 4);
assert.ok(rows.every(row => !row[4].includes("HOLD") && !row[4].includes("STAGING")));
assert.throws(() => planJimatek(first.data, 10_000), /Kurang 9\.600 unit/);

const discrepancy = placeDemoPallet(first.data, "PAL-JIM-027", 399, "FG-B-02");
const held = finishedPallets(discrepancy).find(row => row.id === 27);
assert.ok(held.hold);
assert.equal(held.location, "FG-HOLD-01");
assert.equal(held.received, 399);
assert.equal(pickQuantity(held), 0);
assert.throws(() => planJimatek(discrepancy, 800), /Kurang 400 unit/);

const placed = placeDemoPallet(first.data, "PAL-JIM-027", 400, "FG-B-02");
const second = confirmJimatek(placed, planJimatek(placed, 800));
assert.deepEqual(second.doc.picks.map(pick => [pick.pallet, pick.location]), [[26,"FG-A-02"],[27,"FG-B-02"]]);
const secondSerials = new Set(packingCsv(second.doc).trimEnd().split("\r\n").slice(1).map(line => line.split(",")[7]));
assert.ok(rows.every(row => !secondSerials.has(row[7])));
assert.throws(() => planJimatek(stock, 10_001), /kelipatan 20/);

const stale = planJimatek(stock, 400);
const afterAnotherAllocation = confirmJimatek(stock, planJimatek(stock, 20));
assert.throws(() => confirmJimatek(afterAnotherAllocation.data, stale), /Alokasi stok berubah/);
console.log("PASS alokasi 10.000 meter, CSV unik, penempatan, Hold, kekurangan dan pratinjau basi.");
