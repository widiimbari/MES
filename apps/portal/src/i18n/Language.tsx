import {createContext,useContext,useEffect,useMemo,useState,type ReactNode} from "react";
import {messages} from "./messages";
import {ToolbarSelect} from "../components/ToolbarSelect";

const locales={id:"id-ID",en:"en-GB","zh-CN":"zh-CN"} as const;
type Language=keyof typeof locales;
const defaultLanguage:Language="en";
type Values=Record<string,string|number>;

const databaseStatuses:Readonly<Record<string,string>>={
  Created:"Dibuat",InProcess:"Dalam proses",AwaitingRepair:"Menunggu perbaikan",Completed:"Selesai",
  Packed:"Dikemas",Scrapped:"Diafkir",Suspended:"Ditangguhkan",Draft:"Draf",Released:"Dirilis",Archived:"Diarsipkan",
  Retired:"Dihentikan",Cancelled:"Dibatalkan",InProduction:"Dalam produksi",Closed:"Ditutup",
  Requested:"Diajukan",Approved:"Disetujui",Issued:"Dikeluarkan",Received:"Diterima",Variance:"Selisih",
};
export function statusLabel(value:string) {return Object.hasOwn(databaseStatuses,value)?databaseStatuses[value]:value;}
export function databaseStatusFilter(value:string) {
  const typed=value.trim().toLowerCase();
  if(!typed)return value;
  for(const [code,label] of Object.entries(databaseStatuses)) {
    if([code,label,...(messages[label]??[])].some(text=>text.toLowerCase()===typed))return code;
  }
  return value;
}

function savedLanguage():Language {
  try {
    const value=localStorage.getItem("mes.language");
    if(value && Object.hasOwn(locales,value))return value as Language;
  } catch { /* The portal can operate without browser storage. */ }
  return defaultLanguage;
}

function languageTools(language:Language) {
  const locale=locales[language];
  return {
    locale,
    number:new Intl.NumberFormat(locale).format,
    percent:new Intl.NumberFormat(locale,{style:"percent",maximumFractionDigits:1}).format,
    t(message:string,values?:Values) {
      const translated=language==="id"?message:messages[message]?.[language==="en"?0:1]??message;
      return values?translated.replace(/\{(\w+)\}/g,(match,key)=>Object.hasOwn(values,key)?String(values[key]):match):translated;
    },
  };
}
const context=createContext({
  language:defaultLanguage as Language,
  setLanguage:(_language:Language)=>{},
  ...languageTools(defaultLanguage),
});

export function PortalLanguage({children}:{children:ReactNode}) {
  const [language,setLanguage]=useState(savedLanguage);
  const tools=useMemo(()=>languageTools(language),[language]);
  useEffect(()=>{
    document.documentElement.lang=language;
    try {localStorage.setItem("mes.language",language);} catch { /* In-memory preference remains active. */ }
  },[language]);
  return <context.Provider value={{language,setLanguage,...tools}}>{children}</context.Provider>;
}

export function useI18n() {
  return useContext(context);
}

export function LanguagePicker() {
  const {language,setLanguage,t}=useI18n();
  return <ToolbarSelect id="mes-language" icon="language" label={t("Bahasa tampilan")} value={language}
    current={{en:"English",id:"Indonesia","zh-CN":"简体中文"}[language]} onChange={next=>setLanguage(next as Language)}>
      <option value="en" lang="en">English</option>
      <option value="id" lang="id">Indonesia</option>
      <option value="zh-CN" lang="zh-CN">简体中文</option>
  </ToolbarSelect>;
}
