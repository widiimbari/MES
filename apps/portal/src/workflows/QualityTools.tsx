import {useState,type FormEvent} from "react";
import {ngExampleUrl} from "../data";
import {packingListPath,repairReviewPath} from "../factoryModules";
import {useI18n} from "../i18n/Language";
import {PackingReferenceForUst,packingLists,readPackingLists} from "./FinishedGoods";
import {packedMeters,readFinishedGoodsDemo} from "./finishedGoodsDemo";
import {addPqcCase,readNgExamples} from "./NgExample";
import {ngCaseDefectText,statusLabels} from "./ngCaseFlow";
import {OperationsRegister,RegisterTabs,useTabRecords,type RegisterRow} from "./OperationsRegister";
import {initialOqc,initialUst,type OqcRecord} from "./qualitySample";
import {WorkspaceMetrics,WorkspacePanel} from "./WorkspacePanel";

function packingHref(code:string){return "#"+packingListPath+"?"+new URLSearchParams({pl:code});}

export function ProcessInspection(){
  const {t}=useI18n();
  const [cases,setCases]=useState(readNgExamples);
  const [open,setOpen]=useState(false),[notice,setNotice]=useState(""),[failure,setFailure]=useState("");
  function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();setFailure("");
    const f=new FormData(event.currentTarget);
    const barcode=String(f.get("barcode")).trim().toUpperCase(),wo=String(f.get("wo")).trim();
    const defect=String(f.get("defect")).trim();
    if(!barcode||!wo||!defect){setFailure(t("Lengkapi identitas dan temuan."));return;}
    try {
      if(!addPqcCase(barcode,wo,String(f.get("station")),defect)){
        setFailure(t("Kasus untuk barcode ini sudah tercatat."));return;
      }
      setCases(readNgExamples());setNotice(barcode);setOpen(false);
    } catch {setFailure(t("Penyimpanan sesi browser belum tersedia."));}
  }
  return <div className="operations-page">
    {open && <WorkspacePanel title="Catat temuan PQC" source="Data contoh">
      <form className="operations-form" onSubmit={submit}>
        <div className="fields">
          <label>{t("Barcode")}<input name="barcode" required maxLength={64}/></label>
          <label>{t("Work order")}<input name="wo" required maxLength={64}/></label>
          <label>{t("Station")}<select name="station"><option>Functional Unit</option><option>Final Visual Inspection</option><option>Laser Validation</option></select></label>
          <label>{t("Temuan")}<textarea name="defect" required rows={2} maxLength={300}/></label>
        </div>
        {failure && <p className="alert" role="alert">{failure}</p>}
        <div className="form-actions"><button className="primary">{t("Simpan temuan contoh")}</button></div>
      </form>
    </WorkspacePanel>}
    {notice && <p className="notice" role="status">{t("Data contoh {code} tersimpan.",{code:notice})}</p>}
    <OperationsRegister title="Daftar temuan PQC" identity="Barcode" columns={["Work order","Station","Temuan"]} selectedId={notice}
      actions={<button className="text-action" type="button" aria-expanded={open} onClick={()=>{setOpen(!open);setFailure("");}}>{t(open?"Tutup form":"Catat temuan PQC")}</button>}
      rows={cases.map(row=>({id:row.barcode,cells:[row.wo,row.station,{raw:ngCaseDefectText(row,t)}],status:statusLabels[row.status],
        tone:row.status==="released"?"PASS":row.status==="rejected"?"TEST_NG":"status-warning",
        href:ngExampleUrl(repairReviewPath,row.barcode)}))}/>
  </div>;
}

export function OutgoingInspection({packing}:{packing:string}){
  const {t}=useI18n();
  const [records,setRecords]=useTabRecords("oqc",initialOqc);
  const [id,setId]=useState(packingLists.some(row=>row.code===packing)?packing:"PL-DEMO-02");
  const [message,setMessage]=useState<{id?:string;error?:string}>();
  const selected=packingLists.find(row=>row.code===id)??packingLists[0];
  function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const f=new FormData(event.currentTarget);
    const size=Number(f.get("size")),failed=Number(f.get("failed"));
    if(!Number.isSafeInteger(size)||size<1||size>selected.units.length||!Number.isSafeInteger(failed)||failed<0||failed>size){
      setMessage({error:"Jumlah gagal tidak boleh melebihi sampel atau isi packing list."});return;
    }
    const next:OqcRecord={id:"OQC-DEMO-"+String(records.length+1).padStart(2,"0"),packing:selected.code,size,failed,note:String(f.get("note")).trim()};
    setRecords([next,...records]);event.currentTarget.reset();setMessage({id:next.id});
  }
  const all=readPackingLists();
  return <div className="operations-page">
    <WorkspaceMetrics items={[{label:"Packing list",value:all.length},{label:"Menunggu",value:all.filter(list=>list.oqc==="Menunggu").length,tone:"warning"},
      {label:"Lulus",value:all.filter(list=>list.oqc==="Lulus").length,tone:"positive"},{label:"Tidak lulus",value:all.filter(list=>list.oqc==="Tidak lulus").length,tone:"negative"}]}/>
    <WorkspacePanel title="Catat sampling OQC" source="Data contoh"
      actions={<a className="text-action" href={packingHref(selected.code)}>{t("Packing list")}</a>}>
      <form className="operations-form" onSubmit={submit}>
        <div className="fields">
          <label>{t("Packing list")}<select value={id} onChange={event=>{setId(event.target.value);setMessage(undefined);}}>
            {packingLists.map(row=><option key={row.code} value={row.code}>{row.code} · {row.pallet}</option>)}
          </select></label>
          <label>{t("Jumlah sampel")}<input name="size" type="number" required min="1" max={selected.units.length} step="1"/></label>
          <label>{t("Jumlah gagal")}<input name="failed" type="number" required min="0" max={selected.units.length} defaultValue="0" step="1"/></label>
          <label>{t("Catatan")}<input name="note" maxLength={250}/></label>
        </div>
        {message?.error && <p className="alert" role="alert">{t(message.error)}</p>}
        <div className="form-actions"><button className="primary">{t("Simpan hasil contoh")}</button></div>
      </form>
    </WorkspacePanel>
    {message?.id && <p className="notice" role="status">{t("Data contoh {code} tersimpan.",{code:message.id})}</p>}
    <OperationsRegister title="Riwayat sampling OQC" identity="Inspeksi" columns={["Packing list","Jumlah sampel","Jumlah gagal"]} selectedId={message?.id}
      rows={records.map(row=>({id:row.id,cells:[row.packing,row.size,row.failed],status:row.failed?"Tidak lulus":"Lulus",
        tone:row.failed?"TEST_NG":"PASS",detail:[["Packing list",row.packing],["Jumlah sampel",row.size],["Jumlah gagal",row.failed],["Catatan",row.note||"—"]],
        href:packingHref(row.packing)}))}/>
  </div>;
}

export function UstWorkspace({packing}:{packing:string}){
  const {t}=useI18n();
  const documents=readFinishedGoodsDemo().documents;
  const refs=[...packingLists.map(row=>({code:row.code,serials:row.units.map(unit=>unit.serial)})),...documents.map(row=>({
    code:row.code,serials:row.picks.flatMap(pick=>pick.boxes.flatMap(box=>packedMeters(pick.pallet,box).map(unit=>unit.serial))),
  }))];
  const [id,setId]=useState(refs.some(row=>row.code===packing)?packing:refs[0].code);
  const [records,setRecords]=useTabRecords("ust",initialUst);
  const [notice,setNotice]=useState(""),[error,setError]=useState("");
  const active=refs.find(row=>row.code===id)??refs[0];
  function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const f=new FormData(event.currentTarget),serial=String(f.get("serial")).trim().toUpperCase();
    const voltage=Number(f.get("voltage")),current=Number(f.get("current")),frequency=Number(f.get("frequency"));
    const result=String(f.get("result"));
    if(!active.serials.includes(serial)){setError("Serial tidak ada di packing list ini.");return;}
    if(![voltage,current,frequency].every(value=>Number.isFinite(value)&&value>0))return;
    const id="UST-UI-"+String(records.length+1).padStart(3,"0");
    setRecords([{id,packing:active.code,serial,voltage,current,frequency,result},...records]);setNotice(id);setError("");
  }
  return <div className="operations-page">
    <WorkspacePanel title="Catat hasil UST" source="Data contoh">
      <form className="operations-form" onSubmit={submit}>
        <div className="fields">
          <label>{t("Packing list")}<select value={id} onChange={event=>{setId(event.target.value);setNotice("");setError("");}}>{refs.map(row=><option key={row.code}>{row.code}</option>)}</select></label>
          <label>{t("Serial")}<input key={id} name="serial" list="ust-serials" required maxLength={64} autoComplete="off"/><datalist id="ust-serials">{active.serials.slice(0,25).map(serial=><option key={serial} value={serial}/>)}</datalist></label>
          <label>{t("Tegangan ukur (V)")}<input name="voltage" required type="number" min=".001" step="any"/></label>
          <label>{t("Arus ukur (A)")}<input name="current" required type="number" min=".001" step="any"/></label>
          <label>{t("Frekuensi ukur (Hz)")}<input name="frequency" required type="number" min=".001" step="any"/></label>
          <label>{t("Keputusan Quality")}<select name="result"><option value="PASS">{t("PASS")}</option><option value="NG">NG</option></select></label>
        </div>
        {error && <p className="alert" role="alert">{t(error)}</p>}
        <div className="form-actions"><button className="primary">{t("Simpan hasil contoh")}</button></div>
      </form>
    </WorkspacePanel>
    {notice && <p className="notice" role="status">{t("Data contoh {code} tersimpan.",{code:notice})}</p>}
    <OperationsRegister title="Dokumen UST" identity="Dokumen UST" columns={["Packing list","Serial","Tegangan ukur (V)","Arus ukur (A)","Frekuensi ukur (Hz)"]}
      selectedId={notice} rows={records.map(row=>({id:row.id,cells:[row.packing,row.serial,row.voltage,row.current,row.frequency],status:row.result,
        tone:row.result==="PASS"?"PASS":"TEST_NG",href:packingHref(row.packing)}))}/>
    {packing && <PackingReferenceForUst code={packing}/>}
  </div>;
}

const pimsArchive=[
  {id:"PIMS-DEMO-024",serial:"SN-DEMO-0101",batch:"BATCH-DEMO-01",wo:"WO-FG-DEMO-01",model:"HXE12CP",station:"Functional Unit",status:"PASS",time:"2026-11-23 08:40 WIB",software:"FCT R03"},
  {id:"PIMS-DEMO-025",serial:"SN-DEMO-0102",batch:"BATCH-DEMO-01",wo:"WO-FG-DEMO-01",model:"HXE12CP",station:"Accuracy",status:"PASS",time:"2026-11-23 09:12 WIB",software:"Accuracy R02"},
  {id:"PIMS-DEMO-026",serial:"SN-DEMO-0201",batch:"BATCH-DEMO-02",wo:"WO-FG-DEMO-02",model:"HXE12CP",station:"Functional Unit",status:"NG",time:"2026-11-23 10:22 WIB",software:"FCT R03"},
];
export function PimsArchive(){
  const {t}=useI18n();
  const tabs=["Pencarian per unit","Pencarian batch"];
  const [tab,setTab]=useState(tabs[0]);
  const [lookup,setLookup]=useState("");
  const [applied,apply]=useState("");
  const key=tab===tabs[0]?"Serial":"Batch";
  const rows=pimsArchive.filter(row=>!applied||(tab===tabs[0]?row.serial:row.batch).includes(applied));
  return <div className="operations-page">
    <RegisterTabs items={tabs} active={tab} onSelect={next=>{setTab(next);setLookup("");apply("");}}/>
    <WorkspacePanel title="Pencarian arsip PIMS" source="Data contoh">
      <form className="operations-form" onSubmit={event=>{event.preventDefault();apply(lookup.trim().toUpperCase());}}>
        <div className="fields"><label>{t(key)}<input type="search" value={lookup} onChange={event=>setLookup(event.target.value)}
          placeholder={tab===tabs[0]?"SN-DEMO-0101":"BATCH-DEMO-01"}/></label></div>
        <div className="form-actions"><button className="primary">{t("Cari hasil uji")}</button></div>
      </form>
    </WorkspacePanel>
    <OperationsRegister title="Hasil uji PIMS" identity="No. hasil uji" columns={["Serial","Batch","Work order","Station","Waktu (WIB)"]}
      rows={rows.map(row=>({id:row.id,cells:[row.serial,row.batch,row.wo,row.station,row.time],status:row.status,tone:row.status==="PASS"?"PASS":"TEST_NG",
        detail:[["Serial",row.serial],["Model",row.model],["Station",row.station],["Program uji",row.software],["Waktu (WIB)",row.time]]}))}/>
  </div>;
}

const yieldSamples=[
  {day:"2026-11-23",line:"LINE-01",shift:"1",tested:3000,first:2890,final:2960},
  {day:"2026-11-23",line:"LINE-02",shift:"1",tested:1980,first:1930,final:1950},
  {day:"2026-11-23",line:"LINE-01",shift:"2",tested:2980,first:2880,final:2940},
  {day:"2026-11-23",line:"LINE-02",shift:"2",tested:1990,first:1900,final:1950},
  {day:"2026-11-22",line:"LINE-01",shift:"1",tested:2800,first:2738,final:2770},
  {day:"2026-11-22",line:"LINE-02",shift:"1",tested:1700,first:1640,final:1670},
];
export function QualityYield({ppm=false}:{ppm?:boolean}){
  const {t,number,percent}=useI18n();
  const [day,setDay]=useState(yieldSamples[0].day),[shift,setShift]=useState("");
  const rows=yieldSamples.filter(row=>row.day===day&&(!shift||row.shift===shift));
  const totals=rows.reduce((total,row)=>({tested:total.tested+row.tested,first:total.first+row.first,final:total.final+row.final}),{tested:0,first:0,final:0});
  const toPpm=(tested:number,final:number)=>tested?Math.round((tested-final)/tested*1_000_000):0;
  const metric=(row:(typeof rows)[number])=>ppm?toPpm(row.tested,row.final):row.first/row.tested;
  const max=ppm?Math.max(1,...rows.map(metric)):1;
  return <div className="operations-page">
    <WorkspacePanel title={ppm?"Laporan PPM":"FPY & Pass Rate"} source="Data contoh">
      <div className="workspace-filters">
        <label>{t("Tanggal produksi")}<select value={day} onChange={event=>setDay(event.target.value)}>
          {[...new Set(yieldSamples.map(row=>row.day))].map(value=><option key={value}>{value}</option>)}
        </select></label>
        <label>{t("Shift")}<select value={shift} onChange={event=>setShift(event.target.value)}>
          <option value="">{t("Semua shift")}</option><option value="1">{t("Shift {value}",{value:1})}</option><option value="2">{t("Shift {value}",{value:2})}</option>
        </select></label>
      </div>
    </WorkspacePanel>
    <WorkspaceMetrics items={[
      {label:"Unit diuji",value:totals.tested},
      {label:ppm?"Unit tidak lulus":"Lulus uji pertama",value:ppm?totals.tested-totals.final:totals.first},
      {label:ppm?"PPM":"FPY",value:totals.tested?(ppm?number(toPpm(totals.tested,totals.final)):percent(totals.first/totals.tested)):"—"},
      {label:"Pass Rate",value:totals.tested?percent(totals.final/totals.tested):"—"},
    ]}/>
    <div className="module-workspace-split">
      <WorkspacePanel title={ppm?"PPM per lini dan shift":"FPY per lini dan shift"} source="Data contoh">
        {rows.length?<ul className="report-metric-bars">{rows.map(row=><li key={row.line+row.shift}>
          <span>{row.line} · {t("Shift {value}",{value:row.shift})}</span>
          <strong>{ppm?number(metric(row)):percent(metric(row))}</strong>
          <progress aria-hidden="true" value={metric(row)} max={max}/>
        </li>)}</ul>:<p className="empty workspace-feedback" role="status">{t("Data belum tersedia")}</p>}
      </WorkspacePanel>
      <OperationsRegister key={day+shift} title="Rincian hasil per lini" identity="Lini" columns={["Unit diuji","Lulus uji pertama","Lulus akhir",ppm?"PPM":"FPY"]}
        rows={rows.map(row=>({id:row.line+" · "+t("Shift {value}",{value:row.shift}),cells:[row.tested,row.first,row.final,
          ppm?metric(row):percent(metric(row))],detail:[["Tanggal produksi",row.day],["Lulus setelah perbaikan",row.final-row.first],["Unit tidak lulus",row.tested-row.final]]}))}/>
    </div>
    {ppm && <p className="meta">{t("PPM memakai unit tidak lulus pada keputusan akhir dibagi unit diuji, dikalikan satu juta.")}</p>}
  </div>;
}
