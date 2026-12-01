import {useState,type FormEvent} from "react";
import {orderUrl,rawExampleUrl} from "../data";
import {finishedProductsPath,materialReleasePath,packingListCreatePath,packingListPath,receiptsPath,ustQualityPath} from "../factoryModules";
import {useI18n} from "../i18n/Language";
import {initialPlanningExample} from "../orders/PlanningExample";
import {readOrderPlan,usePlanningData,type PlannedOrder} from "../orders/planning";
import {balance,lots,receiptCode,stockBin} from "../orders/rawExample";
import {readRawExample} from "../orders/WarehouseExample";
import {readPackingLists} from "./FinishedGoods";
import {finishedLocations,finishedPallets,jimatekModel,readFinishedGoodsDemo} from "./finishedGoodsDemo";
import {OperationsRegister,RegisterTabs,useTabRecords,type RegisterRow} from "./OperationsRegister";
import {WorkspaceMetrics,WorkspacePanel} from "./WorkspacePanel";

type Job={id:string;wo:string;model:string;line:string;shift:string;date:string;qty:number;status:string};
const firstJob:Job={id:"JOB-DEMO-01",wo:initialPlanningExample.wo,model:initialPlanningExample.meter_type,
  line:"LINE-01",shift:"1",date:"2026-11-24",qty:5000,status:"Direncanakan"};

export function ProductionSchedule(){
  const {t,number}=useI18n();
  const {data}=usePlanningData<PlannedOrder[]>("work-orders");
  const [jobs,setJobs]=useTabRecords("production-jobs",[firstJob]);
  const [open,setOpen]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
  const sampleOrder={wo:initialPlanningExample.wo,model:initialPlanningExample.meter_type,quantity:initialPlanningExample.quantity};
  const orders=[sampleOrder,...(data??[]).map(order=>({wo:order.wo,model:order.meter.model,quantity:order.quantity}))];
  const activeJobs=jobs.map(job=>({
    id:job.id,cells:[job.wo,job.date,job.line,t("Shift {value}",{value:job.shift}),job.qty],status:job.status,
    detail:[["Work order",job.wo],["Model meter",job.model],["Tanggal produksi",job.date],["Lini",job.line],
      ["Shift",job.shift],["Target",job.qty]] as RegisterRow["detail"],
    href:job.wo===sampleOrder.wo?"#planning/work-orders/contoh":orderUrl(job.wo),
  }));
  function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();setError("");setNotice("");
    const f=new FormData(event.currentTarget);
    const order=orders.find(row=>row.wo===f.get("wo"));
    const date=String(f.get("date")),line=String(f.get("line")),shift=String(f.get("shift")),qty=Number(f.get("qty"));
    if(!order || !Number.isSafeInteger(qty) || qty<1)return;
    if(jobs.filter(job=>job.wo===order.wo).reduce((sum,job)=>sum+job.qty,0)+qty>order.quantity){
      setError(t("Jumlah job melebihi target WO."));return;
    }
    if(jobs.some(job=>job.wo===order.wo&&job.date===date&&job.line===line&&job.shift===shift)){
      setError(t("Job untuk WO, tanggal, lini, dan shift ini sudah ada."));return;
    }
    const id="JOB-DEMO-"+String(jobs.length+1).padStart(2,"0");
    setJobs([{id,wo:order.wo,model:order.model,date,line,shift,qty,status:"Direncanakan"},...jobs]);
    setNotice(id);setOpen(false);
  }
  return <div className="operations-page">
    <WorkspaceMetrics items={[{label:"Job produksi",value:jobs.length},{label:"Work order",value:new Set(jobs.map(j=>j.wo)).size},
      {label:"Target terencana (meter)",value:jobs.reduce((n,j)=>n+j.qty,0)},{label:"Lini",value:new Set(jobs.map(j=>j.line)).size}]} />
    {open && <WorkspacePanel title="Tambah job produksi" source="Data contoh">
      <form className="operations-form" onSubmit={submit}>
        <div className="fields">
          <label>{t("Work order")}<select name="wo" required>{orders.map(order=><option key={order.wo} value={order.wo}>{order.wo} · {number(order.quantity)}</option>)}</select></label>
          <label>{t("Tanggal produksi")}<input type="date" name="date" required/></label>
          <label>{t("Lini")}<select name="line"><option>LINE-01</option><option>LINE-02</option></select></label>
          <label>{t("Shift")}<select name="shift"><option value="1">{t("Shift {value}",{value:1})}</option><option value="2">{t("Shift {value}",{value:2})}</option></select></label>
          <label>{t("Target")}<input name="qty" type="number" required min="1" step="1"/></label>
        </div>
        {error && <p className="alert" role="alert">{error}</p>}
        <div className="form-actions"><button className="primary">{t("Simpan job contoh")}</button></div>
      </form>
    </WorkspacePanel>}
    {notice && <p className="notice" role="status">{t("Data contoh {code} tersimpan.",{code:notice})}</p>}
    <OperationsRegister title="Jadwal & job produksi" identity="Job produksi" columns={["Work order","Tanggal produksi","Lini","Shift","Target"]}
      rows={activeJobs} selectedId={notice} actions={<button type="button" className="text-action" aria-expanded={open} onClick={()=>{setOpen(!open);setError("");}}>{t(open?"Tutup form":"Tambah job produksi")}</button>}/>
  </div>;
}

export function FinishedGoodsRegister(){
  const {t}=useI18n();
  const rows=readPackingLists().flatMap(list=>list.units.map(unit=>({
    id:unit.serial,cells:[unit.barcode,list.wo,list.code,list.pallet,list.location],
    status:list.oqc,tone:list.oqc==="Lulus"?"PASS":list.oqc==="Tidak lulus"?"TEST_NG":"status-warning",
    href:"#"+packingListPath+"?"+new URLSearchParams({pl:list.code}),
  } satisfies RegisterRow)));
  return <OperationsRegister title="Produk dan serial" identity="Serial meter" columns={["Barcode meter","Work order","Packing list","Pallet","Lokasi gudang"]}
    rows={rows} actions={<a className="text-action" href={"#"+finishedProductsPath+"?penempatan=1"}>{t("Penempatan barang jadi")}</a>}/>;
}

const spklu=[
  {serial:"EV-DEMO-1001",model:"HX-EV-AC7",wo:"WO-EV-DEMO-01",packing:"PL-EV-DEMO-01",connector:"Type 2",power:"7 kW",location:"EV-A01",status:"Siap kirim"},
  {serial:"EV-DEMO-1002",model:"HX-EV-AC7",wo:"WO-EV-DEMO-01",packing:"PL-EV-DEMO-01",connector:"Type 2",power:"7 kW",location:"EV-A01",status:"Siap kirim"},
  {serial:"EV-DEMO-2201",model:"HX-EV-AC22",wo:"WO-EV-DEMO-02",packing:"PL-EV-DEMO-02",connector:"Type 2",power:"22 kW",location:"EV-HOLD",status:"Tertahan"},
];

export function SpkluRegister(){
  const tabs=["Produk SPKLU","Work order","Packing list"] as const;
  const [tab,setTab]=useState<string>(tabs[0]);
  const rows:RegisterRow[]=tab===tabs[0]?spklu.map(unit=>({
    id:unit.serial,cells:[unit.model,unit.wo,unit.packing,unit.location],status:unit.status,
    tone:unit.status==="Siap kirim"?"PASS":"status-warning",
    detail:[["Model",unit.model],["Daya nominal",unit.power],["Konektor",unit.connector],["Work order",unit.wo],["Packing list",unit.packing],["Lokasi gudang",unit.location]],
  })):[...new Set(spklu.map(unit=>tab===tabs[1]?unit.wo:unit.packing))].map(id=>{
    const group=spklu.filter(unit=>(tab===tabs[1]?unit.wo:unit.packing)===id);
    return {id,cells:[group[0].model,group.length,group[0].location],status:group[0].status,
      tone:group[0].status==="Siap kirim"?"PASS":"status-warning",
      detail:[["Work order",group[0].wo],["Packing list",group[0].packing],["Serial",group.map(unit=>unit.serial).join(", ")]],
    };
  });
  return <div className="operations-page">
    <WorkspaceMetrics items={[{label:"Produk SPKLU",value:spklu.length},{label:"Work order",value:2},
      {label:"Packing list",value:2},{label:"Tertahan",value:spklu.filter(unit=>unit.status==="Tertahan").length,tone:"warning"}]}/>
    <RegisterTabs items={tabs} active={tab} onSelect={setTab}/>
    <OperationsRegister key={tab} title={tab} identity={tab===tabs[0]?"Serial":tab}
      columns={tab===tabs[0]?["Model","Work order","Packing list","Lokasi gudang"]:["Model","Unit","Lokasi gudang"]} rows={rows}/>
  </div>;
}

export function JimatekRegister(){
  const {t}=useI18n();
  const rows:RegisterRow[]=[
    {id:"JIM-SPEC-R02",cells:[jimatekModel,"230 V","5(60) A","50 Hz"],status:"Aktif",tone:"PASS",
      detail:[["Model",jimatekModel],["Revisi","R02"],["Jumlah fase",1],["Tegangan nominal","230 V"],["Arus nominal","5(60) A"],["Frekuensi","50 Hz"],["Kelas akurasi","1.0"]]},
    {id:"JIM-SPEC-R01",cells:[jimatekModel,"230 V","5(60) A","50 Hz"],status:"Diarsipkan",detail:[["Revisi","R01"],["Model",jimatekModel]]}
  ];
  return <OperationsRegister title="Spesifikasi Jimatek" identity="Spesifikasi" columns={["Model","Tegangan nominal","Arus nominal","Frekuensi"]}
    rows={rows} selectedId="JIM-SPEC-R02" actions={<>
      <a href={"#"+packingListCreatePath} className="text-action">{t("Buat packing list Jimatek")}</a>
      <a href={"#"+ustQualityPath} className="text-action">{t("UST Jimatek")}</a>
    </>}/>;
}

export function WarehouseLayout({finished}:{finished:boolean}){
  const {t,number}=useI18n();
  const raw=readRawExample();
  const pallets=finishedPallets(readFinishedGoodsDemo());
  const zones=finished?[...finishedLocations,"FG-STAGING-01","FG-HOLD-01"]:
    ["RM-IN","RM-IQC","RM-A-01","RM-ISSUE"];
  const [zone,setZone]=useState(zones[0]);
  const rawZones:Record<string,string>={"RM-IN":"Barang masuk","RM-IQC":"Karantina IQC","RM-A-01":"Rak bahan baku","RM-ISSUE":"Serah terima material"};
  const label=(value:string)=>finished?(value==="FG-STAGING-01"?"Staging":value==="FG-HOLD-01"?"Hold":"Rak barang jadi"):rawZones[value];
  function rawRows(value:string):RegisterRow[]{
    if(value==="RM-IN")return raw.physical?[]:[{id:receiptCode,cells:["PCB-METER-01",lots.reduce((n,row)=>n+row.ordered,0)],href:rawExampleUrl(receiptsPath)}];
    return lots.flatMap(lot=>{
      const stock=balance(raw,lot.code);
      const count=value==="RM-IQC"?stock.held:value==="RM-ISSUE"?stock.reserved:stockBin(raw,lot.code)===value?stock.available:0;
      return count>0?[{id:lot.code,cells:["PCB-METER-01",count],href:rawExampleUrl(value==="RM-ISSUE"?materialReleasePath:"warehouse/raw-material/stock")}]:[];
    });
  }
  function zoneRows(value:string):RegisterRow[]{
    return finished?pallets.filter(pallet=>pallet.location===value).map(pallet=>({id:pallet.pallet,cells:[pallet.wo,pallet.received],
      status:pallet.hold?"Tertahan":pallet.placed?"Ditempatkan":"Menunggu",tone:pallet.hold?"status-warning":undefined,
      href:"#"+finishedProductsPath+"?penempatan=1"})):rawRows(value);
  }
  return <div className="operations-page">
    <WorkspacePanel title={finished?"Peta lokasi barang jadi":"Peta lokasi bahan baku"} source="Data contoh">
      <div className="warehouse-grid">
        {zones.map(location=><button type="button" key={location} aria-pressed={zone===location} onClick={()=>setZone(location)}>
          <strong>{location}</strong><span>{t(label(location))} · {number(zoneRows(location).length)} {t(finished?"Pallet":"Dokumen atau lot")}</span>
        </button>)}
      </div>
      <div className="workspace-actions">
        {finished?<><a className="text-action" href={"#"+finishedProductsPath+"?penempatan=1"}>{t("Penempatan barang jadi")}</a>
          <a className="text-action" href={"#"+packingListPath}>{t("Packing list")}</a></>:
          <><a className="text-action" href={rawExampleUrl("warehouse/raw-material/stock")}>{t("Stok & BOM")}</a>
            <a className="text-action" href={rawExampleUrl(materialReleasePath)}>{t("Material Release")}</a></>}
      </div>
    </WorkspacePanel>
    <OperationsRegister key={zone} title={label(zone)} identity={finished?"Pallet":"Dokumen atau lot"}
      columns={finished?["Work order","Unit"]:["Material","Jumlah"]} rows={zoneRows(zone)}/>
  </div>;
}
