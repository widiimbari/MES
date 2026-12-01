import {useState} from "react";
import {useI18n} from "../i18n/Language";
import {Grid} from "../components/table/Grid";
import {platforms,readAdministration,type Activity} from "./administration";
import {TargetChart} from "./TargetChart";
import {WorkspaceMetrics,WorkspacePanel} from "./WorkspacePanel";

const orders=[
  {id:"WO-DEMO-021",model:"HXE12CP",due:"2026-11-19",target:10000,finished:9800},
  {id:"WO-DEMO-022",model:"HXE12CP",due:"2026-11-21",target:3500,finished:3500},
  {id:"WO-DEMO-023",model:"HXE310",due:"2026-11-23",target:6500,finished:4275},
  {id:"WO-DEMO-024",model:"HXE310",due:"2026-11-23",target:2000,finished:0},
];
const models=[...new Set(orders.map(row=>row.model))];
const isoDate=new Intl.DateTimeFormat("sv-SE",{year:"numeric",month:"2-digit",day:"2-digit",timeZone:"Asia/Jakarta"});

export function ProductionReport() {
  const {locale,t,number,percent}=useI18n();
  const day=new Intl.DateTimeFormat(locale,{dateStyle:"medium",timeZone:"Asia/Jakarta"});
  const [from,setFrom]=useState("2026-11-17");
  const [to,setTo]=useState("2026-11-23");
  const [model,setModel]=useState("");
  const invalid=Boolean(from && to && from>to);
  const rows=invalid?[]:orders.filter(row=>(!from || row.due>=from) && (!to || row.due<=to) && (!model || row.model===model));
  const totals=rows.reduce((sum,row)=>({
    target:sum.target+row.target,
    finished:sum.finished+row.finished,
    remaining:sum.remaining+Math.max(0,row.target-row.finished),
  }),{target:0,finished:0,remaining:0});
  return <WorkspacePanel title="Capaian produksi per WO" source="Data contoh">
    <div className="workspace-filters">
      <label>{t("Target sejak")}<input type="date" value={from} onChange={event=>setFrom(event.target.value)}/></label>
      <label>{t("Target sampai")}<input type="date" value={to} onChange={event=>setTo(event.target.value)}/></label>
      <label>{t("Model meter")}<select value={model} onChange={event=>setModel(event.target.value)}><option value="">{t("Semua model")}</option>{models.map(item=><option key={item}>{item}</option>)}</select></label>
    </div>
    {invalid?<p className="alert workspace-feedback" role="alert">{t("Tanggal akhir harus sama atau sesudah tanggal awal.")}</p>:rows.length===0?<p className="empty workspace-feedback" role="status">{t("Tidak ada WO untuk filter ini.")}</p>:<>
      <div className="workspace-figure">
        <WorkspaceMetrics label="Ringkasan capaian" items={[
          {label:"Target",value:t("{value} meter",{value:number(totals.target)})},
          {label:"Realisasi",value:t("{value} meter",{value:number(totals.finished)})},
          {label:"Sisa target WO",value:t("{value} meter",{value:number(totals.remaining)})},
          {label:"Capaian",value:percent(totals.finished/totals.target)},
        ]}/>
      </div>
      <div className="workspace-comparison">
        <TargetChart title="Capaian setiap WO" rows={rows}/>
        <Grid caption="Capaian produksi per WO" headers={["Work order","Model meter","Target selesai","Target","Realisasi","Sisa","Capaian"]}>
          {rows.map(row=><tr key={row.id}><th scope="row">{row.id}</th><td>{row.model}</td><td>{day.format(new Date(row.due))}</td>
            <td>{number(row.target)}</td><td>{number(row.finished)}</td><td>{number(Math.max(0,row.target-row.finished))}</td>
            <td>{percent(row.finished/row.target)}</td></tr>)}
        </Grid>
      </div>
    </>}
  </WorkspacePanel>;
}

export function ActivityLog() {
  const {t}=useI18n();
  const [platform,setPlatform]=useState("");
  const [module,setModule]=useState("");
  const [date,setDate]=useState("");
  const [search,setSearch]=useState("");
  const [activity]=useState(()=>readAdministration().activity);
  const modules=[...new Set(activity.map(row=>row.module))].sort();
  const query=search.trim().toLowerCase();
  const rows=activity.filter(event=>(!platform || event.platform===platform) && (!module || event.module===module) &&
    (!date || isoDate.format(new Date(event.at))===date) &&
    [event.actor,t(event.action),event.action,event.object].some(value=>value.toLowerCase().includes(query)));
  return <section className="panel workflow-panel">
    <div className="panel-heading"><h2>{t("Jejak aktivitas Web, Desktop, dan Android")}</h2><span className="draft-label">{t("Data contoh")}</span></div>
    <p className="meta">{t("Telusuri kejadian berdasarkan pengguna, aplikasi, modul, atau referensi. Waktu ditampilkan dalam WIB.")}</p>
    <div className="fields">
      <label>{t("Cari aktivitas")}<input type="search" value={search} onChange={event=>setSearch(event.target.value)} placeholder={t("Nama, tindakan, atau referensi")}/></label>
      <label>{t("Aplikasi")}<select value={platform} onChange={event=>setPlatform(event.target.value)}><option value="">{t("Semua aplikasi")}</option>{platforms.map(item=><option key={item} value={item}>{t(item)}</option>)}</select></label>
      <label>{t("Modul")}<select value={module} onChange={event=>setModule(event.target.value)}><option value="">{t("Semua modul")}</option>{modules.map(item=><option key={item} value={item}>{t(item)}</option>)}</select></label>
      <label>{t("Tanggal")}<input type="date" value={date} onChange={event=>setDate(event.target.value)}/></label>
    </div>
    <ActivityTable externalSearch rows={rows}/>
  </section>;
}

export function ActivityTable({rows,externalSearch=false}:{rows:Activity[];externalSearch?:boolean}) {
  const {locale,t}=useI18n();
  const timestamp=new Intl.DateTimeFormat(locale,{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Jakarta"});
  return rows.length ? <Grid externalSearch={externalSearch} headers={["Waktu (WIB)","Pengguna","Aplikasi","Modul","Tindakan","Referensi","Hasil"]}>
    {rows.map(event=><tr key={event.id}><td><time dateTime={event.at}>{timestamp.format(new Date(event.at))}</time></td><td>{event.actor}</td>
      <td>{t(event.platform)}</td><td>{t(event.module)}</td><th scope="row">{t(event.action)}</th><td>{event.object}</td><td>{t(event.result)}</td></tr>)}
  </Grid>:<p className="empty workspace-feedback" role="status">{t("Tidak ada aktivitas yang cocok.")}</p>;
}
