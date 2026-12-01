import {useI18n} from "../i18n/Language";
import {LoadStatus} from "../Feedback";
import {applies,groups,stsFields,type MeterRatings,type SpecField} from "../orders/meterRatings";
import {usePlanningData} from "../orders/planning";
import {meterFamily,type ProductField} from "./ProductAttributes";
import type {ProductIdentity} from "./ProductIdentityFields";

export type EngineeringSpec = MeterRatings & {
  product_family?:string;
  field_definitions?:ProductField[];
  [key:string]:unknown;
  phases?:number;
  serial_family?:string;
  nominal_voltage_v?:number;
  reference_current_a?:number;
  note?:string;
};

type MeterReference = ProductIdentity & {
  id:number;
  code:string;
  name:string;
  revision:number;
  status:string;
  spec:EngineeringSpec;
};

export function SpecificationFields({spec,identity}:{spec:EngineeringSpec;identity?:ProductIdentity}) {
  const {t,locale}=useI18n();
  const numbers=new Intl.NumberFormat(locale,{maximumFractionDigits:20});
  const missing=<span className="meta eng-spec-empty">{t("Belum diisi")}</span>;
  const family=spec.serial_family??"";
  const isMeter=!spec.product_family||spec.product_family===meterFamily;
  const customFields=spec.field_definitions?.filter(field=>!field.core)??[];
  return <div className="meter-groups">
    {identity&&<section className="meter-group"><h3>{t("Identitas model")}</h3><dl className="details">
      <div><dt>{t("Nama model (bahasa Inggris)")}</dt><dd>{identity.english_name||missing}</dd></div>
      <div><dt>{t("Kategori produk (arsip 2100)")}</dt><dd>{identity.category_code||missing}</dd></div>
      <div><dt>{t("PCB")}</dt><dd style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{identity.pcb||missing}</dd></div>
    </dl></section>}
    {isMeter&&groups.filter(group=>group.fields!==stsFields||family==="STS").map(group=>{
      const fields=(group.fields as readonly SpecField[]).filter(field=>
        applies(field,String(spec.wiring??""),family)||spec[field.key]!=null);
      return <section key={group.label} className="meter-group"><h3>{t(group.label)}</h3><dl className="details">
        {group.fields.some(field=>field.key==="frequency_hz") && spec.nominal_voltage_v!=null
          && spec.voltage_ln_v==null && spec.voltage_ll_v==null &&
          <div><dt>{t("Tegangan pengenal")}</dt><dd>{numbers.format(spec.nominal_voltage_v)} V</dd></div>}
        {fields.map(field=>{
          const value=spec[field.key]??(field.key==="base_current_a"?spec.reference_current_a:undefined);
          const choice=field.choices?.find(([code])=>code===value);
          const formatted=typeof value==="number"?numbers.format(value):choice?t(choice[1]):value;
          const definition=spec.field_definitions?.find(item=>item.key===field.key);
          return <div key={field.key}><dt>{t(definition?.label??field.label)}</dt><dd>{value==null||value===""?missing:
            [formatted,field.unit].filter(part=>part!==undefined).join(" ")}</dd></div>;
        })}
      </dl></section>;
    })}
    {customFields.length>0&&<section className="meter-group"><h3>{t("Atribut produk")}</h3><dl className="details">
      {customFields.map(field=>{const value=spec[field.key];return <div key={field.key}><dt>{t(field.label)}</dt>
        <dd>{value==null||value===""?missing:[typeof value==="number"?numbers.format(value):String(value),field.unit].filter(Boolean).join(" ")}</dd></div>;})}
    </dl></section>}
    {spec.note&&<section className="meter-group eng-spec-note"><h3>{t("Catatan spesifikasi")}</h3><p>{spec.note}</p></section>}
  </div>;
}

export function MeterSpecification({lookup,value}:{lookup:"work_order"|"barcode"|"revision";value:string}){
  const {t}=useI18n();
  const {data,error,refresh}=usePlanningData<MeterReference>("engineering/meter-specification?"+new URLSearchParams({[lookup]:value}));
  return <section className="panel">
    <h2>{t(data?.spec.product_family&&data.spec.product_family!==meterFamily?"Spesifikasi produk":"Spesifikasi tipe meter")}</h2>
    {error?<div role="alert" className="alert">{t(error)} <button type="button" className="secondary" onClick={refresh}>{t("Coba lagi")}</button></div>:
      data?<><p><strong>{data.code}</strong> · {data.name} · {t("Revisi")} {data.revision} · {t(data.status)}</p>
        <p className="meta">{[data.spec.phases==null?"":t("{value} fase",{value:data.spec.phases}),data.spec.serial_family].filter(Boolean).join(" · ")}</p>
        <details className="form-disclosure"><summary>{t("Ringkasan spesifikasi")}</summary><SpecificationFields spec={data.spec} identity={data}/></details>
      </>:<LoadStatus label="Memuat spesifikasi…"/>}
  </section>;
}
