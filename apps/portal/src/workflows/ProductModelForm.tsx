import {useId,useState,type FormEvent} from "react";
import {useI18n} from "../i18n/Language";
import {LoadStatus,PendingButton} from "../Feedback";
import {ModelForm} from "../orders/MeterCatalog";
import {meterPath,usePlanningData,type MeterType} from "../orders/planning";
import {useCommand} from "../orders/useEngineeringCommand";
import {attributeValues,meterFamily,ProductAttributes,type ChoiceList,type FamilySummary,type ProductFamily} from "../components/ProductAttributes";
import type {EngineeringSpec} from "../components/MeterSpecification";
import {MODEL_NAME_MAX_UTF16,ModelTextInput,ProductIdentityFields,type ProductCategory,type ProductIdentity,type ProductIdentityDraft} from "../components/ProductIdentityFields";

type SourceModel=ProductIdentity&{id:number;code:string;name:string;revision?:number;status?:string;spec:EngineeringSpec};
export function ProductModelForm({model}:{model?:SourceModel}){
  const {t}=useI18n(),id=useId(),cmd=useCommand();
  const [familyCode,setFamilyCode]=useState(model?.spec.product_family??meterFamily);
  const [dcuName,setDcuName]=useState(model?.name??"");
  const list=usePlanningData<FamilySummary[]>("engineering/product-families");
  const family=usePlanningData<ProductFamily>("engineering/product-families/"+encodeURIComponent(familyCode));
  const choiceLists=usePlanningData<ChoiceList[]>("engineering/choice-lists");
  const categories=usePlanningData<ProductCategory[]>("engineering/product-categories");
  const [identity,setIdentity]=useState<ProductIdentityDraft>(()=>({
    english_name:model?.english_name??"",category_code:model?.category_code??"",pcb:model?.pcb??""
  }));
  const identityFields=<ProductIdentityFields source={model} draft={identity} change={setIdentity}
    categories={categories.data} error={categories.error} retry={categories.refresh} refreshing={categories.refreshing}/>;
  const requiredIdentity:string[]=[];
  if(!model)requiredIdentity.push(identity.english_name);
  if(!model||model.category_code)requiredIdentity.push(identity.category_code);
  if(!model||model.pcb)requiredIdentity.push(identity.pcb);
  const backHref="#"+meterPath+(model?"?revision="+model.id:"");
  const needsLists=family.data?.fields.some(f=>!!f.choice_list_id)??false;
  const spec=model?.spec;
  const initial:MeterType|undefined=model&&spec&&familyCode===meterFamily?{
    code:model.code,model:model.name,phases:spec.phases!,profile:spec.serial_family as MeterType["profile"],specification:spec.note??"",
    ratings:{...spec,base_current_a:spec.base_current_a??spec.reference_current_a}
  }:undefined;
  async function persist(values:object){
    const changes:ProductIdentity={};
    for(const key of ["english_name","category_code","pcb"] as const){
      if(!model||identity[key]!== (model[key]??""))changes[key]=identity[key];
    }
    const result=await cmd.run("engineering/meters",{...values,...changes,code:model?.code,family:familyCode,master_version:family.data?.version,base:model?.id,previous:spec});
    location.hash=meterPath+"?revision="+result.id;
  }
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();if(!family.data)return;const form=new FormData(e.currentTarget);
    try{await persist({model:dcuName,
      specification:String(form.get("specification")??"").trim(),extra:attributeValues(family.data.fields,form)});}
    catch{/* useCommand keeps the error on the form */}
  }
  const revisionNotice=model?.status==="Released"?<p className="notice" role="status">{t("Menyimpan perubahan dari revisi rilis akan membuat revisi draf baru ({next}). Revisi {current} tetap tidak berubah.",{current:model.revision??1,next:(model.revision??1)+1})}</p>:null;
  return <div className="module-workspace">{revisionNotice}<section className="panel"><label htmlFor={id+"family"}>{t("Keluarga produk")}
    <select id={id+"family"} name="product_family" className="themed-picker" disabled={!!model||!list.data} value={familyCode}
      onChange={e=>setFamilyCode(e.target.value)}>{list.data?.map(f=><option key={f.code} value={f.code}>{f.name}</option>)}</select></label></section>
    {list.error||family.error||(needsLists&&choiceLists.error)?<p className="alert" role="alert">{t(list.error||family.error||choiceLists.error||"")} <button type="button" onClick={()=>{list.refresh();family.refresh();choiceLists.refresh();}}>{t("Coba lagi")}</button></p>:
      !list.data||!family.data||(needsLists&&!choiceLists.data)?<LoadStatus label="Memuat spesifikasi…"/>:
      familyCode===meterFamily?<>{spec?.nominal_voltage_v!=null && spec.voltage_ln_v==null && spec.voltage_ll_v==null &&
        <p className="notice">{t("Tegangan pada revisi awal tercatat {voltage} V. Periksa pelat nama untuk mengisi L–N atau L–L.",{voltage:spec.nominal_voltage_v})}</p>}
        <ModelForm initial={initial} family={family.data} choiceLists={choiceLists.data??[]} persist={(meter,extra)=>persist({...meter,extra})}
          identityFields={identityFields} requiredIdentity={requiredIdentity} backHref={backHref}/></>:
      <section className="panel"><div className="panel-heading"><h2>{t(model?"Ubah model produk":"Tambah model produk")}</h2><a className="secondary" href={backHref}>{t(model?"Batal":"Kembali ke katalog")}</a></div>
        <form key={familyCode} className="meter-editor" onSubmit={submit}><fieldset className="form-section"><legend>{t("Identitas model")}</legend><div className="fields">
          <ModelTextInput id={id+"name"} name="model" label="Nama model (lokal)" value={dcuName} onChange={setDcuName} max={MODEL_NAME_MAX_UTF16} required source={model?.name}/>
          {identityFields}
        </div></fieldset>
        <ProductAttributes fields={family.data.fields} values={spec} choiceLists={choiceLists.data??[]}/>
        <label htmlFor={id+"note"}>{t("Spesifikasi tambahan")}<input id={id+"note"} name="specification" defaultValue={spec?.note} maxLength={250}/></label>
        {cmd.error&&<p role="alert" className="alert">{t(cmd.error)}</p>}
        <PendingButton className="primary" busy={cmd.busy}>{t("Simpan model")}</PendingButton></form></section>}
  </div>;
}
