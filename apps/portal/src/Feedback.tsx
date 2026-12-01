import type {ButtonHTMLAttributes, ReactNode} from "react";
import {Icon} from "./Icon";
import {useI18n} from "./i18n/Language";

export function LoadStatus({label="Memuat data…"}:{label?:string}) {
  const {t}=useI18n();
  return <p className="activity-status meta" role="status">
    <span className="activity-spinner" aria-hidden="true"/>{t(label)}
  </p>;
}

export type RecordedAction = {code:string;message:string;href?:string};

export function RecordedNotice({action}:{action?:RecordedAction}) {
  const {t}=useI18n();
  return <div role="status" aria-atomic="true">
    {action && <div className="notice recorded-notice" key={action.code+action.message}>
      <Icon name="pass" size={18}/>
      <div>{t(action.message,{code:action.code})}
        {action.href && <a className="text-action" href={action.href}>{t("Buka detail {code}",{code:action.code})}</a>}
      </div>
    </div>}
  </div>;
}

type PendingButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  busy:boolean;
  pendingLabel?:string;
  children:ReactNode;
};

export function PendingButton({busy,pendingLabel="Menyimpan…",disabled,children,...props}:PendingButtonProps) {
  const {t}=useI18n();
  return <>
    <button {...props} disabled={disabled || busy} aria-busy={busy || undefined}>
      {busy ? <><span className="activity-spinner" aria-hidden="true"/>{t(pendingLabel)}</> : children}
    </button>
    <span className="sr-only" role="status">{busy ? t(pendingLabel) : ""}</span>
  </>;
}
