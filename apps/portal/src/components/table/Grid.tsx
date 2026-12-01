import {Children, Fragment, isValidElement, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode} from "react";
import {createPortal} from "react-dom";
import {useI18n} from "../../i18n/Language";
import {LoadStatus} from "../../Feedback";
import {Icon} from "../../Icon";
import "./table.css";

export type TableQuery = {page:number; size:number; search:string; column:number; value:string};
export const defaultTableQuery:TableQuery = {page:1,size:25,search:"",column:0,value:""};
type RemotePage = {query:TableQuery; change:(query:TableQuery)=>void; total:number};
type Props = {
  headers:string[]; caption?:string; children?:ReactNode; loading?:boolean; technical?:boolean;
  actionColumn?:boolean; externalSearch?:boolean; remote?:RemotePage; visibleCaption?:boolean;
};

function cellText(node:ReactNode):string {
  if(typeof node==="string" || typeof node==="number")return String(node);
  if(Array.isArray(node))return node.map(cellText).join("");
  if(!isValidElement<{children?:ReactNode;"data-table-value"?:string;value?:string|number}>(node))return "";
  return node.props["data-table-value"] ?? (node.type==="input" ? String(node.props.value??"") : cellText(node.props.children));
}

function cells(node:ReactNode):ReactNode[] {
  return Children.toArray(node).flatMap(child=>
    isValidElement<{children?:ReactNode}>(child) && child.type===Fragment ? cells(child.props.children) : [child]);
}

function composingKey(key:KeyboardEvent) {
  return key.isComposing||key.keyCode===229;
}

function PageJump({page, last, go, busy, tableId, formId}:{
  page:number; last:number; go:(page:number)=>void; busy:boolean; tableId:string; formId:string;
}) {
  const {t,number}=useI18n();
  const [draft,setDraft]=useState<string|null>(null);
  const inputId=useId();
  useEffect(()=>setDraft(null),[page,last]);
  const value=draft??String(page);
  const target=Number(value);
  const valid=/^[0-9]+$/.test(value)&&Number.isSafeInteger(target)&&target>=1&&target<=last;
  function commit() {
    if(busy||!valid)return;
    setDraft(null);
    if(target!==page)go(target);
  }
  return <div className="grid-page-jump">
    <label htmlFor={inputId}>{t("Halaman")}</label>
    <input id={inputId} form={formId} inputMode="numeric" autoComplete="off" size={Math.min(8,String(last).length+1)}
      value={value} readOnly={busy} aria-controls={tableId} aria-invalid={draft!==null&&!valid||undefined}
      aria-label={t("Nomor halaman, 1 sampai {last}",{last:number(last)})}
      onFocus={event=>event.currentTarget.select()} onChange={event=>setDraft(event.target.value)}
      onKeyDown={event=>{
        if(composingKey(event.nativeEvent))return;
        if(event.key==="Enter"){event.preventDefault();event.stopPropagation();commit();}
        if(event.key==="Escape"){event.preventDefault();event.stopPropagation();setDraft(null);}
      }}/>
    <span className="grid-page-count">/ {number(last)}</span>
    {draft!==null&&target!==page&&<button className="grid-page-go" type="button" disabled={!valid||busy}
      aria-label={t("Buka halaman")} title={t("Buka halaman")} aria-controls={tableId}
      onMouseDown={event=>event.preventDefault()} onClick={()=>{
        document.getElementById(inputId)?.focus();
        commit();
      }}><Icon name="arrow" size={16}/></button>}
  </div>;
}

export function Grid({headers,caption,children,loading=false,technical=false,actionColumn=false,externalSearch=false,remote,visibleCaption=false}:Props) {
  const {t,number}=useI18n();
  const tableId=useId();
  const controlsFormId=tableId+"-controls";
  const [local,setLocal]=useState(defaultTableQuery);
  const [showFilter,setShowFilter]=useState(false);
  const filterValueInput=useRef<HTMLInputElement>(null);
  const filterToggle=useRef<HTMLButtonElement>(null);
  const footer=useRef<HTMLDivElement>(null);
  const pagerFocus=useRef<{control:HTMLElement; interaction:AbortController}|null>(null);
  const query=remote?.query??local;
  const change=remote?.change??setLocal;
  function update(fields:Partial<TableQuery>) {
    pagerFocus.current?.interaction.abort();
    pagerFocus.current=null;
    const control=document.activeElement;
    if((fields.page!==undefined||fields.size!==undefined)&&control instanceof HTMLElement&&footer.current?.contains(control)){
      const interaction=new AbortController();
      const cancel=()=>interaction.abort();
      const options={capture:true,passive:true,signal:interaction.signal};
      for(const event of ["wheel","touchmove","pointerdown","keydown"])window.addEventListener(event,cancel,options);
      control.addEventListener("blur",cancel,options);
      pagerFocus.current={control,interaction};
    }
    change({...query,page:1,...fields});
  }
  useLayoutEffect(()=>{
    const pending=pagerFocus.current;
    if(loading||!pending)return;
    // A longer page can put the still-focused footer a full screen below the operator.
    if(!pending.interaction.signal.aborted&&document.activeElement===pending.control){
      pending.control.scrollIntoView({block:"nearest",inline:"nearest",behavior:"instant"});
    }
    pending.interaction.abort();
    pagerFocus.current=null;
  },[loading,query.page,query.size]);
  useEffect(()=>()=>pagerFocus.current?.interaction.abort(),[]);
  const rows=useMemo(()=>Children.toArray(children),[children]);
  const matches=useMemo(()=>{
    if(remote || (!query.search.trim() && !query.value.trim()))return rows;
    const search=query.search.trim().toLowerCase(), value=query.value.trim().toLowerCase();
    return rows.filter(row=>{
      if(!isValidElement<{children?:ReactNode}>(row))return false;
      const fields=cells(row.props.children).map(cell=>cellText(cell).toLowerCase());
      return (!search || fields.some(field=>field.includes(search))) && (!value || fields[query.column]?.includes(value));
    });
  },[rows,remote,query.search,query.value,query.column]);
  const receivedTotal=remote?.total??matches.length;
  // Keep the pager mounted while a server page loads so keyboard focus stays on the triggering control.
  const [lastTotal,setLastTotal]=useState(receivedTotal);
  useEffect(()=>{if(!loading)setLastTotal(receivedTotal);},[loading,receivedTotal]);
  const total=loading?lastTotal:receivedTotal;
  const lastPage=Math.max(1,Math.ceil(total/query.size));
  const page=Math.min(query.page,lastPage);
  useEffect(()=>{
    if(!loading&&query.page>lastPage)change({...query,page:lastPage});
  },[loading,query,lastPage,change]);
  const offset=(page-1)*query.size;
  const visible=remote?rows:matches.slice(offset,offset+query.size);
  const multi=lastPage>1;
  const showSize=total>10||query.size!==defaultTableQuery.size;
  function go(next:number) {
    if(!loading&&next>=1&&next<=lastPage&&next!==page)update({page:next});
  }
  function arrow(direction:"previous"|"next") {
    const previous=direction==="previous";
    const next=page+(previous?-1:1);
    const unavailable=loading||next<1||next>lastPage;
    const label=t(previous?"Sebelumnya":"Berikutnya");
    return <button type="button" className={"grid-page-arrow "+direction} aria-label={label} title={label}
      aria-controls={tableId} aria-disabled={unavailable||undefined} tabIndex={unavailable?-1:undefined}
      onClick={()=>go(next)}><Icon name="chevron" size={16}/></button>;
  }
  // An IME may commit Enter and still trigger native implicit submission. Give
  // table inputs their own form outside the surrounding document editor.
  return <div className="mes-grid" data-page-size={query.size}>
    {typeof document!=="undefined"&&createPortal(
      <form id={controlsFormId} hidden onSubmit={e=>{e.preventDefault();e.stopPropagation();}}/>,document.body)}
    <div className="mes-grid-tools" onChange={e=>e.stopPropagation()} onKeyDown={e=>{
      if(e.key==="Enter"&&e.target instanceof HTMLInputElement&&!composingKey(e.nativeEvent))e.preventDefault();
    }}>
      {!externalSearch && <input type="search" form={controlsFormId} aria-label={t("Cari dalam daftar")} placeholder={t("Cari dalam daftar")} value={query.search}
        onChange={e=>update({search:e.target.value})}/>}
      <button ref={filterToggle} type="button" className="secondary" aria-expanded={showFilter} onClick={()=>setShowFilter(!showFilter)}>
        {t("Filter kolom")}{query.value && " · 1"}</button>
      {showFilter && <div className="mes-grid-fields form-reveal">
        <label>{t("Kolom filter")}<select value={query.column} onChange={e=>update({column:Number(e.target.value),value:""})}>
          {headers.map((h,i)=><option key={i} value={i}>{t(h)}</option>)}</select></label>
        <label>{t("Nilai mengandung")}<input ref={filterValueInput} form={controlsFormId} type="search" value={query.value} onChange={e=>update({value:e.target.value})}/></label>
      </div>}
      {query.value && <button type="button" className="text-action" onClick={()=>{
        (filterValueInput.current??filterToggle.current)?.focus();
        update({value:""});
      }}>{t("Hapus filter kolom")}</button>}
    </div>
    <div className={technical?"tech-scroll":"table-scroll"} role="group" tabIndex={0} aria-label={caption?t(caption):t("Gulir tabel")}>
      {loading && <LoadStatus/>}
      <table id={tableId} className={technical?"tech-grid":undefined} aria-busy={loading||undefined}>
        {caption && <caption className={visibleCaption?undefined:"sr-only"}>{t(caption)}</caption>}
        <thead><tr>{headers.map((header,i)=><th key={i} scope="col">{t(header)}</th>)}{actionColumn&&<th scope="col">{t("Tindakan data")}</th>}</tr></thead>
        <tbody>{loading ? [0,1,2].map(row=><tr key={row} aria-hidden="true">{headers.map((_,i)=><td key={i}><span className="table-placeholder"/></td>)}</tr>) : visible}</tbody>
      </table>
    </div>
    {!loading && !visible.length && (query.search || query.value) && <p className="empty">{t("Tidak ada data yang cocok.")}</p>}
    <div className="mes-grid-footer" ref={footer} onChange={e=>e.stopPropagation()}>
      <span className="grid-page-summary" role="status" aria-atomic="true" aria-busy={loading}>
        {!loading&&(multi||total>0&&(query.search||query.value)
          ?t("{first}–{last} dari {total}",{first:number(visible.length?offset+1:0),last:number(visible.length?offset+visible.length:0),total:number(total)})
          :total===1?t("1 hasil"):t("{total} hasil",{total:number(total)}))}
      </span>
      {showSize&&<div className="grid-page-size">
        <label htmlFor={tableId+"-size"}>{t("Baris per halaman")}</label>
        <select id={tableId+"-size"} value={query.size} aria-controls={tableId} onChange={e=>update({size:Number(e.target.value)})}>
          {[10,25,50,100].map(n=><option value={n} key={n}>{number(n)}</option>)}
        </select></div>}
      {multi&&<nav className="grid-pager" aria-label={caption?t("Navigasi halaman {table}",{table:t(caption)}):t("Navigasi halaman tabel")}>
        {arrow("previous")}
        {lastPage<=4?Array.from({length:lastPage},(_,i)=>i+1).map(n=>
          <button key={n} className="grid-page-number" type="button" aria-label={t("Halaman {page}",{page:number(n)})}
            aria-current={n===page?"page":undefined} aria-controls={tableId} aria-disabled={loading||undefined}
            onClick={()=>go(n)}>{number(n)}</button>
        ):<PageJump page={page} last={lastPage} go={go} busy={loading} tableId={tableId} formId={controlsFormId}/>}
        {arrow("next")}
      </nav>}
    </div>
  </div>;
}
