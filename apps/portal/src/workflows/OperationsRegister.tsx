import {useId,useState,type ReactNode} from "react";
import {Icon} from "../Icon";
import {useI18n} from "../i18n/Language";
import {WorkspacePanel,WorkspaceTable} from "./WorkspacePanel";
import "./operations-register.css";

export type RegisterCell = string | number | { raw: string };

export type RegisterRow = {
  id:string;
  cells:RegisterCell[];
  status?:string;
  tone?:"PASS"|"TEST_NG"|"status-warning";
  detail?:[string,RegisterCell][];
  href?:string;
};

export function OperationsRegister({title,identity,columns,rows,selectedId,actions,source="Data contoh"}:{
  title:string;identity:string;columns:string[];rows:RegisterRow[];selectedId?:string;
  actions?:ReactNode;source?:string;
}) {
  const {t,number}=useI18n();
  const field=useId();
  const [query,setQuery]=useState("");
  const [status,setStatus]=useState("");
  const [selection,setSelection]=useState<string>();
  const search=query.trim().toLocaleLowerCase();
  const statuses=[...new Set(rows.flatMap(row=>row.status?[row.status]:[]))];
  const cellText=(cell:RegisterCell)=>typeof cell==="object"?cell.raw:typeof cell==="number"?String(cell):t(cell);
  const visible=rows.filter(row=>(!status||row.status===status) &&
    [row.id,...row.cells,row.status??""].some(value=>{
      if(typeof value==="object")return value.raw.toLocaleLowerCase().includes(search);
      return String(value).toLocaleLowerCase().includes(search) ||
        (typeof value==="string" && t(value).toLocaleLowerCase().includes(search));
    }));
  const selected=visible.find(row=>row.id===(selection??selectedId));
  const showStatus=statuses.length>0;
  const value=(cell:RegisterCell)=>typeof cell==="number"?number(cell):cellText(cell);
  return <div className={selected?"register-layout has-selection":"register-layout"}>
    <WorkspacePanel title={title} source={source} actions={actions}>
      <div className="register-toolbar">
        <div className="register-search"><label htmlFor={field} className="sr-only">{t("Cari dalam daftar")}</label>
          <Icon name="search" size={15}/>
          <input id={field} type="search" placeholder={t("Cari dalam daftar")} value={query} onChange={event=>setQuery(event.target.value)}/>
        </div>
        {showStatus && <div className="register-filter">
          <label htmlFor={field+"-status"} className="sr-only">{t("Status")}</label>
          <select id={field+"-status"} value={status} onChange={event=>setStatus(event.target.value)}>
            <option value="">{t("Semua status")}</option>
            {statuses.map(item=><option key={item} value={item}>{t(item)}</option>)}
          </select>
        </div>}
        <p role="status" className="meta register-count">{t("{qty} dari {total} data",{qty:number(visible.length),total:number(rows.length)})}</p>
      </div>
      <WorkspaceTable externalSearch headers={[identity,...columns,...(showStatus?["Status"]:[])]}
        caption={title} rows={visible} empty="Tidak ada data yang cocok." render={row=><tr key={row.id} aria-current={row.id===selected?.id||undefined}>
          <th scope="row">{row.detail || row.href?<button type="button" className="text-action register-identity"
            aria-expanded={row.id===selected?.id} aria-controls={selected?field+"-detail":undefined}
            onClick={()=>setSelection(row.id===selected?.id?"":row.id)}>{row.id}</button>:row.id}</th>
          {row.cells.map((cell,index)=><td className={typeof cell==="number"?"register-number":undefined} key={columns[index]}>{value(cell)}</td>)}
          {showStatus && <td><span className={"status "+(row.tone??"")}>{t(row.status??"—")}</span></td>}
        </tr>}/>
    </WorkspacePanel>
    {selected && <section id={field+"-detail"} className="panel register-detail" aria-label={selected.id} key={selected.id}>
      <div className="register-detail-heading">
        <h2>{selected.id}</h2>
        {selected.status && <span className={"status "+(selected.tone??"")}>{t(selected.status)}</span>}
      </div>
      <dl>{(selected.detail??columns.map((column,index):[string,RegisterCell]=>[column,selected.cells[index]])).map(([name,cell])=>
        <div key={name}><dt>{t(name)}</dt><dd>{value(cell)}</dd></div>)}</dl>
      {selected.href && <a className="text-action" href={selected.href}>{t("Buka dokumen terkait")}<Icon name="arrow" size={15}/></a>}
    </section>}
  </div>;
}

export function RegisterTabs({items,active,onSelect}:{items:readonly string[];active:string;onSelect:(value:string)=>void}){
  const {t}=useI18n();
  return <div className="register-tabs" role="group" aria-label={t("Tampilan daftar")}>
    {items.map(item=><button type="button" key={item} aria-pressed={item===active} onClick={()=>onSelect(item)}>{t(item)}</button>)}
  </div>;
}

export function readTabRecords<T>(key:string,initial:T[]){
  try {
    const saved:unknown=JSON.parse(sessionStorage.getItem("mes.ui."+key)??"null");
    if(Array.isArray(saved))return saved as T[];
  } catch { /* Sample records are still available without tab storage. */ }
  return initial;
}

export function useTabRecords<T>(key:string,initial:T[]){
  const [records,setRecords]=useState(()=>readTabRecords(key,initial));
  function update(next:T[]){
    setRecords(next);
    try {sessionStorage.setItem("mes.ui."+key,JSON.stringify(next));} catch { /* Keep the change in memory for this screen. */ }
  }
  return [records,update] as const;
}
