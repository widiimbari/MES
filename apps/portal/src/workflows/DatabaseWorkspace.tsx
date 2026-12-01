import {useCallback,useEffect,useId,useLayoutEffect,useRef,useState,type FormEvent} from "react";
import {RecordAccess,useAccess} from "./RecordAccess";
import {recordPolicy,rowActions,RowDialog,type RowAction} from "./RecordActions";
import {Grid,defaultTableQuery} from "../components/table/Grid";
import {databaseStatusFilter,statusLabel,useI18n} from "../i18n/Language";
import {orderModelLabel,usePlanningData} from "../orders/planning";
import {MeterSpecification} from "../components/MeterSpecification";
import {PendingButton} from "../Feedback";
import {readRoute,request,traceUrl,orderUrl,planningWoUrl} from "../data";
import {WorkOrderReleaseStatus} from "../orders/WorkOrderReleaseStatus";
import {EngineeringModel,modelRouteHref} from "./EngineeringModel";
import {EngineeringRegisters,EngineeringStart} from "./EngineeringStart";
import {ProductMaster} from "./ProductMaster";
import {Trace} from "../Trace";
import {PlantDashboard} from "./PlantDashboard";
import {WorkspacePanel} from "./WorkspacePanel";
import {OrderRouteReview} from "./OrderRouteReview";
import {WorkOrderAttributesManager} from "./WorkOrderAttributesManager";
import {WorkOrderDraftWorkspace} from "./WorkOrderDraftWorkspace";
import {OperationalAccessWorkspace} from "./OperationalAccessWorkspace";
import {StockLotFocusPanel,type SelectedStockLot,type StockLotTargetQuery} from "./StockLotFocusPanel";
import {stockLotDetailHref} from "./accessApi";
import {RepairStationWorkspace} from "./RepairStationWorkspace";
import {LaserStationWorkspace} from "./LaserStationWorkspace";
import {accountAndroidPath,accountDesktopPath,accountWebPath,accessPath,laserStationPath,repairStationPath,workOrderAttributesPath,workOrderDraftsPath} from "../factoryModules";

const titles:Record<string,string>={
  "materials":"Material", "release-recipes":"Function Plan",
  "orders": "Daftar WO",
  "requests": "MR Harian",
  "stock": "Saldo raw material",
  "bom": "BOM",
  "incoming": "Incoming & IQC",
  "issues": "Material Release",
  "receipts": "Penerimaan produksi",
  "units": "Daftar unit",
  "runs": "Riwayat pengujian unit",
  "ng": "Unit NG",
  "repairs": "Verifikasi perbaikan",
  "fg": "Produk dan serial",
  "packing": "Packing list",
  "deliveries": "Pengiriman barang jadi",
  "models": "Model produk",
  "published-models": "Spesifikasi Jimatek",
  "processes": "Katalog proses",
  "routes": "Rute & kontrol",
  "recipes": "Resep & titik uji",
  "stations": "Station & bench",
  "audit": "Log aktivitas",
  "roles": "Peran & Izin",
  "order-options": "Model, rute, dan seri identitas",
  "wo-routes": "Rute per WO"
};
const pages:Record<string,string[]>={
  planning:["orders","requests"],warehouse:["stock","incoming","packing","deliveries"],production:["receipts","runs"],
  quality:["ng","repairs","packing"],reports:["audit"],accounts:["roles"],
  "work-order":["orders"],"planning/schedule/jobs":["requests"],
  "warehouse/raw-material/receipts":["incoming"],"warehouse/raw-material/stock":["stock","bom"],
  "warehouse/raw-material/material-release":["requests","issues"],"warehouse/raw-material/movements":["issues","receipts"],
  "warehouse/finished-goods/products":["fg"],"warehouse/finished-goods/packing-lists":["packing"],
  "warehouse/finished-goods/deliveries":["deliveries"],"production/execution/barcode-sync":["receipts"],
  "production/execution/start":["orders","receipts"],"production/stations/autoline":["processes","stations"],
  "production/stations/laser":["laser"],"production/stations/test":["runs"],"production/stations/repair":["repairs"],
  "quality/ng":["ng"],"quality/inspection/pqc":["ng"],"quality/inspection/repair-review":["repairs"],
  "quality/inspection/oqc":["packing"],"engineering/models/meter-types":["models","bom"],
  "system/function":["release-recipes"],"system/process":["processes"],
  "set-parameter/resep":["recipes"],"set-parameter/station":["stations"],
  "engineering/parameters/release":["models","recipes"],"reports/activity/log":["audit"],
  "accounts/permissions/roles":["roles"],"report/process":["runs"],
};
titles.laser="Laser Validation";
type Cell=string|number|boolean|null|Record<string,unknown>;
export type Row={id:string;cells:Cell[];version?:string|null;model_revision?:number|null;site_id?:number|null};
type Page={headers:string[];total:number;items:Row[]};
function orderOptionLabel(row:Row,language:string) {
  return orderModelLabel(String(row.cells[0]??""),row.cells[8],row.cells[9],language);
}
export function Records({name,wo="",choose,chooseDisabled=false,rowHref,selectedRow,externalSearch}:{name:string;wo?:string;choose?:(row:Row)=>void;chooseDisabled?:boolean;rowHref?:(row:Row)=>string;selectedRow?:(row:Row)=>boolean;externalSearch?:{seq:number;text:string}}) {
  const {t,number,language}=useI18n();
  const can=useAccess(),policy=recordPolicy(name);
  const releaseLinks=name==="orders"&&!choose&&!rowHref&&can("planning.release");
  const actions=!rowHref&&!!policy&&(releaseLinks||can(policy.domain+".edit")||can(policy.domain+".delete"));
  const [entry,setEntry]=useState<RowAction|null>(null),[notice,setNotice]=useState(false);
  const dialogTrigger=useRef<HTMLElement|null>(null),noticeRef=useRef<HTMLParagraphElement>(null);
  const pendingFocus=useRef<{afterData?:Page}|null>(null);
  const [query,setQuery]=useState(defaultTableQuery);
  const lastExtSeq=useRef(0);
  useEffect(()=>{
    if(!externalSearch||externalSearch.seq===lastExtSeq.current)return;
    lastExtSeq.current=externalSearch.seq;
    setQuery(prev=>({...prev,search:externalSearch.text,page:1}));
  },[externalSearch]);
  const [schema,setSchema]=useState<{name:string;headers:string[]}>();
  const savedHeaders=schema?.name===name?schema.headers:undefined;
  const filterValue=savedHeaders?.[query.column]==="Status"?databaseStatusFilter(query.value):query.value;
  const params=new URLSearchParams({q:query.search,column:String(query.column),value:filterValue,page:String(query.page),page_size:String(query.size)});
  if(wo)params.set("wo",wo);
  const {data,error,refresh}=usePlanningData<Page>("registers/"+name+"?"+params);
  useEffect(()=>{
    if(data)setSchema({name,headers:data.headers});
  },[name,data]);
  useLayoutEffect(()=>{
    if(!pendingFocus.current||data===pendingFocus.current.afterData)return;
    pendingFocus.current=null;
    const active=document.activeElement;
    if(active&&active!==document.body&&active!==document.documentElement)return;
    (dialogTrigger.current?.isConnected?dialogTrigger.current:noticeRef.current)?.focus({preventScroll:true});
  },[data]);
  function format(value:Cell):string {
    if(value==null)return "—";
    if(typeof value==="number")return number(value);
    if(typeof value==="object")return Object.entries(value).map(([k,v])=>k+" "+v).join(" · ");
    return String(value);
  }
  return <WorkspacePanel title={titles[name]} source="PostgreSQL">
    {entry&&<RowDialog source={name} entry={entry} finalFocus={dialogTrigger} fallbackFocus={noticeRef} close={()=>setEntry(null)} saved={()=>{pendingFocus.current={afterData:data};setEntry(null);setNotice(true);refresh();}}/>}
    {notice&&<p ref={noticeRef} tabIndex={-1} className="notice" role="status">{t("Perubahan tercatat.")}</p>}
    {error ? <div className="alert" role="alert"><span>{t(error)}</span><button className="secondary" onClick={refresh}>{t("Coba lagi")}</button></div> :
      <><Grid actionColumn={actions} caption={titles[name]} headers={data?.headers??savedHeaders??[titles[name]]} loading={!data}
        remote={{query,change:setQuery,total:data?.total??0}}>
        {data?.items.map(row=>{
          const permissions=actions?rowActions(name,row,can):null;
          const isSelected=Boolean(selectedRow?.(row));
          return <tr key={row.site_id!=null?`${row.site_id}:${row.id}`:row.id} data-row-id={row.id} data-row-site={row.site_id!=null?String(row.site_id):undefined} data-selected={isSelected?"true":undefined} aria-current={isSelected?"true":undefined}>{row.cells.map((cell,i)=>{
            const value=format(cell),label=data.headers[i];
            const baseContent=rowHref&&i===0?<a className="text-action" href={rowHref(row)}>{value}</a>:
              choose&&i===0?<button type="button" className="text-action" disabled={chooseDisabled} onClick={()=>choose(row)}>{name==="order-options"?orderOptionLabel(row,language):value}</button>:
              label==="Model meter"&&row.model_revision?<a className="text-action" href={"#engineering/models/meter-types?revision="+row.model_revision}>{value}</a>:
              name==="models"&&i===0?<a className="text-action" href={"#engineering/models/meter-types?revision="+row.id}>{value}</a>:
              label==="Barcode unit"&&cell?<a className="text-action" href={traceUrl(value)}>{value}</a>:
              label==="Work order"&&cell&&name!=="wo-routes"?<a className="text-action" href={orderUrl(value,undefined,name==="orders"?row.id:undefined)}>{value}</a>:
              label==="Status"?t(statusLabel(value)):["Hasil","Jenis uji","Grup proses"].includes(label)?t(value):value;
            const content=i===0&&isSelected?<>{baseContent} <span className="status PASS" data-testid="stock-row-selected-badge">{t("Terpilih")}</span></>:baseContent;
            return i===0?<th key={i} scope="row">{content}</th>:<td key={i}>{content}</td>;
          })}{permissions&&<td><div className="row-actions">
            {releaseLinks&&row.cells[3]==="Draft"?<a className="text-action" href={planningWoUrl(row.id)}>{t("Tinjau rilis WO")}</a>:!permissions.edit&&!permissions.remove&&<span className="meta">{t("Hanya baca")}</span>}
            {permissions.edit&&(name==="models"?<a className="text-action" href={"#engineering/models/meter-types?revision="+row.id+"&edit=1"}>{t("Ubah data")}</a>:<button type="button" className="text-action" onClick={e=>{dialogTrigger.current=e.currentTarget;setNotice(false);setEntry({row,action:"edit"});}}>{t("Ubah data")}</button>)}
            {permissions.remove&&<button type="button" className="text-action" onClick={e=>{dialogTrigger.current=e.currentTarget;setNotice(false);setEntry({row,action:"delete"});}}>{t(policy.date?"Batalkan dokumen":"Arsipkan data")}</button>}
          </div></td>}</tr>;
        })}
      </Grid>{data&&!data.total&&!query.search&&!query.value&&<p className="empty" role="status">{t("Belum ada data tersimpan.")}</p>}</>}
  </WorkspacePanel>;
}

function JimatekSpecification() {
  const [revision,setRevision]=useState("");
  const {t}=useI18n();
  return <div className="module-workspace"><Records name="published-models" choose={row=>setRevision(row.id)}/>
    {revision?<MeterSpecification key={revision} lookup="revision" value={revision}/>:
      <p className="meta">{t("Pilih tipe meter untuk melihat spesifikasinya.")}</p>}
  </div>;
}

function PlanningDocument({mr}:{mr:boolean}) {
  const {t,language}=useI18n(),can=useAccess();
  const fieldId=useId(),errorId=useId();
  const [selected,select]=useState<Row>();
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[saved,setSaved]=useState(""),[savedWoId,setSavedWoId]=useState("");
  const [serverError,setServerError]=useState(false);
  const inflight=useRef(false);
  const attempt=useRef<{payload:string;key:string}|null>(null);
  const [version,setVersion]=useState(0);
  const [invalidFields,setInvalidFields]=useState<string[]>([]);
  const isInvalid=(name:string)=>invalidFields.includes(name);
  function handleFormChange(event:FormEvent<HTMLFormElement>) {
    setSaved("");
    const target=event.target;
    if(!(target instanceof HTMLInputElement||target instanceof HTMLSelectElement||target instanceof HTMLTextAreaElement))return;
    if(serverError){
      setServerError(false);
      if(!invalidFields.length)setError("");
    }
    if(target.name&&invalidFields.includes(target.name)&&target.checkValidity()){
      const next=invalidFields.filter(name=>name!==target.name);
      setInvalidFields(next);
      if(!next.length)setError("");
    }
  }
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(!selected||inflight.current)return;
    const form=event.currentTarget,fields=new FormData(form);
    const invalidInputs=Array.from(form.querySelectorAll<HTMLInputElement>("input:invalid"));
    if(invalidInputs.length){
      setInvalidFields(invalidInputs.map(input=>input.name));
      setServerError(false);
      setError("Periksa isian yang ditandai.");
      invalidInputs[0].focus();
      return;
    }
    const date=String(fields.get("date")),quantity=Number(fields.get("quantity"));
    const document=mr?{order_id:selected.id,production_date:date,target_qty:quantity}:
      {model_revision_id:selected.cells[3],route_version_id:selected.cells[4],identity_series:selected.cells[2],quantity,expected_date:date,
      material_qty:Number(fields.get("material_qty")||quantity),production_type:String(fields.get("mode"))};
    const payload=JSON.stringify(document);
    if(attempt.current?.payload!==payload)attempt.current={payload,key:crypto.randomUUID()};
    inflight.current=true;setBusy(true);setInvalidFields([]);setServerError(false);setError("");setSaved("");
    try {
      const result=await request<{id:string;order_no:string}|{id:string;request_no:string}>("planning/"+(mr?"material-requests":"work-orders"),{method:"POST",
        headers:{"Content-Type":"application/json","Idempotency-Key":attempt.current.key},body:payload});
      setSaved("order_no" in result?result.order_no:result.request_no);setSavedWoId("order_no" in result?result.id:"");form.reset();select(undefined);attempt.current=null;setVersion(v=>v+1);
    } catch(e) {setServerError(true);setError((e as Error).message);}
    finally {inflight.current=false;setBusy(false);}
  }
  return <div className="module-workspace">
    {!mr&&<div className="wo-draft-links">
      <a className="text-action" href={"#"+workOrderDraftsPath}>{t("Draf WO")}</a>
      <a className="text-action" href={"#"+workOrderAttributesPath}>{t("Konfigurasi Atribut WO")}</a>
    </div>}
    <Records name={mr?"orders":"order-options"} chooseDisabled={busy} choose={row=>{select(row);setSaved("");setError("");setServerError(false);setInvalidFields([]);}}/>
    {!mr&&selected&&<MeterSpecification key={selected.id} lookup="revision" value={String(selected.cells[3])}/>}
    <WorkspacePanel title={mr?"MR Harian":"Identitas dan target produksi"} source="PostgreSQL">
      <form className="meter-editor" onSubmit={submit} noValidate onChange={handleFormChange}>
        <fieldset className="form-section" disabled={busy||!can("planning.create")}><legend>{t(mr?"Work order":"Model, rute, dan seri identitas")}</legend>
        <p>{selected
          ? mr ? String(selected.cells[0]) : [orderOptionLabel(selected,language),selected.cells[1],selected.cells[2]].join(" · ")
          : t(mr?"Pilih WO pada tabel.":"Pilih konfigurasi model pada tabel.")}</p>
        <div className="fields"><label htmlFor={fieldId+"-date"}>{t(mr?"Tanggal produksi":"Tanggal target selesai")}<input id={fieldId+"-date"} type="date" name="date" required aria-invalid={isInvalid("date")||undefined} aria-describedby={isInvalid("date")?errorId:undefined}/></label>
        <label htmlFor={fieldId+"-quantity"}>{t("Target")}<input id={fieldId+"-quantity"} type="number" name="quantity" min="1" max="50000" step="1" required aria-invalid={isInvalid("quantity")||undefined} aria-describedby={isInvalid("quantity")?errorId:undefined}/></label>
        {!mr&&<><label htmlFor={fieldId+"-mode"}>{t("Mode WO")}<select id={fieldId+"-mode"} name="mode"><option>Standard</option><option>FixedQuantity</option></select></label>
          <label htmlFor={fieldId+"-material_qty"}>{t("Kuota material awal (barcode komponen)")}<input id={fieldId+"-material_qty"} type="number" name="material_qty" min="1" step="1" aria-invalid={isInvalid("material_qty")||undefined} aria-describedby={isInvalid("material_qty")?errorId:undefined}/></label></>}</div></fieldset>
        {error&&<p id={errorId} className="alert" role="alert">{t(error)}</p>}
        {saved&&<p className="notice" role="status">{t("Dokumen tersimpan.")} {saved}{!mr&&savedWoId&&<> · <a className="text-action" href={planningWoUrl(savedWoId)}>{t("Tinjau rilis WO")}</a></>}</p>}
        <PendingButton className="primary" busy={busy} disabled={!selected||!can("planning.create")}>{t(mr?"Ajukan MR":"Buat WO dan alokasikan nomor")}</PendingButton>
      </form></WorkspacePanel>
    <Records key={version} name={mr?"requests":"orders"}/></div>;
}


function StockBomWorkspace({targetQuery}:{targetQuery:StockLotTargetQuery}) {
  const targetKey=JSON.stringify(targetQuery);
  const [selectedState,setSelectedState]=useState<{key:string;lot:SelectedStockLot}|null>(null);
  const [tableFilter,setTableFilter]=useState<{seq:number;text:string}>({seq:0,text:""});
  const selectedLot=selectedState?.key===targetKey?selectedState.lot:null;
  const handleResolved=useCallback((next:SelectedStockLot|null)=>{
    setSelectedState(prev=>{
      if(!next)return prev?.key===targetKey?null:prev;
      if(prev?.key===targetKey&&prev.lot.siteId===next.siteId&&prev.lot.lotCode===next.lotCode)return prev;
      return {key:targetKey,lot:next};
    });
  },[targetKey]);
  return <div className="module-workspace" data-testid="stock-bom-workspace">
    <StockLotFocusPanel
      targetQuery={targetQuery}
      onResolved={handleResolved}
      onFilterLot={lotCode=>setTableFilter(prev=>({seq:prev.seq+1,text:lotCode}))}
      onClear={()=>{window.location.hash="#warehouse/raw-material/stock";}}
    />
    <Records
      name="stock"
      externalSearch={tableFilter}
      selectedRow={row=>Boolean(selectedLot&&row.site_id===selectedLot.siteId&&row.id===selectedLot.lotCode)}
      choose={row=>{
        if(row.site_id!=null){
          window.location.hash=stockLotDetailHref(row.site_id,row.id);
        }
      }}
    />
    <Records name="bom"/>
  </div>;
}

export function DatabaseWorkspace(props:{route:ReturnType<typeof readRoute>}){
  return <RecordAccess><DatabaseContent {...props}/></RecordAccess>;
}
function DatabaseContent({route}:{route:ReturnType<typeof readRoute>}) {
  const {t}=useI18n();
  const screen=route.screen;
  if(["engineering/work-orders/technics","work-order/technics"].includes(screen))return <OrderRouteReview key={screen+"/"+route.wo+"/"+route.draft} screen={screen} wo={route.wo} orderId={route.draft}/>;
  if(route.page==="home"||["ringkasan","reports/production/wo","quality/reports/fpy"].includes(screen))return <PlantDashboard/>;
  if(route.page==="trace"||route.registering)return <Trace key={route.barcode} barcode={route.barcode} databaseOnly/>;
  if(route.page==="createOrder"||route.page==="dailyMr")return <PlanningDocument mr={route.page==="dailyMr"}/>;
  if(screen===workOrderDraftsPath)return <WorkOrderDraftWorkspace key={route.draft+":"+route.request} initialId={route.draft} initialRequestId={route.request}/>;
  if(screen===workOrderAttributesPath)return <WorkOrderAttributesManager/>;
  if(screen===repairStationPath)return <RepairStationWorkspace key={route.barcode} initialBarcode={route.barcode}/>;
  if(screen===laserStationPath)return <LaserStationWorkspace/>;
  const accessInitialTab =
    route.tab === "rules" || route.tab === "accounts" || route.tab === "matrix" || route.tab === "audit"
      ? route.tab
      : screen === accessPath
        ? "matrix"
        : "accounts";
  if(screen==="accounts"||screen===accountWebPath)return <OperationalAccessWorkspace key={screen} initialTab={accessInitialTab}/>;
  if(screen===accessPath)return <OperationalAccessWorkspace key={screen} initialTab={accessInitialTab}/>;
  if(screen===accountDesktopPath||screen===accountAndroidPath)return <div className="module-workspace">
    <p className="notice" role="status">{t("Desktop & Android belum terhubung ke API akses operasional. Kelola akun Web & cakupan site melalui halaman Akun Web atau Peran & Izin.")}</p>
    <OperationalAccessWorkspace key={screen} initialTab="matrix"/>
  </div>;
  if(screen==="engineering/models/meter-types")return <EngineeringModel/>;
  if(screen==="engineering/models/product-master")return <ProductMaster/>;
  if(screen==="warehouse/raw-material/stock")return <StockBomWorkspace targetQuery={route.stockTargetQuery}/>;
  if(screen==="warehouse/finished-goods/jimatek")return <JimatekSpecification/>;
  if(["product-model","product-model/technics","set-parameter/alur","engineering/parameters/release"].includes(screen))return <EngineeringModel flow/>;
  if(screen==="engineering")return <div className="module-workspace">
    <EngineeringStart/>
    <EngineeringRegisters models={<Records name="models" rowHref={modelRouteHref}/>} recipes={<Records name="recipes"/>}/>
  </div>;
  const registers=pages[screen];
  if(!registers)return <p className="notice" role="status">{t("Sumber data halaman ini belum terhubung.")}</p>;
  return <div className="module-workspace">{screen==="production" && <PlantDashboard/>}
    {screen==="production/execution/start"&&route.wo&&<WorkOrderReleaseStatus wo={route.wo}/>}
    {screen==="work-order" && <div className="wo-draft-links">
      <a className="text-action" href={"#"+workOrderDraftsPath}>{t("Draf WO")}</a>
      <a className="text-action" href={"#"+workOrderAttributesPath}>{t("Konfigurasi Atribut WO")}</a>
    </div>}
    {registers.map(name=><Records key={name} name={name}/>)}</div>;
}
