import {useId,type ReactNode} from "react";
import {useI18n} from "../i18n/Language";

type TargetRow={id:string;target:number;finished:number};

export function TargetChart({title,rows,footer}:{title:string;rows:TargetRow[];footer?:ReactNode}) {
  const {t,number}=useI18n();
  const captionId=useId();
  const ceiling=Math.max(1,...rows.map(row=>Math.max(row.target,row.finished)));
  const width=(value:number)=>(value/ceiling*100)+"%";
  return <figure className="min-w-0 rounded-lg border border-[var(--line)] bg-mes-surface p-4 text-mes-ink" aria-labelledby={captionId}>
    <figcaption id={captionId} className="mb-2 font-semibold">{t(title)}</figcaption>
    <div className="meta mb-4 flex flex-wrap gap-3">
      <span className="inline-flex items-center gap-2"><span className="h-2.5 w-3 rounded-sm bg-mes-chart-1" aria-hidden="true"/>{t("Realisasi")}</span>
      <span className="inline-flex items-center gap-2"><span className="h-3 w-0.5 bg-mes-chart-marker" aria-hidden="true"/>{t("Batas target")}</span>
    </div>
    <ul className="m-0 grid list-none gap-3 p-0">
      {rows.map(row=><li key={row.id} className="grid grid-cols-[minmax(0,7rem)_minmax(2rem,1fr)_auto] items-center gap-2 text-[13px]">
        <span className="font-medium [overflow-wrap:anywhere]">{row.id}</span>
        <span className="relative block h-4 min-w-0" aria-hidden="true">
          <span className="absolute inset-y-0 left-0 rounded-sm bg-mes-chart-track" style={{width:width(row.target)}}/>
          <span className="target-chart-fill absolute inset-0 origin-left rounded-sm bg-mes-chart-1" style={{transform:`scaleX(${row.finished/ceiling})`}}/>
          {row.target>0 && <span className="absolute -inset-y-0.5 w-0.5 -translate-x-full bg-mes-chart-marker ring-1 ring-mes-surface" style={{left:width(row.target)}}/>}
        </span>
        <span className="min-w-12 text-right tabular-nums"><span aria-hidden="true">{number(row.finished)}</span><span className="sr-only">{t("Realisasi {actual} dari target {target} meter",{actual:number(row.finished),target:number(row.target)})}</span></span>
      </li>)}
    </ul>
    <div className="meta mt-2 grid grid-cols-[minmax(0,7rem)_minmax(2rem,1fr)_3rem] gap-2" aria-hidden="true">
      <span className="col-start-2 flex justify-between tabular-nums"><span>0</span><span>{number(ceiling)}</span></span>
    </div>
    {footer && <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--line)] pt-3">{footer}</div>}
  </figure>;
}
