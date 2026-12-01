export const rawMaterialCode="PCB-METER-01";
export const supplierName="PT Komponen Nusantara";
export const receiptCode="SJ-DEMO-001";
export const releaseCode="MR-DEMO-010";
export const orderCode="WO-DEMO-RAW";
export const mrTarget=10;
export const lots=[{code:"PCB-2401",ordered:100},{code:"PCB-2402",ordered:20}];

export type Disposition="accept"|"hold"|"reject";
export const dispositions={accept:"Stok tersedia",hold:"Hold",reject:"Reject"} as const;
type Balance={onHand:number;reserved:number;production:number;held:number;rejected:number};
export type SystemReason=
  | {key:"Disiapkan untuk {wo}"|"Diterima untuk {wo}";values:{wo:string}}
  | {key:"Sisa dari lini produksi";values?:Record<string,string|number>};
export type Movement={
  id:number; time:string; document:string; kind:string; lot:string; location:string; delta:Partial<Balance>; reason:string;
  /** Set ONLY when MES generates the movement reason; omitted for operator free text and legacy records. */
  systemReason?:SystemReason;
};
type Inspection={lot:string;qty:number;disposition:Disposition;location:string;reason:string};
export type Shipment={id:number;lot:string;issued:number;received:number;released:number};
export type ReturnRecord={
  code:string; lot:string; qty:number; condition:"Layak"|"Rusak"|"Perlu pemeriksaan"; reason:string;
  /** Set ONLY when MES seeds a demo return reason; omitted for operator free text and legacy records. */
  systemReason?:SystemReason;
  disposition?:Disposition;
};
export type RawExampleData={
  physical?:Record<string,number>;
  inspections?:Inspection[];
  holdDecisions:Record<string,Disposition>;
  supplierReturns:string[];
  approved:boolean;
  shipments:Shipment[];
  returns:ReturnRecord[];
  movements:Movement[];
};

export const initialRawExample:RawExampleData={holdDecisions:{},supplierReturns:[],approved:false,shipments:[],returns:[],movements:[]};

export function balance(data:RawExampleData,lot:string) {
  const total:Balance={onHand:0,reserved:0,production:0,held:0,rejected:0};
  for(const move of data.movements) {
    if(move.lot!==lot)continue;
    for(const key of Object.keys(total) as (keyof Balance)[]) total[key]+=move.delta[key]??0;
  }
  return {...total,available:total.onHand-total.reserved};
}
export function stockBin(data:RawExampleData,lot:string) {
  return [...data.movements].reverse().find(m=>m.lot===lot && (m.delta.onHand??0)>0)?.location??"RM-A-01";
}
export function reservedShipment(s:Shipment) {
  return s.issued-s.received-s.released;
}
export function releaseSummary(data:RawExampleData) {
  const issued=data.shipments.reduce((n,s)=>n+s.issued,0);
  const received=data.shipments.reduce((n,s)=>n+s.received,0);
  const reserved=data.shipments.reduce((n,s)=>n+reservedShipment(s),0);
  const returned=data.returns.filter(r=>r.disposition).reduce((n,r)=>n+r.qty,0);
  const netReceived=received-returned;
  const outstanding=Math.max(0,mrTarget-netReceived);
  return {issued,received,reserved,returned,netReceived,outstanding,toIssue:Math.max(0,outstanding-reserved)};
}

function requireQty(qty:number,maximum:number,minimum=1) {
  if(!Number.isSafeInteger(qty) || qty<minimum || qty>maximum)throw Error("Masukkan jumlah "+minimum+"–"+maximum+" pcs.");
}
function movement(data:RawExampleData,entry:Omit<Movement,"id"|"time">):RawExampleData {
  const next={...data,movements:[...data.movements,{...entry,id:data.movements.length+1,time:new Date().toISOString()}]};
  const check=balance(next,entry.lot);
  if(Object.values(check).some(v=>v<0))throw Error("Saldo lot tidak mencukupi.");
  return next;
}
export function countReceipt(data:RawExampleData,physical:Record<string,number>) {
  if(data.physical)throw Error("Cek fisik sudah tercatat.");
  for(const lot of lots)requireQty(physical[lot.code],100_000,0);
  return {...data,physical};
}
export function inspectReceipt(data:RawExampleData,entries:Omit<Inspection,"qty">[]) {
  const physical=data.physical;
  if(!physical || data.inspections)throw Error("IQC memerlukan hasil cek fisik yang belum diposting.");
  if(entries.length!==lots.length || !lots.every(lot=>entries.filter(e=>e.lot===lot.code).length===1))throw Error("Periksa seluruh lot satu kali.");
  const checked=entries.map(entry=>{
    if(!Object.hasOwn(dispositions,entry.disposition) || !entry.location.trim())throw Error("Pilih hasil dan lokasi untuk "+entry.lot+".");
    if(physical[entry.lot]>0 && entry.disposition!=="accept" && !entry.reason.trim())throw Error("Isi alasan IQC untuk "+entry.lot+".");
    return {...entry,qty:physical[entry.lot]};
  });
  let next=data;
  for(const entry of checked) {
    if(!entry.qty)continue;
    const delta=entry.disposition==="accept"?{onHand:entry.qty}:entry.disposition==="hold"?{held:entry.qty}:{rejected:entry.qty};
    next=movement(next,{document:receiptCode,kind:"Hasil IQC · "+dispositions[entry.disposition],
      lot:entry.lot,location:entry.location,delta,reason:entry.reason});
  }
  return {...next,inspections:checked};
}
export function resolveHold(data:RawExampleData,lot:string,decision:"accept"|"reject",reason:string) {
  const item=data.inspections?.find(i=>i.lot===lot && i.disposition==="hold");
  if(!item || !item.qty || data.holdDecisions[lot] || !reason.trim())throw Error("Periksa lot dan isi alasan keputusan Hold.");
  const delta=decision==="accept"?{held:-item.qty,onHand:item.qty}:{held:-item.qty,rejected:item.qty};
  const next=movement(data,{document:receiptCode,kind:decision==="accept"?"Lepas Hold":"Hold menjadi Reject",
    lot,location:decision==="accept"?"RM-A-02":"QC-REJECT",delta,reason});
  return {...next,holdDecisions:{...data.holdDecisions,[lot]:decision}};
}
export function returnRejectedLot(data:RawExampleData,lot:string,reason:string) {
  const item=data.inspections?.find(i=>i.lot===lot);
  if(!item?.qty || (data.holdDecisions[lot]??item.disposition)!=="reject" ||
      data.supplierReturns.includes(lot) || !reason.trim())throw Error("Pilih lot Reject dan isi alasan retur pemasok.");
  const next=movement(data,{document:receiptCode,kind:"Retur ke pemasok",lot,location:"QC-REJECT",
    delta:{rejected:-item.qty},reason});
  return {...next,supplierReturns:[...data.supplierReturns,lot]};
}
export function approveRelease(data:RawExampleData) {
  if(data.approved)throw Error("MR sudah disetujui.");
  return {...data,approved:true};
}
export function issueLot(data:RawExampleData,lot:string,qty:number) {
  if(!data.approved || !lots.some(item=>item.code===lot))throw Error("Setujui MR dan pilih lot yang tersedia.");
  const max=Math.min(balance(data,lot).available,releaseSummary(data).toIssue);
  if(!max)throw Error("Lot ini tidak tersedia atau MR sudah dicadangkan penuh.");
  requireQty(qty,max);
  const next=movement(data,{document:releaseCode,kind:"Pengeluaran MR",lot,location:stockBin(data,lot),
    delta:{reserved:qty},reason:"Disiapkan untuk "+orderCode,
    systemReason:{key:"Disiapkan untuk {wo}",values:{wo:orderCode}}});
  return {...next,shipments:[...data.shipments,{id:data.shipments.length+1,lot,issued:qty,received:0,released:0}]};
}
export function receiveLot(data:RawExampleData,id:number,qty:number) {
  const shipment=data.shipments.find(s=>s.id===id);
  if(!shipment || !reservedShipment(shipment))throw Error("Tidak ada sisa kiriman yang perlu diterima.");
  const max=reservedShipment(shipment);
  if(qty>max)throw Error("Jumlah terima melebihi sisa pengeluaran. Periksa ulang; saldo belum berubah.");
  requireQty(qty,max);
  const next=movement(data,{document:releaseCode,kind:"Terima produksi",lot:shipment.lot,location:"Lini 01",
    delta:{onHand:-qty,reserved:-qty,production:qty},reason:"Diterima untuk "+orderCode,
    systemReason:{key:"Diterima untuk {wo}",values:{wo:orderCode}}});
  return {...next,shipments:data.shipments.map(s=>s.id===id?{...s,received:s.received+qty}:s)};
}
export function releaseRemainder(data:RawExampleData,id:number,reason:string) {
  const shipment=data.shipments.find(s=>s.id===id);
  if(!shipment || !reservedShipment(shipment) || !reason.trim())throw Error("Isi alasan pengembalian sisa ke gudang.");
  const qty=reservedShipment(shipment);
  const next=movement(data,{document:releaseCode,kind:"Sisa kembali ke gudang",lot:shipment.lot,location:stockBin(data,shipment.lot),
    delta:{reserved:-qty},reason});
  return {...next,shipments:data.shipments.map(s=>s.id===id?{...s,released:s.released+qty}:s)};
}
export function submitReturn(data:RawExampleData,entry:Omit<ReturnRecord,"code"|"disposition">) {
  if(!lots.some(l=>l.code===entry.lot) || !entry.reason.trim())throw Error("Pilih lot dan isi alasan retur.");
  const pending=data.returns.filter(r=>r.lot===entry.lot && !r.disposition).reduce((n,r)=>n+r.qty,0);
  requireQty(entry.qty,balance(data,entry.lot).production-pending);
  return {...data,returns:[...data.returns,{...entry,code:"RT-DEMO-"+String(data.returns.length+1).padStart(3,"0")}]};
}
export function finishReturn(data:RawExampleData,code:string,disposition:Disposition) {
  const item=data.returns.find(r=>r.code===code && !r.disposition);
  if(!item || !Object.hasOwn(dispositions,disposition))throw Error("Retur ini sudah diperiksa atau tidak tersedia.");
  if(item.condition!=="Layak" && disposition==="accept")throw Error("Barang yang rusak atau belum diperiksa harus masuk Hold atau Reject.");
  const {qty,lot}=item;
  const delta=disposition==="accept"?{onHand:qty}:disposition==="hold"?{held:qty}:{rejected:qty};
  const location=disposition==="accept"?stockBin(data,lot):disposition==="hold"?"QC-HOLD":"QC-REJECT";
  const next=movement(data,{document:code,kind:"Retur · "+dispositions[disposition],lot,location,
    delta:{...delta,production:-qty},reason:item.reason,...(item.systemReason?{systemReason:item.systemReason}:{})});
  return {...next,returns:data.returns.map(r=>r.code===code?{...r,disposition}:r)};
}
