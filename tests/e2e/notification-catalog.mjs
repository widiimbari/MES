// Node 24. Regenerate only after reviewing an actual Web route and its server query.
import {modules,homePath} from '../../apps/portal/src/factoryModules.ts';
import {readFileSync,writeFileSync,readdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import assert from 'node:assert/strict';
const mappings=new Map(), sources=[];
function source(id,kind,unit,values,origin,permission,paths){
  sources.push({id,kind,unit,operators:values.length?['eq']:['lt','lte','eq','gte','gt'],values,origin,permission});
  for(const path of paths.split(' '))mappings.set(path,[...(mappings.get(path)||[]),id]);
}
const wo='work-order planning planning/work-orders/create planning/work-orders/daily-mr planning/work-orders/drafts production/execution/start work-order/technics engineering/work-orders/technics';
source('wo.status','status','status',['Draft','Released','InProduction','Completed','Closed','Cancelled'],'planning.production_orders.status','replacement.read',wo);
source('wo.days_to_due','deadline','day',[],'expected_date - Jakarta business date; Draft only','replacement.read','work-order planning planning/work-orders/create planning/work-orders/drafts');
source('mr.status','status','status',['Requested','Approved','Issued','Received','Variance','Cancelled'],'planning.material_requests + warehouse.material_issues + production.material_receipts','notification.material.read','planning planning/work-orders/daily-mr planning/schedule/jobs warehouse/raw-material/material-release');
source('stock.available','threshold','pcs',[],'warehouse.stock_lots.on_hand - reserved, per mapped lot, materials.uom=pcs','notification.stock.read','warehouse warehouse/raw-material/stock');
source('receipt.variance','status','status',['Variance','Balanced'],'production.material_receipts.has_variance for issued WO','notification.material.read','production production/execution/barcode-sync production/execution/start warehouse/raw-material/movements');
source('defect.status','status','status',['Open','Repairing','Verification','Closed'],'quality.defects.status via production.units','notification.quality.read','quality quality/ng quality/inspection/pqc');
source('repair.status','status','status',['Open','Repairing','Verification','Closed'],'production.repair_actions -> quality.defects.status','notification.quality.read','quality production/stations/repair quality/inspection/repair-review');
source('run.outcome','status','status',['PASS','TEST_NG','FAULT_ERROR','ABORTED'],'production.process_runs (finished only)','notification.production.read','production production/stations/test report/process');
source('laser.outcome','status','status',['PASS','TEST_NG','FAULT_ERROR','ABORTED'],'finished runs with same laser process filter as register','notification.production.read','production/stations/laser');
source('unit.status','status','status',['Created','InProcess','AwaitingRepair','Completed','Packed','Scrapped','Suspended'],'production.units.status','replacement.read','trace work-order/baru');
source('model.status','status','status',['Draft','Released','Retired'],'engineering.model_revisions with explicit site binding','notification.engineering.read','engineering engineering/models/meter-types engineering/models/product-master');
source('route.status','status','status',['Draft','Released','Retired'],'engineering.route_versions via explicitly scoped model revision','notification.engineering.read','engineering product-model product-model/technics set-parameter/alur engineering/parameters/release');
source('daily.target','threshold','meter',[],'dashboard.sql targets: sum noncancelled MR.target_qty per WO, all shifts, Jakarta today','replacement.read','beranda ringkasan reports/production/wo quality/reports/fpy production');
source('daily.attainment','threshold','percent',[],'dashboard.sql finished / target per WO: Jakarta today, all shifts; require measured completions and target','replacement.read','beranda ringkasan reports/production/wo quality/reports/fpy production');
source('daily.fpy','threshold','percent',[],'dashboard.sql first finished Production PASS or TEST_NG per unit; Jakarta today, all shifts','notification.quality.read','beranda ringkasan reports/production/wo quality/reports/fpy production');
source('account.changed','event','event',['changed'],'portal.config_audit account entries only; never rule or inbox activity','access.audit','reports reports/activity/log accounts/web/manage');
const gaps=new Map();function gap(paths,note){for(const p of paths.split(' '))gaps.set(p,note);}
source('wo_attribute.field_count','threshold','field',[],'planning.work_order_attribute_catalog.fields: array length for a verified, unexpired portal.wo_attribute_scope','notification.wo_attribute.read','planning/work-order-attributes');
// Stable locale-independent reasons. A future, different prerequisite gets a new code.
const gapCodes={
  'planning/work-order-attributes':'WO_ATTRIBUTE_SITE_UNVERIFIED',
  'warehouse/raw-material/receipts':'RAW_IQC_DEMO_ONLY',
  'warehouse/raw-material/replacements':'RAW_REPLACEMENT_LEDGER_MISSING',
  'warehouse/raw-material/suppliers':'SUPPLIER_SITE_REGISTER_MISSING',
  'warehouse/finished-goods/packing-lists':'PACKING_LIST_DEMO_ONLY',
  'warehouse/finished-goods/deliveries':'DELIVERY_PROOF_DEMO_ONLY',
  'warehouse/finished-goods/spklu':'SPKLU_RECEIPT_UNCONNECTED',
  'warehouse/layout/raw-material':'RAW_BIN_CAPACITY_MISSING',
  'warehouse/layout/finished-goods':'FG_BIN_CAPACITY_MISSING',
  'production/execution/line-stock':'LINE_LOT_BALANCE_MISSING',
  'production/material-line/loss':'LINE_LOSS_LEDGER_MISSING',
  'quality/inspection/oqc':'OQC_APPROVAL_DEMO_ONLY',
  'quality/inspection/ust-jimatek':'UST_RESULT_UNCONNECTED',
  'quality/inspection/pims':'PIMS_ARCHIVE_UNCONNECTED',
  'quality/reports/ppm':'PPM_POPULATION_UNDEFINED',
  'accounts/desktop/operators':'DESKTOP_ASSIGNMENT_UNCONNECTED',
  'accounts/android/access':'ANDROID_ASSIGNMENT_UNCONNECTED',
  'planning/work-orders/contoh':'PLANNING_SIMULATOR_ONLY',
};
gap('warehouse/raw-material/receipts','Incoming/IQC berasal dari demo_logistics.incoming_lots; sambungkan penerimaan resmi per site.');
gap('warehouse/raw-material/replacements','Penggantian material lini hanya skenario; perlukan transaksi penggantian lot dan WO.');
gap('warehouse/raw-material/suppliers','Belum ada register pemasok operasional berscope site; perlukan identitas dan status pemasok.');
gap('warehouse/finished-goods/packing-lists quality/inspection/oqc','Packing/OQC di demo_logistics; perlukan persetujuan OQC dan packing list resmi per site.');
gap('warehouse/finished-goods/deliveries','Surat jalan dari demo_logistics; perlukan transaksi pengiriman dan bukti terima per site.');
gap('warehouse/finished-goods/spklu','Integrasi SPKLU belum tersedia; perlukan tanda terima resmi terkait produk/site.');
gap('warehouse/layout/raw-material warehouse/layout/finished-goods','Tidak ada register layout/batas kapasitas resmi; hubungkan bin, kapasitas dan site.');
gap('production/execution/line-stock','Saldo lini belum disajikan oleh register operasional; perlukan saldo lot per lini dan unit ukur.');
gap('production/material-line/loss','Tidak ada transaksi loss pada halaman operasional; catat kehilangan material, unit, WO dan lini.');
gap('quality/inspection/ust-jimatek','Hasil UST belum tersambung ke halaman operasional; perlukan identitas uji dan unit.');
gap('quality/inspection/pims','Arsip PIMS belum tersambung; perlukan status impor resmi dan pemilik site.');
gap('quality/reports/ppm','Tidak ada agregat PPM operasional pada halaman; tentukan pembilang, penyebut dan periode resmi.');
gap('accounts/desktop/operators accounts/android/access','Tidak ada event penugasan akun khusus platform; tambahkan penanda platform dan audit site dari subsistem terkait.');
gap('planning/work-orders/contoh','Rute contoh simulator; gunakan transaksi Planning riil sebelum mengaktifkan.');
source('recipe.revision','threshold','revision',[],'engineering.recipe_versions referenced by an enabled step on a site-bound model','notification.engineering.read','set-parameter/resep');
source('function.revision','threshold','revision',[],'released recipe revision used on a site-bound model','notification.engineering.read','system/function');
source('process.sequence','threshold','position',[],'engineering.process_definitions.sequence_default on a site-bound model','notification.engineering.read','system/process');
source('replacement.status','status','status',['Pending','Approved','Rejected'],'planning.meter_replacements, filtered again by portal.visible','replacement.read','planning/work-orders/drafts');
source('role.permission','status','status',['Defined'],'mes.role_permissions shown in roles register; only roles actually assigned within site','access.audit','accounts accounts/permissions/roles');
source('station.present','status','status',['Active'],'active mes.stations register via site_id','notification.engineering.read','set-parameter/station production/stations/autoline');
source('packing.link','event','event',['packed'],'warehouse.packing_links, current link for unit','notification.production.read','warehouse/finished-goods/products');
source('model.published','threshold','revision',[],'published-models register: latest released revision per active model, explicitly bound to site','notification.engineering.read','warehouse/finished-goods/jimatek');
const menus=[];
function add(path,module,group,label){assert(!menus.some(x=>x.path===path),path);assert(mappings.has(path)!==gaps.has(path),'unreviewed or ambiguous: '+path);if(gaps.has(path))assert(gapCodes[path],path);menus.push({path,module,group,label,sources:mappings.get(path)||[],gap:gaps.get(path)||(path==='planning/work-order-attributes'?'Cakupan katalog atribut WO belum terverifikasi untuk site ini.':null),gap_code:gapCodes[path]||null});}
add(homePath,'home',null,'Beranda');for(const m of modules){add(m.path,m.path,null,m.label);for(const a of m.areas)for(const p of a.pages)add(p.path,m.path,a.path,p.label);}
add('product-model/technics','engineering','engineering/routes','Detail revisi rute');add('planning/work-orders/contoh','planning','planning/work-orders','Contoh alur Planning');
assert.equal(mappings.size+gaps.size,menus.length);
// Guard independently of the page array for new literal deep links in portal code.
const portal=fileURLToPath(new URL('../../apps/portal/src/',import.meta.url));
const known=new Set([...menus.map(x=>x.path),...modules.flatMap(m=>m.areas.map(a=>a.path)),'main-content']);
for(const f of readdirSync(portal,{recursive:true}).filter(x=>/\.(tsx|ts)$/.test(x))){
  const text=readFileSync(join(portal,f),'utf8');
  for(const [,path] of text.matchAll(/["']#([a-z][a-z\d/-]*)(?=[?"'])/g)){
    if(!path.endsWith('/'))assert(known.has(path),`Review new literal route ${path} (${f})`);
  }
}
for(const s of sources)s.recipients=['pic','assigned_role',...(['mr.status','receipt.variance','defect.status','repair.status','account.changed','replacement.status'].includes(s.id)?['owner','manager','delegate']:[])];
const target=new URL('../../services/runtime/src/core/notification_catalog.json',import.meta.url);const output=JSON.stringify({menus,sources,recipients:['pic','owner','manager','delegate','assigned_role'],roles:['portal.viewer','portal.requester','portal.decider'],priorities:['low','normal','high','urgent']},null,2)+'\n';
if(process.argv.includes('--write'))writeFileSync(target,output);else assert.equal(readFileSync(target,'utf8'),output);
console.log({modules:modules.length,groups:modules.flatMap(m=>m.areas).length,pages:modules.flatMap(m=>m.areas.flatMap(a=>a.pages)).length,catalog:menus.length,withAdapter:mappings.size,draftOnly:gaps.size});
