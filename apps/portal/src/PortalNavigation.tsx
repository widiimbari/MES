import { StockWorkspace, Transactions } from "./orders/RawMaterials";
import { Incoming, Suppliers } from "./orders/Incoming";
import { MaterialDesk } from "./orders/MaterialDesk";
import { Icon } from "./Icon";
import {useEffect, useRef, useState, type ComponentProps} from "react";
import { ThemePicker } from "./Theme";
import { LanguagePicker, useI18n } from "./i18n/Language";
import { AccessReview } from "./workflows/AccessReview";
import { AccountManagement, PermissionMatrix } from "./workflows/AccountManagement";
import { ActivityLog, ProductionReport } from "./workflows/Reports";
import { Notifications } from "./workflows/Notifications";
import { ReleaseConfiguration } from "./workflows/ReleaseConfiguration";
import { PilotStation } from "./workflows/PilotStation";
import { AutoLine } from "./workflows/AutoLine";
import { demoStage, demoUrl } from "./workflows/scenarioRun";
import { ProductionMaterialLoss, ProductionStart } from "./workflows/ProductionFlow";
import { ModuleOverview } from "./workflows/ModuleOverview";
import { UnitReview } from "./workflows/UnitReview";
import { FinishedGoodsPlacement } from "./workflows/FinishedGoodsAllocation";
import { FinishedGoodsDelivery, PackingListWorkspace } from "./workflows/FinishedGoods";
import { WarehouseExample } from "./orders/WarehouseExample";
import { NgExample } from "./workflows/NgExample";
import { FinishedGoodsRegister, JimatekRegister, ProductionSchedule, SpkluRegister, WarehouseLayout } from "./workflows/PlanningWarehouse";
import { BarcodeMapping, LaserWorkspace, LineInventory } from "./workflows/ProductionTools";
import { OutgoingInspection, PimsArchive, ProcessInspection, QualityYield, UstWorkspace } from "./workflows/QualityTools";
import { materialRouteUrl, ngExampleUrl, orderUrl, rawExampleUrl, type Overview, type readRoute } from "./data";
import { dailyPath } from "./orders/planning";
import { accessPath, accountAndroidPath, accountDesktopPath, accountWebPath, activityLogPath, autoLinePath, productionReportPath, releaseConfigPath, engineeringOrderPath, testStationPath, repairReviewPath, packingListPath, deliveriesPath, finishedProductsPath, findLocation, homePath, lineLossPath, materialReleasePath, modules, ngPath, productionOverviewPath, productionReceiptPath, productionStartPath, qualityRepairPath, rawMaterialPath, receiptsPath, repairStationPath, ustQualityPath, type Action, type FactoryPage } from "./factoryModules";

export function navigationContext(route:ReturnType<typeof readRoute>) {
  const screen=route.page==="planningExample" ? "planning/work-orders" : route.page==="overview" ? "ringkasan" : route.page==="modelRoute" ? "product-model"
    : route.page==="parameters" ? "set-parameter/"+route.section : route.screen;
  return findLocation(screen) ?? findLocation("ringkasan")!;
}
type Location = ReturnType<typeof navigationContext>;

const demoEntries = { planning: "wo", warehouse: "incoming", production: "receipt", quality: "ng", reports: "report" } as const;
const moduleIcons:Record<string,ComponentProps<typeof Icon>["name"]>={
  [homePath]:"overview", planning:"orders", warehouse:"warehouse", production:"runs",
  quality:"quality", engineering:"settings", reports:"report", accounts:"user",
};

export function ModuleIcon({path,size=19}:{path:string;size?:number}) {
  return <Icon name={moduleIcons[path]??"overview"} size={size}/>;
}

function SectionNavigation({location,pageHref}:{location:Location;pageHref:(path:string)=>string}) {
  const {module,area,page}=location;
  const {t}=useI18n();
  const [open,setOpen]=useState<string>();
  const rail=useRef<HTMLElement>(null);
  function closeAndFocus() {
    rail.current?.querySelector<HTMLButtonElement>('button[aria-expanded="true"]')?.focus();
    setOpen(undefined);
  }
  useEffect(()=>{
    if(!open)return;
    function dismiss(event:PointerEvent) {
      if(event.target instanceof Node && !rail.current?.contains(event.target))setOpen(undefined);
    }
    function navigate(){setOpen(undefined);}
    document.addEventListener("pointerdown",dismiss);
    window.addEventListener("hashchange",navigate);
    return ()=>{
      document.removeEventListener("pointerdown",dismiss);
      window.removeEventListener("hashchange",navigate);
    };
  },[open]);
  return <nav className="factory-areas" ref={rail} aria-label={t("Bagian {name}",{name:t(module.label)})}
    onBlur={event=>{
      if(event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget))setOpen(undefined);
    }}
    onKeyDown={event=>{
      if(event.key==="Escape" && open){
        event.preventDefault();
        closeAndFocus();
      }
    }}>
    <ul className="factory-area-list">
      <li><a className="factory-section" href={"#"+module.path} aria-current={!area?"page":undefined} onClick={()=>setOpen(undefined)}>{t("Ikhtisar")}</a></li>
      {module.areas.map(section=>{
        const selected=section===area;
        if(section.pages.length<=1)return <li key={section.path}>
          <a className="factory-section" href={pageHref(section.startPage??section.pages[0]?.path??section.path)}
            aria-current={selected?"page":undefined} onClick={()=>setOpen(undefined)}>{t(section.label)}</a>
        </li>;
        const shown=open===section.path;
        const menuId="pages-"+section.path.replaceAll("/","-");
        return <li key={section.path} className="factory-area">
          <button type="button" className="factory-section" aria-current={selected?"location":undefined}
            aria-expanded={shown} aria-controls={menuId} onClick={()=>setOpen(shown?undefined:section.path)}>
            {t(section.label)}<Icon name="chevron" size={15}/>
          </button>
          <ul className="factory-page-menu" id={menuId} hidden={!shown} aria-label={t("Halaman {name}",{name:t(section.label)})}>
            {section.pages.map(item=>{
              const href=pageHref(item.path);
              return <li key={item.path}>
                <a href={href} aria-current={item===page?"page":undefined} onClick={()=>{
                  if(href===window.location.hash)closeAndFocus();
                  else setOpen(undefined);
                }}>{t(item.label)}{item===page && <Icon name="pass" size={15}/>}</a>
              </li>;
            })}
          </ul>
        </li>;
      })}
    </ul>
  </nav>;
}

function PortalToolbar({connection}:{connection:"online"|"offline"|"loading"}) {
  const {t}=useI18n();
  const [open,setOpen]=useState<"notifications"|"account"|null>(null);
  const toolbar=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(!open)return;
    function dismiss(event:PointerEvent) {
      if(event.target instanceof Node && !toolbar.current?.contains(event.target))setOpen(null);
    }
    function navigate(){setOpen(null);}
    document.addEventListener("pointerdown",dismiss);
    window.addEventListener("hashchange",navigate);
    return ()=>{
      document.removeEventListener("pointerdown",dismiss);
      window.removeEventListener("hashchange",navigate);
    };
  },[open]);
  return <div className="factory-end">
    <div className="factory-state" role="status">
      <i className={connection} aria-hidden="true"/>
      <span>{t(connection==="online"?"API terhubung":connection==="offline"?"API terputus":"Menghubungkan…")}</span>
    </div>
    <div className="toolbar" ref={toolbar} onBlur={event=>{
      if(event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget))setOpen(null);
    }} onKeyDown={event=>{
      if(event.key!=="Escape" || !open)return;
      event.preventDefault();
      event.currentTarget.querySelector<HTMLButtonElement>('button[aria-expanded="true"]')?.focus();
      setOpen(null);
    }}>
      <div className="toolbar-preferences" aria-label={t("Preferensi tampilan")} role="group" onFocus={()=>setOpen(null)}>
        <LanguagePicker/><ThemePicker/>
      </div>
      <Notifications open={open==="notifications"} onOpenChange={shown=>setOpen(shown?"notifications":null)}/>
      <button className="toolbar-button account-toggle" type="button" aria-label={t("Menu akun")}
        aria-expanded={open==="account"} aria-controls="mes-profile" onClick={()=>setOpen(open==="account"?null:"account")}>
        <span className="account-avatar" aria-hidden="true"><Icon name="user" size={17}/></span>
        <span className="account-toggle-name">{t("Sesi lokal")}</span><Icon name="chevron" size={14}/>
      </button>
      <section id="mes-profile" className="toolbar-panel portal-profile" aria-label={t("Menu akun")} hidden={open!=="account"}>
        <div className="portal-profile-person">
          <span className="account-avatar" aria-hidden="true"><Icon name="user" size={17}/></span>
          <div><h2>{t("Sesi lokal")}</h2></div>
        </div>
        <div className="portal-profile-links">
          <a href={"#"+accountWebPath} onClick={()=>setOpen(null)}><Icon name="user" size={17}/>{t("Manajemen Akun")}</a>
          <a href={"#"+accountWebPath+"?tab=rules"} onClick={()=>setOpen(null)}><Icon name="settings" size={17}/>{t("Aturan notifikasi")}</a>
          <a href={"#"+accessPath} onClick={()=>setOpen(null)}><Icon name="pass" size={17}/>{t("Peran & Izin")}</a>
          <a href={"#"+activityLogPath} onClick={()=>setOpen(null)}><Icon name="clock" size={17}/>{t("Log aktivitas")}</a>
          <button type="button" onClick={()=>{setOpen(null);document.getElementById("mes-language")?.focus();}}><Icon name="settings" size={17}/>{t("Preferensi tampilan")}</button>
        </div>
      </section>
    </div>
  </div>;
}

export function PortalNavigation({location,connection,wo,mr,barcode,rawExample,ngExample,ownerDemo}:{
  location:Location;connection:"online"|"offline"|"loading";wo:string;mr:string;barcode:string;rawExample:boolean;ngExample:boolean;ownerDemo?:boolean;
}) {
  const {module}=location;
  const {t}=useI18n();
  function moduleHref(path:string) {
    const entry=demoEntries[path as keyof typeof demoEntries];
    return ownerDemo && entry ? demoUrl(entry) : "#"+path;
  }
  function pageHref(path:string) {
    if(ownerDemo) {
      const area=findLocation(path)?.area;
      const screen=area?.path===path ? area.startPage : path;
      const stage=demoStage(screen??path) ?? (area?.path===path ? area.pages.map(item=>demoStage(item.path)).find(Boolean) : undefined);
      if(stage)return demoUrl(stage,stage==="trace"?barcode:undefined);
    }
    if(ngExample && [ngPath,qualityRepairPath,repairReviewPath,repairStationPath].includes(path))return ngExampleUrl(path,[repairReviewPath,repairStationPath].includes(path)?barcode:"");
    if(rawExample && (path===rawMaterialPath || path.startsWith(rawMaterialPath+"/")))return rawExampleUrl(path);
    if(wo && path==="work-order/technics")return orderUrl(wo,barcode);
    if(wo && path===engineeringOrderPath)return materialRouteUrl(path,{wo,barcode});
    if(wo && [productionReceiptPath,productionStartPath,materialReleasePath].includes(path))return materialRouteUrl(path,{wo,mr,barcode});
    if(wo && path==="work-order/baru")return materialRouteUrl(path,{wo,barcode});
    if(wo && path===dailyPath) {
      const query=new URLSearchParams({wo});
      if(barcode)query.set("barcode",barcode);
      return "#"+path+"?"+query;
    }
    return "#"+path;
  }
  return <>
    <header className="factory-bar">
      <div className="factory-utility">
        <a href={"#"+homePath} className="factory-brand" aria-label={t("Hexing MES · Beranda")} aria-current={module.path===homePath?"page":undefined}>
          <span className="factory-brand-mark" aria-hidden="true">HX</span><span className="factory-brand-name">Hexing MES</span>
        </a>
        <PortalToolbar connection={connection}/>
      </div>
      <nav className="factory-modules" aria-label={t("Modul utama")}>
        <a href={"#"+homePath} aria-current={module.path===homePath?"page":undefined}><ModuleIcon path={homePath} size={17}/>{t("Dashboard")}</a>
        {modules.map(m=><a key={m.path} href={moduleHref(m.path)} aria-current={m===module ? "location":undefined}>
          <ModuleIcon path={m.path} size={17}/>{t(m.label)}</a>)}
      </nav>
    </header>
    {module.areas.length>0 && <SectionNavigation key={module.path} location={location} pageHref={pageHref}/>}
  </>;
}

export function PortalBreadcrumb({location}:{location:Location}) {
  const {module,area,page}=location;
  const {t}=useI18n();
  if(!area)return null;
  return <nav className="factory-crumb" aria-label={t("Lokasi halaman")}><ol>
      <li><a href={"#"+module.path}>{t(module.label)}</a></li>
      {page && page.label!==area.label && <li><span aria-hidden="true">/</span>{t(area.label)}</li>}
      <li aria-current="page"><span aria-hidden="true">/</span>{t(page?.label??area.label)}</li>
  </ol></nav>;
}

function ActionLink({action}:{action:Action}) {
  const {t}=useI18n();
  return <a className="factory-action text-action" href={action.href}><span>{t(action.label)}</span><Icon name="arrow" size={15}/></a>;
}

function IncomingFlow() {
  const {t}=useI18n();
  return <section className="panel incoming-flow" aria-labelledby="incoming-flow-title">
    <h2 id="incoming-flow-title">{t("Tahapan penerimaan")}</h2>
    <ol>
      <li>
        <h3>{t("Registrasi kiriman")}</h3><code>DRAFT</code>
        <p>{t("Gudang mencatat nomor surat jalan, pemasok, material, dan jumlah pesanan. Nomor PO dan foto surat jalan bersifat opsional.")}</p>
      </li>
      <li>
        <h3>{t("Pemeriksaan jumlah")}</h3><code>QTY_CHECKED</code>
        <p>{t("Gudang menghitung jumlah fisik untuk setiap baris material, termasuk jika jumlahnya berbeda dari pesanan. Kiriman kemudian masuk antrean IQC.")}</p>
      </li>
      <li>
        <h3>{t("Pemeriksaan mutu")}</h3><code>COMPLETED</code>
        <p>{t("IQC membagi jumlah fisik setiap material menjadi diterima, ditahan, dan ditolak. Jumlah ketiganya harus sama dengan jumlah fisik. Jumlah sampel maksimal sebesar jumlah fisik.")}</p>
      </li>
    </ol>
    <p className="incoming-balance"><strong>{t("Dampak ke stok.")}</strong> {t("Saat IQC selesai, jumlah diterima menambah stok on-hand. Jumlah ditahan dan ditolak masuk ke saldo masing-masing.")}</p>
  </section>;
}

function PageLink({page}:{page:FactoryPage}) {
  const {t}=useI18n();
  return <a className="factory-page-link" aria-label={t(page.label)} href={"#"+page.path}><span><strong>{t(page.label)}</strong><small lang={t(page.description)===page.description?"id":undefined}>{t(page.description)}</small></span><Icon name="arrow" size={16}/></a>;
}
export function FactoryDirectory({location,wo,barcode,mr,data,incomingQueue}:{location:Location;wo:string;barcode:string;mr:string;data?:Overview;incomingQueue:boolean}) {
  const {module,area,page}=location;
  const {t}=useI18n();
  if(page) {
    const query=new URLSearchParams(window.location.hash.split("?")[1]);
    if(page.path===accessPath)return <><PermissionMatrix/><AccessReview/></>;
    const platform=page.path===accountWebPath?"Web":page.path===accountDesktopPath?"Desktop":page.path===accountAndroidPath?"Android":undefined;
    if(platform)return <AccountManagement key={page.path} platform={platform} path={page.path} selectedId={query.get("account")??""} selectedScope={query.get("scope")??""}/>;
    if(page.path===activityLogPath)return <ActivityLog/>;
    if(page.path===productionReportPath)return <ProductionReport/>;
    if(page.path===autoLinePath)return <AutoLine/>;
    if(page.path===productionStartPath)return <ProductionStart wo={wo} mr={mr} barcode={barcode}/>;
    if(page.path===lineLossPath)return <ProductionMaterialLoss/>;
    if(page.path===releaseConfigPath)return <ReleaseConfiguration/>;
    const packingCode=query.get("pl")??"";
    if(page.path==="planning/schedule/jobs")return <ProductionSchedule/>;
    if(page.path==="warehouse/raw-material/replacements")return <><WarehouseExample key={page.path} screen={page.path} embedded/>
      <ActionLink action={{label:"Stok lini produksi",href:"#production/execution/line-stock"}}/></>;
    if(page.path===finishedProductsPath)return query.has("penempatan")?<FinishedGoodsPlacement/>:<FinishedGoodsRegister/>;
    if(page.path==="warehouse/finished-goods/spklu")return <SpkluRegister/>;
    if(page.path==="warehouse/finished-goods/jimatek")return <JimatekRegister/>;
    if(page.path==="warehouse/layout/raw-material" || page.path==="warehouse/layout/finished-goods")return <WarehouseLayout finished={page.path.endsWith("/finished-goods")}/>;
    if(page.path==="production/execution/line-stock")return <LineInventory/>;
    if(page.path==="production/stations/laser")return <LaserWorkspace/>;
    if(page.path===repairStationPath)return <NgExample screen={page.path} barcode={barcode} embedded/>;
    if(page.path===repairReviewPath && !barcode)return <NgExample screen={page.path} barcode="" embedded/>;
    if(page.path==="quality/inspection/pqc")return <ProcessInspection/>;
    if(page.path==="quality/inspection/oqc")return <OutgoingInspection key={packingCode} packing={packingCode}/>;
    if(page.path===ustQualityPath)return <UstWorkspace key={packingCode} packing={packingCode}/>;
    if(page.path==="quality/inspection/pims")return <PimsArchive/>;
    if(page.path==="quality/reports/fpy" || page.path==="quality/reports/ppm")return <QualityYield key={page.path} ppm={page.path.endsWith("/ppm")}/>;
    const packingGate=page.path===packingListPath?<UnitReview key={barcode} initialBarcode={barcode} mode="packing"/>:null;
    const withOrder=wo && (page.path===materialReleasePath || page.path===productionReceiptPath);
    const mapping=page.path===productionReceiptPath && query.get("view")==="barcodes";
    function scoped(action:Action):Action {
      if(!withOrder)return action;
      const path=action.href.slice(1);
      return {...action,href:materialRouteUrl(path,{wo,barcode,mr:[materialReleasePath,productionReceiptPath].includes(path)?mr:""})};
    }
    const actions=page.actions?.map(scoped)??[];
    if(page.path===productionReceiptPath){
      const receipt=materialRouteUrl(productionReceiptPath,{wo,mr,barcode});
      actions.unshift({label:mapping?"Penerimaan produksi":"Pemetaan barcode ke MR",
        href:mapping?receipt:receipt+(receipt.includes("?")?"&":"?")+"view=barcodes"});
    }
    return <>{barcode && packingGate}
      {page.path===packingListPath && <PackingListWorkspace code={packingCode} create={query.has("buat")}/>}
      {page.path===deliveriesPath && <FinishedGoodsDelivery code={packingCode}/>}
      {page.path==="warehouse/raw-material/stock" && <StockWorkspace/>}
      {page.path==="warehouse/raw-material/suppliers" && <Suppliers/>}
      {page.path==="warehouse/raw-material/movements" && <Transactions/>}
      {page.path===receiptsPath && <Incoming qualityOnly={incomingQueue}/>}
      {mapping && <BarcodeMapping key={wo} initialWo={wo} initialMr={mr}/>}
      {!mapping && (page.path===materialReleasePath || page.path===productionReceiptPath) && <MaterialDesk key={page.path+wo+mr} mode={page.path===materialReleasePath?"warehouse":"production"} wo={wo} selectedMr={mr} barcode={barcode}/>}
      {Boolean(actions.length || withOrder) && <section className="factory-actions">
        {withOrder && <p className="wo-reference">{t("Work order")} <a className="text-action" href={orderUrl(wo,barcode)}>{wo}</a></p>}
        {actions.length>0 && <div>{actions.map(action=><ActionLink key={action.href} action={action}/>)}</div>}
      </section>}
      {page.path===receiptsPath && <IncomingFlow/>}
      {page.path===testStationPath && <PilotStation/>}
      {page.path===repairReviewPath && <UnitReview key={barcode} initialBarcode={barcode} mode="repair"/>}
      {!barcode && packingGate}
    </>;
  }
  if(area)return <section className="panel factory-page-list" aria-label={t("Halaman {name}",{name:t(area.label)})}>
    {area.pages.map(p=><PageLink key={p.path} page={p}/>)}</section>;
  return <ModuleOverview key={module.path} module={module.path} data={data}/>;
}

