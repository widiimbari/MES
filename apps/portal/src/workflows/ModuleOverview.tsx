import {useEffect,useState} from "react";
import {materialRouteUrl,ngExampleUrl,orderUrl,rawExampleUrl,traceUrl,type Overview} from "../data";
import {
  accountAndroidPath,accountDesktopPath,accountWebPath,activityLogPath,materialReleasePath,
  ngPath,packingListPath,productionReceiptPath,receiptsPath,repairReviewPath,
} from "../factoryModules";
import {useI18n} from "../i18n/Language";
import {incomingReceiptUrl,receiptStatus,type Receipt} from "../orders/Incoming";
import {initialPlanningExample} from "../orders/PlanningExample";
import {Grid} from "../components/table/Grid";
import {type Stock} from "../orders/RawMaterials";
import {readRawExample} from "../orders/WarehouseExample";
import {
  dailyPath,isMaterialReady,meterPath,meterRouteEditorUrl,meterSpecUrl,mrLabels,profileName,readOrderPlan,
  usePlanningData,type MaterialRelease,type MeterType,type PlannedOrder,
} from "../orders/planning";
import {balance,lots,mrTarget,receiptCode,releaseSummary,supplierName} from "../orders/rawExample";
import {sections} from "../parameters/catalog";
import {latestProfiles,readRevisions,type Profile} from "../parameters/profiles";
import {referenceModel,referenceName} from "../parameters/technics";
import {platforms,readAdministration,type Platform} from "./administration";
import {packingLists} from "./FinishedGoods";
import {readNgExamples} from "./NgExample";
import {isOpen,statusLabels} from "./ngCaseFlow";
import {ProductionFlow} from "./ProductionFlow";
import {ProductionOutput} from "./ProductionOutput";
import {EngineeringStart} from "./EngineeringStart";
import {ActivityTable,ProductionReport} from "./Reports";
import {WorkspaceBreakdown,WorkspaceMetrics,WorkspacePanel,WorkspaceTable,type BreakdownItem} from "./WorkspacePanel";

const platformPaths:Record<Platform,string>={Web:accountWebPath,Desktop:accountDesktopPath,Android:accountAndroidPath};
const sample="Data contoh";
const simulator="Simulator lokal";

function DateText({date}:{date:string}) {
  const {locale}=useI18n();
  const value=new Date(date);
  return <time dateTime={date}>{Number.isNaN(value.getTime())?date:new Intl.DateTimeFormat(locale,{dateStyle:"medium",timeZone:"Asia/Jakarta"}).format(value)}</time>;
}

function MrQueue({requests,receiving=false}:{requests:ReturnType<typeof usePlanningData<MaterialRelease[]>>;receiving?:boolean}) {
  const {t,number}=useI18n();
  const rows=requests.data?.filter(mr=>receiving
    ? mr.status==="ISSUED" || mr.status==="VARIANCE"
    : mr.status!=="CANCELLED");
  const path=receiving?productionReceiptPath:dailyPath;
  const headers=["Nomor MR","Work order","Tanggal produksi","Target","Status"];
  return <WorkspacePanel title={receiving?"Antrean serah terima":"MR Harian"} source={simulator}
    actions={<a className="text-action" href={"#"+path}>{t(receiving?"Buka penerimaan MR":"Tinjau MR harian")}</a>}>
    <WorkspaceTable headers={headers} caption={receiving?"Antrean serah terima":"MR Harian"} rows={rows?.slice(0,8)} error={requests.error}
      empty={receiving?"Belum ada MR menunggu serah terima.":"Belum ada permintaan material harian."}
      render={row=><tr key={row.code}>
        <th scope="row"><a className="text-action" href={materialRouteUrl(path,{wo:row.wo,mr:row.code})}>{row.code}</a></th>
        <td><a className="text-action" href={orderUrl(row.wo)}>{row.wo}</a></td><td data-table-value={row.date}><DateText date={row.date}/></td><td>{number(row.target)}</td>
        <td><span className={"status "+(row.status==="VARIANCE"?"status-warning":isMaterialReady(row)?"PASS":"")}>{t(mrLabels[row.status])}</span></td>
      </tr>}/>
    {rows?.length===0 && <div className="workspace-actions workspace-fields">
      <a className="text-action" href={rawExampleUrl(materialReleasePath)}>{t("Contoh alur bahan baku")}</a>
    </div>}
  </WorkspacePanel>;
}

function PlanningOverview() {
  const {t,number}=useI18n();
  const orders=usePlanningData<PlannedOrder[]>("work-orders");
  const requests=usePlanningData<MaterialRelease[]>("material-releases");
  const materialRequests=requests.data;
  const sampleRelease=materialRequests?.length===0?releaseSummary(readRawExample()):undefined;
  const demo=orders.data?.length===0 ? initialPlanningExample : undefined;
  const headers=["Work order","Model meter","Target","Tanggal target selesai"];
  return <>
    <WorkspaceMetrics label={simulator} items={[
      {label:"WO terdaftar",value:orders.data?.length},
      {label:"Target terencana (meter)",value:orders.data?.reduce((total,row)=>total+row.quantity,0)},
      {label:"MR dalam proses",value:requests.data?.filter(row=>row.status!=="CANCELLED" && row.status!=="RECEIVED").length},
      {label:"Diterima sesuai",value:requests.data?.filter(row=>row.status==="RECEIVED").length},
    ]}/>
    <div className="module-workspace-split module-workspace-wide-first">
    <WorkspacePanel title="Ringkasan Planning" source={demo?sample:simulator} actions={<>
      {demo && <a className="text-action" href="#planning/work-orders/contoh">{t("Contoh alur Planning")}</a>}
      <a className="text-action" href="#work-order">{t("Daftar WO")}</a>
    </>}>
      {demo?<Grid headers={headers} caption="Contoh alur Planning"><tr>
        <th scope="row"><a className="text-action" href="#planning/work-orders/contoh">{demo.wo}</a></th>
        <td>{demo.meter_type}</td><td>{number(demo.quantity)}</td><td data-table-value={demo.expectedDate}><DateText date={demo.expectedDate}/></td>
      </tr></Grid>:<WorkspaceTable headers={headers} caption="Daftar WO" rows={orders.data?.slice(0,8)} error={orders.error} empty="Belum ada WO di daftar ini."
        render={order=>{
          const due=readOrderPlan(order.wo)?.expectedDate;
          return <tr key={order.wo}>
            <th scope="row"><a className="text-action" href={orderUrl(order.wo)}>{order.wo}</a></th><td>{order.meter.model}</td>
            <td>{number(order.quantity)}</td><td data-table-value={due}>{due?<DateText date={due}/>:"—"}</td>
          </tr>;
        }}/>}
    </WorkspacePanel>
    {sampleRelease?<WorkspaceBreakdown title="Jumlah PCB pada MR contoh" source={sample}
      empty="Belum ada permintaan material harian." items={[
        {label:"Diminta",count:mrTarget},{label:"Keluar gudang",count:sampleRelease.issued},
        {label:"Diterima produksi",count:sampleRelease.received,tone:"positive"},
      ]}/>:
    <WorkspaceBreakdown title="Permintaan material per status" source={simulator} error={requests.error}
      empty="Belum ada permintaan material harian." items={materialRequests && (["REQUESTED","APPROVED","ISSUED","RECEIVED","VARIANCE"] as const).map(status=>({
        label:mrLabels[status],count:materialRequests.filter(row=>row.status===status).length,
        tone:status==="RECEIVED"?"positive":status==="VARIANCE"?"warning":undefined,
      }))}/>}
    </div>
    <MrQueue requests={requests}/>
  </>;
}

function WarehouseOverview() {
  const {t,locale,number}=useI18n();
  const qty=new Intl.NumberFormat(locale,{maximumFractionDigits:4}).format;
  const receipts=usePlanningData<Receipt[]>("raw/receipts");
  const stock=usePlanningData<Stock[]>("raw/materials");
  const deliveryRows=receipts.data;
  const exampleReceipt=receipts.data?.length===0;
  const exampleStock=stock.data?.length===0;
  const raw=exampleReceipt||exampleStock?readRawExample():undefined;
  const sampleStatus=raw?.inspections?"COMPLETED":raw?.physical?"QTY_CHECKED":"DRAFT";
  const headers=["Nomor surat jalan","Nama pemasok","Status"];
  const balances=["Tersedia","Dicadangkan","Hold"];
  return <>
    <WorkspaceMetrics label={simulator} items={[
      {label:"Kiriman masuk",value:receipts.data?.length},
      {label:"Menunggu cek jumlah",value:receipts.data?.filter(row=>row.status==="DRAFT").length},
      {label:"Menunggu IQC",value:receipts.data?.filter(row=>row.status==="QTY_CHECKED").length},
      {label:"Jenis bahan baku",value:stock.data?.length},
    ]}/>
    <div className="module-workspace-split module-workspace-wide-first">
      <WorkspacePanel title="Ringkasan Warehouse" source={exampleReceipt?sample:simulator} actions={exampleReceipt &&
        <a className="text-action" href={rawExampleUrl(receiptsPath)}>{t("Contoh alur bahan baku")}</a>}>
        {exampleReceipt?<Grid headers={headers}><tr>
          <th scope="row"><a className="text-action" href={rawExampleUrl(receiptsPath)}>{receiptCode}</a></th><td>{supplierName}</td>
          <td><span className="status">{t(receiptStatus[sampleStatus])}</span></td>
        </tr></Grid>:<WorkspaceTable headers={headers} caption="Surat jalan" rows={receipts.data?.slice(0,6)} error={receipts.error} empty="Belum ada surat jalan." render={row=><tr key={row.code}>
          <th scope="row"><a className="text-action" href={incomingReceiptUrl(row.code)}>{row.code}</a></th><td>{row.supplier}</td><td><span className="status">{t(receiptStatus[row.status])}</span></td>
        </tr>}/>}
      </WorkspacePanel>
      <WorkspaceBreakdown title="Penerimaan per status" source={exampleReceipt?sample:simulator} error={receipts.error}
        empty="Belum ada surat jalan." items={deliveryRows && (["DRAFT","QTY_CHECKED","COMPLETED"] as const).map(status=>({
          label:receiptStatus[status],count:exampleReceipt?Number(sampleStatus===status):deliveryRows.filter(row=>row.status===status).length,
          tone:status==="COMPLETED"?"positive":status==="QTY_CHECKED"?"warning":undefined,
        }))}/>
    </div>
    <div className="module-workspace-split">
      <WorkspacePanel title="Saldo raw material" source={exampleStock?sample:simulator} actions={<a className="text-action" href="#warehouse/raw-material/stock">{t("Stok & BOM")}</a>}>
        {exampleStock && raw ? <Grid headers={["Lot",...balances]}>{lots.map(lot=>{
          const row=balance(raw,lot.code);
          return <tr key={lot.code}>
            <th scope="row"><a className="text-action" href={rawExampleUrl("warehouse/raw-material/movements",{lot:lot.code})}>{lot.code}</a></th>
            <td>{qty(row.available)}</td><td>{qty(row.reserved)}</td><td>{qty(row.held)}</td>
          </tr>;
        })}</Grid>:<WorkspaceTable headers={["Material",...balances]} caption="Saldo raw material" rows={stock.data?.slice(0,6)} error={stock.error}
          empty="Daftarkan material untuk memulai penerimaan atau menyusun BOM." render={row=><tr key={row.code}>
            <th scope="row">{row.code}<span className="meta block">{row.name} · {row.uom}</span></th>
            <td>{qty(row.available)}</td><td>{qty(row.reserved)}</td><td>{qty(row.held)}</td>
          </tr>}/>}
      </WorkspacePanel>
    <WorkspacePanel title="Daftar packing list" source={sample} actions={<a className="text-action" href={"#"+packingListPath}>{t("Buka daftar packing list")}</a>}>
      <Grid headers={["Packing list","Work order","Pallet","Unit","OQC"]}>{packingLists.map(row=><tr key={row.code}>
        <th scope="row"><a className="text-action" href={"#"+packingListPath+"?"+new URLSearchParams({pl:row.code})}>{row.code}</a></th>
        <td>{row.wo}</td><td>{row.pallet}</td><td>{number(row.units.length)}</td>
        <td><span className={"status "+(row.oqc==="Lulus"?"PASS":row.oqc==="Tidak lulus"?"TEST_NG":"")}>{t(row.oqc)}</span></td>
      </tr>)}</Grid>
    </WorkspacePanel>
    </div>
  </>;
}

function QualityOverview({data}:{data?:Overview}) {
  const {t}=useI18n();
  const rows=data?.units.filter(row=>row.outcome==="TEST_NG");
  const examples=readNgExamples().filter(isOpen);
  const pending=data?Math.max(0,data.runs-data.passed-data.failed):undefined;
  const distribution:BreakdownItem[]=data?.runs?[
    {label:"Run PASS",tone:"positive",count:data.passed},
    {label:"Run TEST_NG",tone:"negative",count:data.failed},
    {label:"Sedang diuji",tone:"pending",count:pending??0},
  ]:(["hold","repair","review","retest"] as const).map(status=>({
    label:statusLabels[status],count:examples.filter(row=>row.status===status).length,tone:status==="hold"?"warning":undefined,
  }));
  return <>
    <WorkspaceMetrics label={simulator} items={[
      {label:"Run PASS",value:data?.passed,tone:"positive"},
      {label:"Run TEST_NG",value:data?.failed,tone:"negative"},
      {label:"Sedang diuji",value:pending},
      {label:"Scan ditolak",value:data?.refused,tone:"warning"},
    ]}/>
    <div className="module-workspace-split module-workspace-wide-first">
    {rows?.length ? <WorkspacePanel title="Unit NG" source={simulator} actions={<a className="text-action" href={"#"+ngPath}>{t("Tinjau unit NG")}</a>}>
      <WorkspaceTable headers={["Barcode unit","Work order","Model meter","Status"]} caption="Unit NG" rows={rows.slice(0,10)} empty="Tidak ada unit TEST_NG pada 100 unit terakhir."
        render={row=><tr key={row.barcode}>
          <th scope="row"><a className="text-action" href={traceUrl(row.barcode)}>{row.barcode}</a></th><td>{row.wo}</td><td>{row.model}</td><td><span className="status TEST_NG">{t("TEST_NG")}</span></td>
        </tr>}/>
    </WorkspacePanel>:<WorkspacePanel title="Antrean perbaikan contoh" source={sample} actions={<a className="text-action" href={ngExampleUrl(ngPath)}>{t("Contoh alur NG & Perbaikan")}</a>}>
      <WorkspaceTable headers={["Barcode unit","Work order","Station","Status"]} caption="Antrean perbaikan contoh" rows={examples} empty="Tidak ada antrean contoh pada pilihan ini." render={row=><tr key={row.barcode}>
        <th scope="row"><a className="text-action" href={ngExampleUrl(repairReviewPath,row.barcode)}>{row.barcode}</a></th><td>{row.wo}</td><td>{row.station}</td>
        <td><span className="status">{t(statusLabels[row.status])}</span></td>
      </tr>}/>
    </WorkspacePanel>}
    <WorkspaceBreakdown title={data?.runs?"Hasil pengujian":"Kasus perbaikan per status"} source={data?.runs?simulator:sample}
      empty="Tidak ada antrean contoh pada pilihan ini." items={distribution}/>
    </div>
  </>;
}


function EngineeringOverview() {
  const {t,number}=useI18n();
  const models=usePlanningData<MeterType[]>("meter-types");
  const [saved,setSaved]=useState<Profile[]>();
  const [error,setError]=useState<string>();
  useEffect(()=>{
    let active=true;
    readRevisions().then(data=>{if(active)setSaved(data);}).catch(()=>{if(active)setError("Data konfigurasi lokal belum dapat dibaca.");});
    return ()=>{active=false;};
  },[]);
  const configSections=["alur","resep","station"] as const;
  const latest=saved && configSections.flatMap(section=>latestProfiles(saved,section));
  const headers=["Nama profil","Model atau station","Konfigurasi Uji","Revisi"];
  return <>
    <EngineeringStart/>
    <WorkspaceMetrics items={[
      {label:"Model terdaftar",value:models.data?.length},
      {label:"Model STS",value:models.data?.filter(model=>model.profile==="STS").length},
      {label:"Model non-STS",value:models.data?.filter(model=>model.profile==="NON_STS").length},
      {label:"Revisi konfigurasi",value:latest?.length},
    ]}/>
    <div className="module-workspace-split module-workspace-wide-first">
    <WorkspacePanel title="Ringkasan Engineering" source={simulator} actions={<a className="text-action" href={"#"+meterPath}>{t("Model meter")}</a>}>
      <WorkspaceTable headers={["Kode tipe","Nama model","Jumlah fase","Profil serial","Rating pelat nama","Rute & kontrol"]} caption="Model terdaftar" rows={models.data?.slice(0,8)} error={models.error} empty="Belum ada model terdaftar." render={row=><tr key={row.code}>
        <th scope="row"><a className="text-action" href={meterSpecUrl(row.code)}>{row.code}</a></th>
        <td>{row.model}</td><td>{number(row.phases)}</td><td>{profileName(row.profile)}</td><td>{t(row.ratings?"Rating tercatat":"Rating listrik belum tercatat")}</td>
        <td><a className="text-action" href={meterRouteEditorUrl(row.model)}>{t("Atur rute")}</a></td>
      </tr>}/>
    </WorkspacePanel>
    <WorkspaceBreakdown title="Profil konfigurasi per jenis" source={latest?.length===0?"Contoh PIMS":"Draf lokal"} error={error}
      empty="Belum ada profil tersimpan." items={latest && configSections.map(section=>({
        label:sections[section],count:latest.length?latest.filter(row=>row.section===section).length:Number(section==="alur"),
      }))}/>
    </div>
    <WorkspacePanel title="Revisi konfigurasi" source={latest?.length===0?"Contoh PIMS":"Draf lokal"} actions={<a className="text-action" href="#engineering/parameters/release">{t("Rilis konfigurasi")}</a>}>
      {latest?.length===0?<Grid headers={headers}><tr><th scope="row"><a className="text-action" href="#product-model/technics?contoh=1">{referenceName}</a></th>
        <td>{referenceModel}</td><td>{t(sections.alur)}</td><td>{t("Contoh PIMS")}</td></tr></Grid>:
        <WorkspaceTable headers={headers} caption="Revisi konfigurasi" rows={latest?.slice(0,12)} error={error} empty="Belum ada profil tersimpan." render={row=><tr key={row.id}>
          <th scope="row">{row.section==="alur"?<a className="text-action" href={"#product-model/technics?"+new URLSearchParams({plan:row.id,revision:String(row.revision)})}>{row.name}</a>:row.name}</th>
          <td>{row.owner}</td><td><a className="text-action" href={"#set-parameter/"+row.section}>{t(sections[row.section])}</a></td><td>R{number(row.revision)}</td>
        </tr>}/>}
    </WorkspacePanel>
  </>;
}

function AccountsOverview() {
  const {t}=useI18n();
  const [platform,setPlatform]=useState<Platform|"">("");
  const accounts=readAdministration().accounts;
  const rows=accounts.filter(account=>!platform||account.platform===platform);
  return <>
  <WorkspaceMetrics items={[
    ...platforms.map(value=>({label:value,value:accounts.filter(account=>account.platform===value).length})),
    {label:"Akses aktif",value:accounts.filter(account=>account.active).length,tone:"positive"},
  ]}/>
  <div className="module-workspace-split module-workspace-wide-first">
  <WorkspacePanel title="Daftar akses aplikasi" source="Simulasi UI">
    <div className="workspace-fields fields"><label>{t("Aplikasi")}<select value={platform} onChange={event=>setPlatform(event.target.value as Platform|"")}>
      <option value="">{t("Semua aplikasi")}</option>{platforms.map(value=><option key={value} value={value}>{t(value)}</option>)}
    </select></label></div>
    <WorkspaceTable headers={["Nama dan identitas","Aplikasi","Sumber","Peran","Cakupan","Status"]} caption="Daftar akses aplikasi" rows={rows} empty="Belum ada akses pada aplikasi ini." render={row=><tr key={[row.platform,row.id,row.scope].join("/")}>
      <th scope="row"><a className="text-action" href={"#"+platformPaths[row.platform]+"?"+new URLSearchParams({account:row.id,scope:row.scope})}>{row.name}</a><span className="meta block">{row.id}</span></th>
      <td>{t(row.platform)}</td><td>{t(row.source)}</td><td>{t(row.role)}</td><td>{t(row.scope)}</td>
      <td><span className={row.active?"status PASS":"status"}>{t(row.active?"Aktif":"Nonaktif")}</span></td>
    </tr>}/>
  </WorkspacePanel>
  <WorkspaceBreakdown title="Status akses aplikasi" source="Simulasi UI" empty="Belum ada akses pada aplikasi ini."
    items={[{label:"Aktif",count:rows.filter(row=>row.active).length,tone:"positive"},
      {label:"Nonaktif",count:rows.filter(row=>!row.active).length,tone:"pending"}]}/>
  </div>
  </>;
}

function ProductionOverview() {
  const requests=usePlanningData<MaterialRelease[]>("material-releases");
  return <><ProductionOutput/><MrQueue receiving requests={requests}/><ProductionFlow/></>;
}

function ReportsOverview() {
  const {t}=useI18n();
  return <>
    <ProductionReport/>
    <WorkspacePanel title="Log aktivitas terbaru" source={sample} actions={<a className="text-action" href={"#"+activityLogPath}>{t("Buka log aktivitas")}</a>}>
      <ActivityTable rows={readAdministration().activity.slice(0,6)}/>
    </WorkspacePanel>
  </>;
}

export function ModuleOverview({module,data}:{module:string;data?:Overview}) {
  return <div className="module-workspace">
    {module==="planning" && <PlanningOverview/>}
    {module==="warehouse" && <WarehouseOverview/>}
    {module==="production" && <ProductionOverview/>}
    {module==="quality" && <QualityOverview data={data}/>}
    {module==="engineering" && <EngineeringOverview/>}
    {module==="reports" && <ReportsOverview/>}
    {module==="accounts" && <AccountsOverview/>}
  </div>;
}
