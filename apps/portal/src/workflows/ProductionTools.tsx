import {OrderUnitsTable} from "../orders/OrderUnitsTable";
import {useState,type FormEvent} from "react";
import {materialReleasePath,rawMaterialPath} from "../factoryModules";
import {useI18n} from "../i18n/Language";
import {materialReleasesPath,readSchedule,usePlanningData,type MaterialRelease,type PlannedOrder} from "../orders/planning";
import {OperationsRegister,RegisterTabs,useTabRecords,type RegisterRow} from "./OperationsRegister";
import {WorkspaceMetrics,WorkspacePanel} from "./WorkspacePanel";

export function LineInventory(){
  const {t}=useI18n();
  const {data}=usePlanningData<MaterialRelease[]>(materialReleasesPath(""));
  const active=(data??[]).filter(row=>row.status==="RECEIVED"||row.status==="VARIANCE");
  const rows:RegisterRow[]=active.length?active.flatMap(mr=>mr.lines.map(line=>({
    id:`${mr.code} · ${line.code}`,cells:[mr.wo,readSchedule(mr.wo,mr.code)?.line||"Belum ditetapkan",line.uom,mr.received[line.code]??0,"—","—"],
    detail:[["Nomor MR",mr.code],["Material",line.code],["Dikeluarkan",mr.issued[line.code]??0],["Diterima produksi",mr.received[line.code]??0]],
    href:"#"+materialReleasePath+"?"+new URLSearchParams({wo:mr.wo,mr:mr.code}),
  }))):[
    {id:"PCB-METER-01",cells:["WO-DEMO-LINI-01","LINE-01","pcs",100,78,22],detail:[["Lot","PCB-DEMO-2401"],["Nomor MR","MR-DEMO-010"],["Lokasi gudang","LINE-01-RACK-A"]]},
    {id:"CASE-METER-01",cells:["WO-DEMO-LINI-01","LINE-01","pcs",100,82,18],detail:[["Lot","CASE-DEMO-2401"],["Nomor MR","MR-DEMO-010"],["Lokasi gudang","LINE-01-RACK-B"]]},
    {id:"LCD-METER-02",cells:["WO-DEMO-LINI-02","LINE-02","pcs",60,55,5],detail:[["Lot","LCD-DEMO-2402"],["Nomor MR","MR-DEMO-011"],["Lokasi gudang","LINE-02-RACK-A"]]},
  ];
  return <OperationsRegister title="Stok lini produksi" source={active.length?"Simulator lokal":"Data contoh"} identity="Material"
    columns={["Work order","Lini","Satuan","Diterima produksi","Terpakai","Sisa"]} rows={rows}
    actions={<a className="text-action" href={"#"+rawMaterialPath+"/replacements"}>{t("Retur & Penggantian")}</a>}/>;
}

const demoMapping="WO-E2E-001";
export function BarcodeMapping({initialWo,initialMr}:{initialWo:string;initialMr:string}){
  const {t}=useI18n();
  const orders=usePlanningData<PlannedOrder[]>("work-orders");
  const [wo,setWo]=useState(initialWo||demoMapping);
  const units=[{barcode:"BC-E2E-001",serial:"SN-E2E-001"},{barcode:"BC-E2E-002",serial:"SN-E2E-002"}];
  return <div className="operations-page">
    <WorkspacePanel title="Pemetaan barcode ke MR" source={wo===demoMapping?"Data contoh":"Simulator lokal"}>
      <div className="register-toolbar">
        <label>{t("Work order")}<select value={wo} onChange={event=>setWo(event.target.value)}>
          <option value={demoMapping}>{demoMapping}</option>
          {initialWo && initialWo!==demoMapping && !orders.data?.some(order=>order.wo===initialWo) && <option>{initialWo}</option>}
          {orders.data?.map(order=><option key={order.wo}>{order.wo}</option>)}
        </select></label>

      </div>
      {initialMr && wo===initialWo && <p className="workspace-feedback meta">{t("MR asal {code}",{code:initialMr})} · {t("Daftar barcode mencakup seluruh WO.")}</p>}
    </WorkspacePanel>
    {wo!==demoMapping?<WorkspacePanel title="Barcode dan serial teralokasi" source="Simulator lokal"><OrderUnitsTable key={wo} wo={wo}/></WorkspacePanel>:<OperationsRegister key={wo} title="Barcode dan serial teralokasi" identity="Barcode" columns={["Serial","Work order"]}
      source="Data contoh" rows={units.map(unit=>({id:unit.barcode,cells:[unit.serial,wo],
        detail:[["Serial",unit.serial],["Work order",wo]]}))}/>}
  </div>;
}

const laserJobs=[
  {id:"LSR-JOB-001",wo:"WO-E2E-001",model:"HXE12CP",machine:"LASER-01",status:"Siap dijalankan",serials:["SN-E2E-001","SN-E2E-002"]},
  {id:"LSR-JOB-002",wo:"WO-EV-DEMO-01",model:"HX-EV-AC7",machine:"LASER-02",status:"Menunggu",serials:["EV-DEMO-1001","EV-DEMO-1002"]},
];
type ImportBatch={id:string;job:string;serials:string[]};

export function LaserWorkspace(){
  const {t,number}=useI18n();
  const tabs=["Job laser","Impor nomor seri","Mesin laser"] as const;
  const [tab,setTab]=useState<string>(tabs[0]);
  const [job,setJob]=useState(laserJobs[0].id),[query,setQuery]=useState("");
  const [result,setResult]=useState<{ok:boolean;text:string}>();
  const [imports,setImports]=useTabRecords<ImportBatch>("laser-imports",[
    {id:"IMP-LSR-001",job:laserJobs[0].id,serials:laserJobs[0].serials},
  ]);
  const selected=laserJobs.find(row=>row.id===job)??laserJobs[0];
  function validate(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const serial=query.trim().toUpperCase();
    const matches=imports.some(batch=>batch.job===job && batch.serials.includes(serial));
    setResult({ok:matches && selected.status==="Siap dijalankan",text:matches?
      (selected.status==="Siap dijalankan"?t("Serial {code} cocok dengan job laser.",{code:serial}):t("Serial cocok. Job laser masih menunggu.")):
      t("Serial {code} belum terdaftar pada job ini.",{code:serial})});
  }
  function add(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const f=new FormData(event.currentTarget);
    const code=String(f.get("job"));
    const serials=String(f.get("serials")).trim().toUpperCase().split(/[\s,;]+/).filter(Boolean);
    const job=laserJobs.find(row=>row.id===code);
    if(!serials.length||!job || new Set(serials).size!==serials.length || serials.some(serial=>
      !job.serials.includes(serial) || imports.some(batch=>batch.serials.includes(serial)))){
      setResult({ok:false,text:t("Periksa serial ganda dan kecocokan serial dengan WO.")});return;
    }
    const id="IMP-LSR-"+String(imports.length+1).padStart(3,"0");
    setImports([{id,job:job.id,serials},...imports]);event.currentTarget.reset();
    setResult({ok:true,text:t("Data contoh {code} tersimpan.",{code:id})});
  }
  const jobOption=laserJobs.map(row=><option key={row.id} value={row.id}>{row.id} · {row.wo}</option>);
  return <div className="operations-page">
    <RegisterTabs items={tabs} active={tab} onSelect={next=>{setTab(next);setResult(undefined);}}/>
    {tab===tabs[0] && <>
      <WorkspaceMetrics items={[{label:"Job laser",value:laserJobs.length},{label:"Siap dijalankan",value:1},
        {label:"Serial",value:imports.reduce((n,b)=>n+b.serials.length,0)},{label:"Mesin laser",value:2}]}/>
      <WorkspacePanel title="Validasi serial laser" source="Data contoh">
        <form className="operations-form" onSubmit={validate}>
          <div className="fields">
            <label>{t("Job laser")}<select value={job} onChange={event=>{setJob(event.target.value);setResult(undefined);}}>{jobOption}</select></label>
            <label>{t("Serial")}<input value={query} onChange={event=>{setQuery(event.target.value);setResult(undefined);}} required maxLength={64}/></label>
          </div>
          <div className="form-actions"><button className="primary">{t("Validasi serial")}</button></div>
        </form>
      </WorkspacePanel>
      <OperationsRegister title="Job laser" identity="Job laser" columns={["Work order","Model","Mesin laser","Serial"]}
        rows={laserJobs.map(row=>({id:row.id,cells:[row.wo,row.model,row.machine,imports.filter(b=>b.job===row.id).reduce((n,b)=>n+b.serials.length,0)],status:row.status,
          detail:[["Work order",row.wo],["Model",row.model],["Mesin laser",row.machine],["Serial teralokasi",row.serials.join(", ")]]}))}/>
    </>}
    {tab===tabs[1] && <>
      <WorkspacePanel title="Impor nomor seri" source="Data contoh">
        <form className="operations-form" onSubmit={add}>
          <div className="fields">
            <label>{t("Job laser")}<select name="job" defaultValue={laserJobs[1].id}>{jobOption}</select></label>
            <label>{t("Daftar serial per baris")}<textarea name="serials" required rows={2} maxLength={4000} placeholder="EV-DEMO-1001"/></label>
          </div>
          <div className="form-actions"><button className="primary">{t("Simpan impor contoh")}</button></div>
        </form>
      </WorkspacePanel>
      <OperationsRegister title="Riwayat impor serial" identity="Batch" columns={["Job laser","Serial"]} rows={imports.map(row=>({
        id:row.id,cells:[row.job,row.serials.length],detail:[["Job laser",row.job],["Serial",row.serials.join(", ")],["Jumlah",number(row.serials.length)]],
      }))}/>
    </>}
    {tab===tabs[2] && <OperationsRegister title="Mesin laser" identity="Mesin laser" columns={["Lini","Station","Konfigurasi Uji"]}
      rows={[
        {id:"LASER-01",cells:["LINE-01","PRC-19","ENGRAVE-R03"],status:"Aktif",tone:"PASS",detail:[["Station","PRC-19"],["Mode","Manual"],["Revisi","R03"]]},
        {id:"LASER-02",cells:["LINE-02","PRC-19","ENGRAVE-R02"],status:"Dalam persiapan",tone:"status-warning",detail:[["Station","PRC-19"],["Mode","Manual"],["Revisi","R02"]]},
      ]}/>}
    {result && <p className={result.ok?"notice":"alert"} role={result.ok?"status":"alert"}>{result.text}</p>}
  </div>;
}
