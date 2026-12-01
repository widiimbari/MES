const boxSize=20;
const boxesPerPallet=20;
export const palletSize=boxSize*boxesPerPallet;
export const jimatekModel="HXM-DEMO-1P";
export const finishedLocations=["FG-A-01","FG-A-02","FG-B-01","FG-B-02"] as const;
const holdLocation="FG-HOLD-01";
const stagingLocation="FG-STAGING-01";
export const stagedPallet="PAL-JIM-027";

type Pick={pallet:number;location:string;boxes:number[]};
export type PackingPlan={qty:number;picks:Pick[]};
export type PackingDocument=PackingPlan & {code:string;createdAt:string};
type Placement={count:number;location:string;hold:boolean};
export type FinishedGoodsDemo={documents:PackingDocument[];placement?:Placement};
const empty:FinishedGoodsDemo={documents:[]};
const storageKey="mes.finished-goods-demo.v1";
let memory:FinishedGoodsDemo|undefined;

export function readFinishedGoodsDemo():FinishedGoodsDemo {
  if(memory)return memory;
  try {
    const saved=JSON.parse(sessionStorage.getItem(storageKey)??"null");
    memory=saved && Array.isArray(saved.documents)?saved:empty;
  } catch {
    memory=empty;
  }
  return memory??empty;
}
export function saveFinishedGoodsDemo(data:FinishedGoodsDemo) {
  sessionStorage.setItem(storageKey,JSON.stringify(data));
  memory=data;
}

function padded(value:number,size=3) { return String(value).padStart(size,"0"); }
export function palletCode(pallet:number) { return "PAL-JIM-"+padded(pallet); }
export function boxCode(pallet:number,box:number) { return "BOX-"+padded(pallet)+"-"+padded(box,2); }
export function workOrder(pallet:number) { return "WO-JIM-DEMO-"+padded(Math.ceil(pallet/10),2); }
function meterNumber(pallet:number,box:number,position:number) {
  return padded((pallet-1)*palletSize+(box-1)*boxSize+position,6);
}
export function packedMeters(pallet:number,box:number) {
  return Array.from({length:boxSize},(_,index)=>{
    const number=meterNumber(pallet,box,index+1);
    return {serial:"JIM-DEMO-"+number,barcode:"FGBC-DEMO-"+number};
  });
}
export function pickQuantity({boxes}:{boxes:number[]}) { return boxes.length*boxSize; }

export function finishedPallets(data:FinishedGoodsDemo) {
  const reserved=new Map<number,Set<number>>();
  for(const doc of data.documents){
    for(const pick of doc.picks){
      const boxes=reserved.get(pick.pallet)??new Set<number>();
      pick.boxes.forEach(box=>boxes.add(box));
      reserved.set(pick.pallet,boxes);
    }
  }
  return Array.from({length:28},(_,index)=>{
    const id=index+1;
    const placement=id===27?data.placement:undefined;
    const hold=id===28 || !!placement?.hold;
    const location=hold?holdLocation:id===27?placement?.location??stagingLocation:finishedLocations[index%finishedLocations.length];
    const placed=id!==27 || !!placement;
    const received=id===27?placement?.count??0:palletSize;
    const allocated=(reserved.get(id)?.size??0)*boxSize;
    const boxes=hold || !placed?[]:Array.from({length:boxesPerPallet},(_,i)=>i+1).filter(box=>!reserved.get(id)?.has(box));
    return {id,pallet:palletCode(id),wo:workOrder(id),location,received,allocated,boxes,hold,placed};
  });
}

export function placeDemoPallet(data:FinishedGoodsDemo,pallet:string,quantity:number,location:string):FinishedGoodsDemo {
  if(pallet.trim().toUpperCase()!==stagedPallet || data.placement)throw Error("Pallet ini tidak ada di antrean penempatan contoh.");
  if(!finishedLocations.some(bin=>bin===location))throw Error("Pilih lokasi simpan Finished Goods.");
  if(!Number.isSafeInteger(quantity) || quantity<0 || quantity>10_000)throw Error("Masukkan jumlah fisik yang valid.");
  const hold=quantity!==palletSize;
  return {...data,placement:{count:quantity,location:hold?holdLocation:location,hold}};
}

export function planJimatek(data:FinishedGoodsDemo,quantity:number):PackingPlan {
  if(!Number.isSafeInteger(quantity) || quantity<1)throw Error("Masukkan jumlah meter yang lebih besar dari nol.");
  if(quantity%boxSize!==0)throw Error("Gunakan kelipatan 20 unit. Stok contoh hanya dapat diambil per box utuh.");
  const pallets=finishedPallets(data);
  const available=pallets.reduce((sum,pallet)=>sum+pallet.boxes.length*boxSize,0);
  if(quantity>available){
    const format=(n:number)=>n.toLocaleString("id-ID");
    throw Error("Stok siap alokasi "+format(available)+" unit. Kurang "+format(quantity-available)+" unit.");
  }
  let boxesLeft=quantity/boxSize;
  const picks:Pick[]=[];
  for(const pallet of pallets) {
    if(!boxesLeft)break;
    const boxes=pallet.boxes.slice(0,boxesLeft);
    if(!boxes.length)continue;
    picks.push({pallet:pallet.id,location:pallet.location,boxes});
    boxesLeft-=boxes.length;
  }
  return {qty:quantity,picks};
}

export function confirmJimatek(data:FinishedGoodsDemo,preview:PackingPlan) {
  const plan=planJimatek(data,preview.qty);
  if(JSON.stringify(plan.picks)!==JSON.stringify(preview.picks))throw Error("Alokasi stok berubah. Susun ulang packing list.");
  const doc={...plan,code:"PL-JIM-DEMO-"+padded(data.documents.length+1,4),createdAt:new Date().toISOString()};
  return {data:{...data,documents:[...data.documents,doc]},doc};
}

export function packingCsv(doc:PackingDocument) {
  const lines=[["Packing list","Tujuan","Model","Work order","Lokasi","Pallet","Box","Serial","Barcode"]];
  for(const pick of doc.picks) {
    for(const box of pick.boxes) {
      for(const meter of packedMeters(pick.pallet,box)) {
        lines.push([doc.code,"Jimatek",jimatekModel,workOrder(pick.pallet),pick.location,palletCode(pick.pallet),boxCode(pick.pallet,box),meter.serial,meter.barcode]);
      }
    }
  }
  return lines.map(line=>line.join(",")).join("\r\n")+"\r\n";
}
