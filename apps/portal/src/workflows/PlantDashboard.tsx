import {useEffect,useId,useState} from "react";
import {Icon} from "../Icon";
import {request} from "../data";
import {LoadStatus} from "../Feedback";
import {productionReportPath} from "../factoryModules";
import {useI18n} from "../i18n/Language";
import {Grid,defaultTableQuery} from "../components/table/Grid";
import "./plant-dashboard.css";

type Counts={target:number|null;finished:number;tested:number;passed:number;ng:number};
type WorkOrder=Counts & {wo:string;lines:string|null};
type Snapshot=Counts & {date:string;shifts:string[];items:WorkOrder[];total:number;pendingIssue:number;pendingReceipt:number;pendingQuality:number};

export function PlantDashboard() {
  const {t,number,percent}=useI18n();
  const id=useId();
  const [date,setDate]=useState(()=>new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Jakarta"}).format(new Date()));
  const [shift,setShift]=useState("*");
  const [grid,setGrid]=useState(defaultTableQuery);
  const [selection,setSelection]=useState("");
  const [retry,setRetry]=useState(0);
  const [response,setResponse]=useState<{key:string;data:Snapshot}>();
  const [failure,setFailure]=useState<{key:string;message:string}>();
  const params=new URLSearchParams({date,page:String(grid.page),page_size:String(grid.size),q:grid.search,column:String(grid.column),value:grid.value});
  if(shift!=="*")params.set("shift",shift.slice(1));
  const key=params.toString();
  useEffect(()=>{
    const controller=new AbortController();
    let timer:ReturnType<typeof setTimeout>;
    async function load(){
      try {
        const data=await request<Snapshot>("dashboard?"+key,{signal:controller.signal});
        if(!controller.signal.aborted){setResponse({key,data});setFailure(undefined);}
      } catch(e) {
        if(!controller.signal.aborted)setFailure({key,message:e instanceof TypeError?"Koneksi terputus. Ulangi pencarian.":(e as Error).message});
      } finally {
        if(!controller.signal.aborted)timer=setTimeout(load,30000);
      }
    }
    load();
    return ()=>{controller.abort();clearTimeout(timer);};
  },[key,retry]);
  const data=response?.key===key?response.data:undefined;
  const error=failure?.key===key?failure.message:undefined;
  const loading=!data&&!error;
  const rows=data?.items??[];
  const shifts=response?.data.date===date?response.data.shifts:[];
  const fpy=(c?:Counts)=>c?.tested?percent(c.passed/c.tested):"—";
  const chart=rows.slice(0,8);
  const max=Math.max(1,...chart.map(row=>Math.max(row.finished,row.target??0)));
  const tasks=data?[
    ["MR siap dikeluarkan",data.pendingIssue],["Pengeluaran menunggu penerimaan",data.pendingReceipt],
    ["Unit menunggu keputusan QC",data.pendingQuality],
  ] as const:[];
  return <div className="plant-dashboard">
    <div className="plant-filters">
      <div className="plant-site"><strong>{t("Dashboard produksi")}</strong><span className="draft-label plant-data-label">PostgreSQL</span></div>
      <label className="plant-filter" htmlFor={id+"date"}>{t("Tanggal produksi")}
        <input id={id+"date"} type="date" value={date} onChange={e=>{if(e.target.value){setDate(e.target.value);setShift("*");setSelection("");setGrid(defaultTableQuery);}}}/>
      </label>
      <label className="plant-filter" htmlFor={id+"shift"}>{t("Shift")}
        <select id={id+"shift"} value={shift} onChange={e=>{setShift(e.target.value);setSelection("");setGrid(defaultTableQuery);}}>
          <option value="*">{t("Semua shift")}</option>
          {shifts.map(s=><option value={"="+s} key={s}>{s?t("Shift {value}",{value:s}):t("Shift belum tercatat")}</option>)}
        </select>
      </label>
    </div>
    {error && <div className="alert" role="alert"><span>{t(error)} {data?t("Angka yang tampil adalah data terakhir."):""}</span>
      {error==="Layanan portal perlu diperbarui." && ["localhost","127.0.0.1"].includes(location.hostname) && location.port!=="47131" &&
        <a className="text-action" href="http://127.0.0.1:47131/#beranda">{t("Buka portal lokal")}</a>}
      <button className="secondary" onClick={()=>{setFailure(undefined);setRetry(i=>i+1);}}>{t("Coba lagi")}</button></div>}
    {loading && <LoadStatus/>}
    {(!error||data) && <>
    <section className="plant-summary" aria-label={t("Ringkasan kinerja")}>
      <div className="plant-readouts">
        <dl className="plant-output"><div><dt>{t("Output")}</dt><dd>{data?number(data.finished):"—"}</dd></div></dl>
        {data?.target!=null && data.target>0 && <div className="plant-goal">
          <progress aria-label={t("Capaian")} max={data.target} value={Math.min(data.finished,data.target)}/>
          <div><span>{t("Target produksi {value}",{value:number(data.target)})}</span><strong>{percent(data.finished/data.target)}</strong></div>
        </div>}
        <dl className="plant-quality-readouts">
          <div><dt>{t("NG terbuka")}</dt><dd data-attention={!!data?.ng}>{data?number(data.ng):"—"}</dd></div>
          <div><dt>{t("FPY")}</dt><dd>{fpy(data)}</dd></div>
        </dl>
      </div>
      <figure className="plant-performance-chart">
        <figcaption className="plant-panel-heading"><div><h2>{t("Output vs target")}</h2><p className="meta">{t("Realisasi per WO pada halaman ini")}</p></div>
          <ul className="plant-chart-legend"><li><i className="plant-chart-key plant-chart-key-actual"/>{t("Realisasi")}</li>
            <li><i className="plant-chart-key plant-chart-key-target"/>{t("Target")}</li></ul>
        </figcaption>
        {chart.length>0 && <div className="plant-chart">{chart.map(row=>
          <button key={row.wo} type="button" className="plant-chart-group plant-chart-line" aria-controls={id+"orders"}
            aria-pressed={selection===row.wo} onClick={()=>setSelection(selection===row.wo?"":row.wo)}>
            <span className="plant-chart-label"><strong>{row.wo}</strong></span>
            <span className="plant-chart-track" aria-hidden="true"><span className="plant-chart-bar" style={{transform:"scaleX("+row.finished/max+")"}}/>
              {row.target!=null && <span className="plant-chart-target" style={{insetInlineStart:"clamp(1px,"+100*row.target/max+"%,calc(100% - 1px))"}}/>}</span>
            <span className="plant-chart-values"><strong>{number(row.finished)}</strong> / {row.target==null?"—":number(row.target)}</span>
          </button>)}</div>}
        {data&&!chart.length && <p className="plant-chart-empty">{t(grid.search||grid.value?"Tidak ada data yang cocok.":"Belum ada data produksi pada tanggal dan shift ini.")}</p>}
      </figure>
    </section>
    <div className="plant-operating-detail">
      <section className="panel plant-card plant-line-table" id={id+"orders"} aria-labelledby={id+"title"}>
        <div className="plant-panel-heading"><h2 id={id+"title"}>{t("Kinerja per WO")}</h2>
          <a className="text-action" href={"#"+productionReportPath}>{t("Laporan per WO")}<Icon name="arrow" size={15}/></a></div>
        <Grid headers={["Work order","Lini","Target","Output","NG terbuka","FPY"]} caption="Kinerja per WO"
          loading={loading} remote={{query:grid,change:setGrid,total:data?.total??response?.data.total??0}}>
          {rows.map(row=><tr key={row.wo} aria-current={row.wo===selection?true:undefined}><th scope="row">{row.wo}</th>
            <td>{row.lines??"—"}</td><td>{row.target==null?"—":number(row.target)}</td><td><strong>{number(row.finished)}</strong></td><td>{number(row.ng)}</td><td>{fpy(row)}</td></tr>)}
        </Grid>
      </section>
      <section className="panel plant-card"><div className="plant-panel-heading"><h2>{t("Antrean saat ini")}</h2>
        <a className="text-action" href="#trace">{t("Telusuri unit")}<Icon name="arrow" size={15}/></a></div>
        {data && <ul className="plant-task-list">{tasks.map(([label,count])=><li key={label} className="plant-task-stat"><strong>{t(label)}</strong><span>{number(count)}</span></li>)}</ul>}
      </section>
    </div></>}
  </div>;
}
