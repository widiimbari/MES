import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { MeterCatalog } from "./orders/MeterCatalog";
import { PlanningExample } from "./orders/PlanningExample";
import { CreateOrder } from "./orders/PlanningForms";
import { MaterialDesk } from "./orders/MaterialDesk";
import { WarehouseExample } from "./orders/WarehouseExample";
import { NgExample } from "./workflows/NgExample";
import { OwnerScenario } from "./workflows/OwnerScenario";
import { demoStage, demoUrl, stages as demoStages } from "./workflows/scenarioRun";
import { accessPath, activityLogPath, ngPath, oqcPath, productionReceiptPath, rawMaterialPath, receiptsPath, repairReviewPath } from "./factoryModules";
import { Dashboard, ProcessReport } from "./Dashboard";
import { PlantDashboard } from "./workflows/PlantDashboard";
import {DatabaseWorkspace} from "./workflows/DatabaseWorkspace";
import {simulator} from "./portalMode";
import { PortalLanguage, useI18n } from "./i18n/Language";
import { traceUrl, orderUrl, ngExampleUrl, rawExampleUrl, readRoute, request, type Overview } from "./data";
import { Icon } from "./Icon";
import { BarcodeLookup, Trace } from "./Trace";
import { UnitList } from "./Units";
import { Parameters } from "./Parameters";
import { sections } from "./parameters/catalog";
import { ProcessWorkspace } from "./ProcessWorkspace";
import { FactoryDirectory, ModuleIcon, PortalBreadcrumb, PortalNavigation, navigationContext } from "./PortalNavigation";
import "./fonts.css";
import "./portal.css";
import "./factory.css";
import "./themes.css";
import "./workflows/workflows.css";
import "./components/table/table.css";
import "./forms.css";
import "./motion.css";

const overviewActions:Record<string,{href:string;label:string;icon:ComponentProps<typeof Icon>["name"]}>={
  planning:{href:"#planning/work-orders/create",label:"Buat WO",icon:"plus"},
  warehouse:{href:"#"+receiptsPath,label:"Incoming & IQC",icon:"warehouse"},
  production:{href:"#"+productionReceiptPath,label:"Penerimaan produksi",icon:"units"},
  quality:{href:"#"+oqcPath,label:"Buka antrean OQC",icon:"quality"},
  engineering:{href:"#product-model",label:"Buka rute model",icon:"arrow"},
  reports:{href:"#"+activityLogPath,label:"Log aktivitas",icon:"clock"},
  accounts:{href:"#"+accessPath,label:"Peran & Izin",icon:"quality"},
};
const heroDescriptions:Record<string,string>={
  beranda:"Pantau target, output, dan mutu pabrik dalam satu tampilan.",
  ringkasan:simulator?"Periksa jumlah unit, hasil uji, dan pemindaian dari simulator.":"Pantau target, output, dan mutu pabrik dalam satu tampilan.",
  planning:"Kelola work order, jadwal lini, dan permintaan material harian.",
  warehouse:"Pantau penerimaan material, stok, dan kesiapan barang jadi.",
  production:"Pantau output lini dan lanjutkan pekerjaan dari serah terima hingga pengujian.",
  quality:"Prioritaskan inspeksi, unit gagal uji, dan verifikasi perbaikan.",
  engineering:"Pilih model untuk menyusun rute proses, lalu periksa rute yang digunakan work order.",
  reports:"Telusuri capaian work order, hasil pengujian, dan riwayat aktivitas.",
  accounts:"Kelola akses Web, Desktop, dan Android sesuai tanggung jawab pengguna.",
};

function App() {
  const {t}=useI18n();
  const [route, setRoute] = useState(readRoute);
  const [data, setData] = useState<Overview>();
  const [connection, setConnection] = useState<"loading" | "online" | "offline">("loading");
  const [reload, setReload] = useState(0);
  const main = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const lastRoute = useRef(route);
  const [entry,setEntry] = useState("a");
  const ownerStage=simulator && route.ownerDemo ? demoStage(route.screen, route.ownerPhase) : undefined;

  useEffect(() => {
    function navigate() { setRoute(readRoute()); }
    window.addEventListener("hashchange", navigate);
    return () => window.removeEventListener("hashchange", navigate);
  }, []);

  useLayoutEffect(() => {
    if(lastRoute.current===route)return;
    lastRoute.current=route;
    setEntry(previous => previous==="a" ? "b" : "a");
    if(!route.registering)heading.current?.focus({preventScroll:true});
    window.scrollTo(0,0);
  },[route]);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const next = simulator ? await request<Overview>("overview", {signal:controller.signal}) : undefined;
        if(!simulator)await request("database-status", {signal:controller.signal});
        if (!controller.signal.aborted) {
          setData(next);
          setConnection("online");
        }
      } catch {
        if (!controller.signal.aborted) setConnection("offline");
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(poll, simulator?5000:30000);
      }
    }
    poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [reload]);

  const active=navigationContext(route);
  const overviewAction=!active.area && !active.page ? overviewActions[route.screen] : undefined;
  const heroDescription=ownerStage?undefined:route.screen==="ringkasan"?heroDescriptions.ringkasan:
    route.page==="home" || overviewAction?heroDescriptions[active.module.path]:undefined;
  const title=ownerStage ? demoStages[ownerStage].label : route.page==="planningExample" ? "Contoh alur Planning" : route.page==="overview" ? "Ringkasan produksi" : route.page==="trace" ? "Telusuri unit"
    : simulator && route.page==="parameters" ? "Set Parameter" : route.page==="modelRoute" ? "Revisi rute model" : active.page?.label || active.area?.label || active.module.label;
  const workspace={openFunction:route.openFunction,wo:route.wo,barcode:route.barcode,example:route.example,routeId:route.routeId,revision:route.revision,step:route.step,units:data?.units};
  useEffect(() => { document.title = (simulator && route.page === "parameters" ? t(sections[route.section]) + " · " : "") + t(title) + " · Hexing MES"; }, [t,title,route.page,route.section]);

  return <div className="factory-shell">
    <a className="skip" href="#main-content" onClick={e => { e.preventDefault(); main.current?.focus(); }}>{t("Langsung ke konten")}</a>
    <PortalNavigation location={active} connection={connection} wo={route.wo} mr={route.mr} barcode={route.barcode} rawExample={simulator&&route.rawExample} ngExample={simulator&&route.ngExample} ownerDemo={!!ownerStage}/>
    <div className="workspace">
      <main id="main-content" className={route.page==="home"?"plant-main":undefined} data-page-entry={entry} ref={main} tabIndex={-1}>
        <div className={"factory-page-heading"+(heroDescription?" factory-hero":"")}>
        <PortalBreadcrumb location={active}/>
        <div className="page-title">
          <div className="factory-title-name">
            <span className="factory-title-icon"><ModuleIcon path={active.module.path} size={22}/></span>
            <div>
              <h1 key={ownerStage??route.screen} ref={heading} tabIndex={-1}>{t(title)}</h1>
              {heroDescription && <p className="factory-hero-description">{t(heroDescription)}</p>}
            </div>
          </div>
          {!ownerStage && <>
          {simulator && !route.rawExample && active.area?.path===rawMaterialPath && <a className="text-action" href={rawExampleUrl(receiptsPath)}>{t("Contoh alur bahan baku")}</a>}
          {simulator && !route.ngExample && [ngPath,repairReviewPath].includes(route.screen) && <a className="secondary" href={ngExampleUrl(ngPath)}>{t("Contoh alur NG & Perbaikan")}</a>}
          {overviewAction && route.screen!=="engineering" && <a className="primary" href={overviewAction.href}><Icon name={overviewAction.icon} size={16}/>{t(overviewAction.label)}</a>}
          {simulator && route.page==="home" && <a className="primary" href={demoUrl("incoming")}>{t("Coba alur end-to-end")}<Icon name="arrow" size={16}/></a>}
          {route.page==="overview" && <a className="primary" href="#planning/work-orders/create"><Icon name="plus" size={16}/>{t("Buat WO")}</a>}
          </>}</div>
        </div>
        {(!simulator||route.page==="productMaster"||route.page==="workOrderDrafts"||route.page==="workOrderAttributes") ? <DatabaseWorkspace key={route.screen+"?"+window.location.hash.split("?")[1]} route={route}/> : ownerStage ? <OwnerScenario stage={ownerStage} barcode={route.barcode}/> : <>
        {route.page!=="home" && !route.rawExample && !route.ngExample && connection === "offline" && <div className="alert connection-alert" role="alert"><span>{t(data ? "API terputus. Angka yang tampil adalah data terakhir." : "API belum terhubung. Data produksi belum tersedia.")}</span>
          <button onClick={() => setReload(n => n + 1)}>{t("Coba lagi")}</button></div>}
        {route.page==="meterTypes" && <MeterCatalog/>}
        {route.page==="planningExample" && <PlanningExample/>}
        {route.page==="createOrder" && <CreateOrder key={route.typeCode} initialType={route.typeCode}/>}
        {route.page==="dailyMr" && <MaterialDesk key={route.wo} mode="planning" wo={route.wo} selectedMr={route.mr}/>}
        {route.ngExample && <NgExample screen={route.screen} barcode={route.barcode}/>}
        {route.page === "directory" && !route.ngExample && (route.rawExample ? <WarehouseExample screen={route.screen}/> : <FactoryDirectory location={active} wo={route.wo} barcode={route.barcode} mr={route.mr} data={data} incomingQueue={route.incomingQueue}/>)}
        {route.page === "home" && <PlantDashboard/>}
        {route.page === "overview" && <Dashboard data={data} loading={connection==="loading"}/>}
        {route.page === "orders" && <>
          {route.registering && <section className="panel workflow-panel"><h2>{t("Periksa identitas dari Planning")}</h2>
            {route.wo && <p className="meta">WO <a className="text-action" href={orderUrl(route.wo)}>{route.wo}</a></p>}
            <p className="meta">{t("Barcode dan serial dialokasikan saat PPIC membuat WO.")}</p>
            <BarcodeLookup barcode={route.barcode} onSearch={code=>{window.location.hash=traceUrl(code);}}/>
            <div className="form-actions"><a className="secondary" href="#work-order">{t("Daftar WO di Planning")}</a></div>
          </section>}
          {!route.registering && <ProcessWorkspace key={JSON.stringify(route)} view={route.orderTechnics ? "order":"orders"} {...workspace}/>}
          {!route.orderTechnics && !route.registering && <UnitList units={data?.units} loading={connection==="loading"}/>}
        </>}
        {(route.page==="models" || route.page==="process" || route.page==="function" || route.page==="modelRoute") &&
          <ProcessWorkspace key={JSON.stringify(route)} view={route.page} {...workspace}/>}
        {route.page==="reportProcess" && <ProcessReport units={data?.units} loading={connection==="loading"}/>}
        {route.page==="ng" && !route.ngExample && <>{route.wo && <div className="param-tools"><b>{route.wo}</b><a className="text-action" href="#report/process">{t("Kembali ke hasil per WO")}</a></div>}<p className="meta">{t("Unit dengan hasil TEST_NG pada 100 unit terakhir.")}</p><UnitList ng units={data?.units.filter(u=>u.outcome==="TEST_NG" && (!route.wo || u.wo===route.wo))} loading={connection==="loading"}/></>}
        {route.page === "trace" && <Trace key={route.barcode} barcode={route.barcode}/>}
        {route.page === "parameters" && <>{route.wo && <a className="text-action" href={orderUrl(route.wo,route.barcode)}>{t("Kembali ke rute WO · {wo}",{wo:route.wo})}</a>}
          <Parameters key={route.section+route.model} section={route.section} model={route.model}/></>}
        </>}
      </main>
    </div>
  </div>;
}

createRoot(document.getElementById("root")!).render(<PortalLanguage><App/></PortalLanguage>);

