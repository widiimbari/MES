import {useI18n} from "./i18n/Language";
import { useEffect, useId,useRef, useState, type FormEvent } from "react";
import { Icon } from "./Icon";
import {LoadStatus, PendingButton} from "./Feedback";
import { BenchEditor, RecipeEditor } from "./parameters/Editors";
import { sections, type Section } from "./parameters/catalog";
import { latestProfiles, newProfile, readRevisions, saveRevision, startEditing, validate, type Profile } from "./parameters/profiles";
import { TechnicsEditor } from "./parameters/TechnicsEditor";
import { linkedPlan,type PlanField } from "./parameters/technics";
import { TechnicsCatalog } from "./parameters/TechnicsCatalog";
import "./parameters/parameters.css";

const explanations = {
  resep: "Susun urutan fitur dan titik ukur untuk satu model meter.",
  station: "Atur bench, port komunikasi dan waktu operasi pada satu station.",
  alur: "Pilih model meter dan technical process plan untuk mengatur prosedur, subproses, dan Function Plan.",
};

export function Parameters({section,model}: {section:Section;model?:string}) {
  const {t,locale,number}=useI18n();
  const [p,setProfile] = useState(() => startEditing(section));
  const [showPlan,setShowPlan]=useState(Boolean(p.name || p.owner || p.rows.length) && (!model || model===p.owner));
  const [selected,select] = useState(section==="alur" ? "" : p.rows[0]?.id || "");
  const [revisions,setRevisions] = useState<Profile[]>([]);
  const [loading,setLoading] = useState(true);
  const [saving,setSaving] = useState(false);
  const [error,setError] = useState("");
  const [planFocus,setPlanFocus] = useState<PlanField&{row:string}>();
  const errorId=useId();
  const [savedRevision,setSavedRevision] = useState<number>();
  const [version,setVersion] = useState(0);
  const form = useRef<HTMLFormElement>(null);
  const pending = useRef(false);
  const active = useRef(true);
  useEffect(() => {active.current=true;return ()=>{active.current=false;};},[]);
  useEffect(() => {
    let mounted=true;
    setLoading(true);
    readRevisions().then(items=>{if(mounted)setRevisions(items);})
      .catch(()=>{if(mounted)setError("Daftar draf tidak dapat dibaca. Periksa penyimpanan browser.");})
      .finally(()=>{if(mounted)setLoading(false);});
    return ()=>{mounted=false;};
  },[version]);
  useEffect(() => {
    try { sessionStorage.setItem("mes.parameters.edit."+section,JSON.stringify(p)); }
    catch { setError("Pemulihan formulir pada tab ini tidak tersedia. Simpan revisi sebelum berpindah."); }
  },[section,p]);

  const profiles=latestProfiles(revisions,section);
  const current=profiles.find(item=>item.id===p.id);
  const history=revisions.filter(item=>item.id===p.id).sort((a,b)=>b.revision-a.revision);
  const base=history.find(item=>item.revision===p.revision);
  const changed=base ? JSON.stringify(p)!==JSON.stringify(base) : Boolean(p.name || p.owner || Object.keys(p.values).length ||
    p.rows.some(r=>Object.keys(r.values).some(key=>key!=="family") || (section==="resep" && r.values.family!=="Fitur / status")) || (section==="resep" && p.rows.length!==1));
  function edit(next:Profile) {setProfile(next);setSavedRevision(undefined);setError("");setPlanFocus(undefined);}
  function open(next:Profile) {
    if (changed && !window.confirm(t("Tinggalkan perubahan pada formulir ini?"))) return;
    edit(next); select(section==="alur" ? "" : next.rows[0]?.id || "");setShowPlan(true);
  }
  async function submit(e:FormEvent) {
    e.preventDefault();
    if (pending.current) return;
    let issue=validate(p,base);
    if (!issue && section==="alur") {
      for (const r of p.rows) {
        if(r.functionRef && (!linkedPlan(r.functionRef,revisions) || !revisions.some(x=>x.id===r.functionRef?.routeId && x.revision===r.functionRef.revision && x.owner.trim().toLowerCase()===p.owner.trim().toLowerCase()))) {
          issue={row:r.id,key:"functionPlan",message:"Ikat Function Plan dari model yang sama."};break;
        }
        if (r.values.recipeRef && !revisions.some(x=> x.section==="resep" && x.id+"@"+x.revision===r.values.recipeRef && x.owner.toLowerCase()===p.owner.trim().toLowerCase())) {
          issue={row:r.id,key:"recipeRef",message:"Pilih resep yang sesuai dengan model meter untuk "+r.id+"."}; break;
        }
      }
    }
    if (issue) {
      const {row,key,message}=issue;
      if(row) select(row);
      setError(message); setSavedRevision(undefined);
      if(issue.planField && row) {
        setPlanFocus({...issue.planField,row});
      } else {
        setPlanFocus(undefined);
        requestAnimationFrame(()=>{
          const target=form.current?.querySelector<HTMLElement>('[data-field="'+key+'"]') ?? document.getElementById(errorId);
          target?.focus();
        });
      }
      return;
    }
    pending.current=true; setSaving(true);setError("");
    try {
      const saved=await saveRevision(p);
      try { sessionStorage.setItem("mes.parameters.edit."+section,JSON.stringify(saved)); } catch { /* IndexedDB committed. */ }
      if(active.current) {
        setProfile(saved);setRevisions(prev=>[...prev.filter(x=>x.id!==saved.id || x.revision!==saved.revision),saved]);
        setSavedRevision(saved.revision);
      }
    } catch(e) {
      if(active.current) {setError((e as Error).message || "Revisi belum tersimpan.");setVersion(v=>v+1);}
    } finally {pending.current=false;if(active.current)setSaving(false);}
  }
  const routeQuery=window.location.hash.split("?")[1];
  const editor={profile:p,selected,select,replace:(rows:Profile["rows"])=>edit({...p,rows})};
  return <div className="parameter-module">
    <nav className="module-links" aria-label={t("Bagian Set Parameter")}>{Object.entries(sections).map(([id,label])=><a key={id} aria-current={section===id?"page":undefined} href={"#set-parameter/"+id+(routeQuery?"?"+routeQuery:"")}>{t(label)}</a>)}</nav>
    <section className="panel param-context">
      <div className="panel-heading"><h2>{t(sections[section])}</h2><span className="draft-label">{t("Draf lokal")}</span></div>
      <p className="meta">{t(explanations[section])} {t("Draf tersimpan di browser ini.")}</p>
      {section==="alur" && <TechnicsCatalog initialModel={model} profiles={profiles} current={p} open={open} disabled={loading || saving}/>}
      {section!=="alur" && <div className="param-picker"><label>{t("Profil tersimpan")}<select value={current ? p.id : ""} disabled={loading || saving}
        onChange={e=>{const next=profiles.find(x=>x.id===e.target.value);if(next)open(next);}}>
        <option value="" disabled>{t(loading ? "Memuat profil…" : "Pilih profil")}</option>
        {profiles.map(x=><option key={x.id} value={x.id}>{x.name} · {x.owner} · R{x.revision}</option>)}</select></label>
        <button type="button" className="secondary" disabled={saving} onClick={()=>open(newProfile(section))}><Icon name="plus" size={16}/>{t("Profil baru")}</button>
        {current && (changed || current.revision>p.revision) && <button type="button" className="secondary" disabled={saving || loading} onClick={()=>open(current)}>{t("Buka revisi terbaru")}</button>}
      </div>}
      {section==="alur" && current && current.revision>p.revision && <button type="button" className="secondary" onClick={()=>open(current)}>{t("Buka revisi terbaru")}</button>}
    </section>
    {loading && <LoadStatus label="Memuat profil…"/>}
    {(section!=="alur" || showPlan) && <form ref={form} onSubmit={submit} onKeyDown={e=>{if((e.nativeEvent.isComposing||e.keyCode===229)&&e.key==="Enter")e.preventDefault();}} noValidate>
      <fieldset disabled={saving || loading} className="param-body">
        <section className="panel"><div className="panel-heading"><h2>{t(section==="alur" ? "Technical process plan" : "Identitas profil")}</h2><span className="meta">{p.revision ? t("Revisi {revision}",{revision:number(p.revision)}) : t("Profil baru")}</span></div>
          <div className="param-fields"><label>{t(section==="alur" ? "Process Name (plan)" : "Nama profil")}<input required maxLength={100} data-field="name" value={p.name} onChange={e=>edit({...p,name:e.target.value})}/></label>
          <label>{t(section==="station" ? "Identitas station" : "Model meter")}<input required maxLength={80} data-field="owner" value={p.owner} onChange={e=>edit({...p,owner:e.target.value})}/></label>
          {section==="alur" && <><label>{t("Process Name English")}<input value={p.values.english||""} onChange={e=>edit({...p,values:{...p.values,english:e.target.value}})}/></label>
          <label>{t("Kelompok model")}<input value={p.values.group||""} onChange={e=>edit({...p,values:{...p.values,group:e.target.value}})}/></label></>}</div>
        </section>
        {section==="resep" && <RecipeEditor {...editor}/>}
        {section==="station" && <BenchEditor profile={p} update={(k,value)=>edit({...p,values:{...p.values,[k]:value}})}/>}
        {section==="alur" && <TechnicsEditor key={p.id} {...editor} select={id=>{setPlanFocus(undefined);select(id);}}
          revisions={revisions} planFocus={planFocus} errorId={errorId}/>}
      </fieldset>
      <div className="save-panel">
        {error && <p id={errorId} tabIndex={-1} className="alert" role="alert">{t(error)}</p>}
        {savedRevision!==undefined && <p className="notice" role="status">{t("Revisi {revision} tersimpan di browser ini.",{revision:number(savedRevision)})}</p>}
        <div className="param-save"><span className="meta">{t(changed ? "Ada perubahan pada formulir" : p.revision ? "Revisi tersimpan" : "Belum disimpan")}</span>
          <PendingButton type="submit" className="primary" busy={saving} disabled={loading || (!!base && !changed)}>{t("Simpan draf")}</PendingButton></div>
      </div>
    </form>}
    {history.length>0 && <details className="panel param-history"><summary>{t("Riwayat revisi ({qty})",{qty:number(history.length)})}</summary><ul>{history.map(x=><li key={x.revision}>
      <b>R{x.revision}</b><span>{x.name} · {x.owner}</span><time dateTime={x.savedAt}>{new Date(x.savedAt).toLocaleString(locale)}</time>
      <button type="button" className="secondary" disabled={saving} onClick={()=>open({...structuredClone(x),id:crypto.randomUUID(),name:x.name+" (salinan)",revision:0,savedAt:""})}>{t("Salin R{revision}",{revision:number(x.revision)})}</button>
    </li>)}</ul></details>}
  </div>;
}

