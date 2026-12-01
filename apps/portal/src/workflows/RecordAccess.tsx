import {createContext,useContext,useLayoutEffect,useRef,useState,type ReactNode} from "react";
import {useI18n} from "../i18n/Language";
import {usePlanningData} from "../orders/planning";

type AccessState={
  codes:readonly string[];
  ready:boolean;
  error?:string;
  refreshing:boolean;
  retry:()=>void;
};
const Access=createContext<AccessState>({codes:[],ready:false,refreshing:false,retry:()=>{}});
export function RecordAccess({children}:{children:ReactNode}){
  const {t}=useI18n();
  const {data,error,refreshing,refresh}=usePlanningData<string[]>("session/permissions");
  const retryFocused=useRef(false);
  const statusRef=useRef<HTMLParagraphElement>(null);
  const [prevError,setPrevError]=useState(error);
  const [recovered,setRecovered]=useState(false);
  if(prevError!==error){
    setPrevError(error);
    setRecovered(Boolean(prevError&&!error&&Array.isArray(data)));
  }
  const ok=Array.isArray(data)&&!error;
  const codes:readonly string[]=ok?data:[];

  useLayoutEffect(()=>{
    if(!ok||!retryFocused.current)return;
    retryFocused.current=false;
    const active=document.activeElement;
    if(active&&active!==document.body&&active!==document.documentElement)return;
    const target=statusRef.current??document.querySelector<HTMLElement>("main h1, main h2, main [tabindex='-1']");
    target?.focus();
  },[ok]);

  return <Access.Provider value={{codes,ready:ok,error,refreshing,retry:refresh}}>
    {error&&<div className="alert connection-alert">
      <span role="alert">{t("Izin sesi belum dapat dimuat.")} · {t(error)}</span>
      <button type="button" className="secondary" aria-busy={refreshing||undefined} aria-disabled={refreshing||undefined}
        onFocus={()=>{retryFocused.current=true;}}
        onBlur={e=>{if(e.currentTarget.isConnected)retryFocused.current=false;}}
        onClick={()=>{if(!refreshing)refresh();}}>
        {refreshing&&<span className="activity-spinner" aria-hidden="true"/>}
        {t("Coba lagi")}
      </button>
    </div>}
    {recovered&&ok&&<p ref={statusRef} tabIndex={-1} role="status" className="sr-only">{t("Izin sesi telah dimuat ulang.")}</p>}
    {children}
  </Access.Provider>;
}
export function useAccess(){
  const {codes}=useContext(Access);
  return (permission:string)=>codes.includes(permission);
}
export function useAccessReady(){
  return useContext(Access).ready;
}
export function useAccessState(){
  return useContext(Access);
}
