import {useId,type ReactNode} from "react";
import {useI18n} from "../i18n/Language";
import {LoadStatus} from "../Feedback";
import {Grid} from "../components/table/Grid";
import "./workspace-panel.css";

export function WorkspacePanel({title,source,actions,children}:{
  title:string;source?:string;actions?:ReactNode;children:ReactNode;
}) {
  const {t}=useI18n();
  const id=useId();
  return <section className="panel workspace-panel" aria-labelledby={id}>
    <div className="workspace-panel-heading">
      <div className="workspace-panel-title"><h2 id={id}>{t(title)}</h2>{source && <span className="workspace-source">{t(source)}</span>}</div>
      {actions && <div className="workspace-actions">{actions}</div>}
    </div>
    {children}
  </section>;
}

export function WorkspaceMetrics({items,label="Ringkasan kinerja"}:{
  items:{label:string;value?:number|string;tone?:"positive"|"warning"|"negative"}[];label?:string;
}) {
  const {t,number}=useI18n();
  return <dl className="workspace-metrics" aria-label={t(label)}>
    {items.map(item=><div key={item.label} data-tone={item.tone}>
      <dt>{t(item.label)}</dt>
      <dd>{typeof item.value==="number"?number(item.value):item.value??"—"}</dd>
    </div>)}
  </dl>;
}

export function WorkspaceTable<T>({headers,caption,rows,error,empty,render,externalSearch}:{
  headers:string[];caption:string;rows?:T[];error?:string;empty:string;externalSearch?:boolean;render:(row:T)=>ReactNode;
}) {
  const {t}=useI18n();
  if(error)return <p className="alert workspace-feedback" role="alert">{t(error)}</p>;
  if(!rows)return <Grid externalSearch={externalSearch} headers={headers} caption={caption} loading/>;
  return <>
    <Grid externalSearch={externalSearch} headers={headers} caption={caption}>{rows.map(render)}</Grid>
    {!rows.length && <p className="empty workspace-feedback" role="status">{t(empty)}</p>}
  </>;
}

export type BreakdownItem={label:string;count:number;tone?:"positive"|"warning"|"negative"|"pending"};

export function WorkspaceBreakdown({title,source,items,error,empty}:{
  title:string;source?:string;items?:BreakdownItem[];error?:string;empty:string;
}) {
  const {t,number}=useI18n();
  const maximum=Math.max(0,...(items??[]).map(item=>item.count));
  return <WorkspacePanel title={title} source={source}>
    {error?<p className="alert workspace-feedback" role="alert">{t(error)}</p>:
      !items?<div className="workspace-fields"><LoadStatus/></div>:
      <dl className="workspace-breakdown">
        {items.map(item=><div key={item.label} data-tone={item.tone}>
          <dt>{t(item.label)}</dt>
          <dd>{number(item.count)}<span className="workspace-breakdown-track" aria-hidden="true">
            <i style={{transform:`scaleX(${maximum?item.count/maximum:0})`}}/>
          </span></dd>
        </div>)}
      </dl>}
    {items && maximum===0 && <p className="empty workspace-feedback" role="status">{t(empty)}</p>}
  </WorkspacePanel>;
}
