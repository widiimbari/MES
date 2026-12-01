import {meterSpecUrl} from "./orders/planning";
import { orderUrl, traceUrl, type Unit, type Overview } from "./data";
import {useI18n} from "./i18n/Language";
import {Grid} from "./components/table/Grid";
import { Icon } from "./Icon";
import { BarcodeLookup } from "./Trace";
import { UnitList } from "./Units";

export function Dashboard({ data, loading }: { data?: Overview; loading:boolean }) {
  const {t,number}=useI18n();
  const metrics = [
    { label: "Unit terdaftar", value: data?.registered, icon: "units" },
    { label: "Run dimulai", value: data?.runs, icon: "runs" },
    { label: "Lulus uji", value: data?.passed, icon: "pass" },
    { label: "Produk NG", value: data?.failed, icon: "fail" },
  ] as const;
  const groups = [
    { label: "PASS", count: data?.passed, tone: "pass" },
    { label: "TEST_NG", count: data?.failed, tone: "fail" },
    { label: "Sedang diuji", count: data && data.runs - data.passed - data.failed, tone: "pending" },
  ];
  return <>
    <section className="metrics" aria-label={t("Ringkasan produksi")}>{metrics.map(m =>
      <div className="metric" key={m.label}><div><span>{m.icon==="fail" ? <a className="text-action" href="#quality/ng">{t(m.label)}</a> : t(m.label)}</span><Icon name={m.icon}/></div><strong>{m.value === undefined ? "—" : number(m.value)}</strong></div>
    )}</section>
    <div className="dashboard-grid">
      <section className="panel distribution">
        <div className="panel-heading"><h2>{t("Distribusi hasil uji")}</h2><span className="meta">{t("Seluruh run")}</span></div>
        <div className="distribution-value"><strong>{data ? number(data.runs) : "—"}</strong><span>{t("run dimulai")}</span></div>
        <div className="bar" aria-hidden="true">{groups.map(g => (g.count ?? 0) > 0 &&
          <span key={g.tone} className={g.tone} style={{ flex: g.count }}/>)}</div>
        <ul className="legend">{groups.map(g => <li key={g.tone}><i className={g.tone} aria-hidden="true"/>{t(g.label)}<b>{g.count === undefined ? "—" : number(g.count)}</b></li>)}</ul>
        <div className="admission"><span>{t("Scan ditolak sebelum uji")}</span><b>{data ? number(data.refused) : "—"}</b></div>
      </section>
      <section className="panel quick-trace"><div className="panel-heading"><h2>{t("Telusuri unit")}</h2><Icon name="scan" size={23}/></div>
        <BarcodeLookup onSearch={code => { window.location.hash = traceUrl(code); }}/>
      </section>
    </div>
    <UnitList units={data?.units} compact loading={loading}/>
  </>;
}

export function ProcessReport({units,loading}:{units?:Unit[];loading:boolean}) {
  const {t,number}=useI18n();
  const orders=new Map<string,{model:string;type?:string;barcode:string;total:number;pass:number;ng:number;waiting:number}>();
  for(const unit of units || []) {
    const tally=orders.get(unit.wo) || {model:unit.model,type:unit.meter_type,barcode:unit.barcode,total:0,pass:0,ng:0,waiting:0};
    tally.total++;
    if(unit.outcome==="PASS")tally.pass++;
    else if(unit.outcome==="TEST_NG")tally.ng++;
    else tally.waiting++;
    orders.set(unit.wo,tally);
  }
  return <section className="panel"><h2>{t("Hasil uji STATUS_READY per WO")}</h2><p className="meta">{t("Berdasarkan 100 unit terakhir di simulator. Setiap barcode dihitung satu kali.")}</p>
    {orders.size || loading ? <Grid headers={["Work order","Model meter","Unit","PASS","NG","Menunggu hasil"]} caption="Hasil uji STATUS_READY per WO" loading={loading && !units}>
      {[...orders].map(([wo,r])=><tr key={wo}><td><a className="text-action" href={orderUrl(wo,r.barcode)}>{wo}</a></td><td>{r.type?<a className="text-action" href={meterSpecUrl(r.type)}>{r.model} · {r.type}</a>:r.model}</td>
      <td>{number(r.total)}</td><td>{number(r.pass)}</td><td>{r.ng ? <a className="text-action" aria-label={t("Lihat unit NG {wo}",{wo})} href={"#quality/ng?"+new URLSearchParams({wo})}>{number(r.ng)}</a> : 0}</td><td>{number(r.waiting)}</td></tr>)}</Grid>
    : <p className="empty" role="status">{t(units?"Belum ada unit terdaftar.":"Data unit belum tersedia.")}</p>}</section>;
}

