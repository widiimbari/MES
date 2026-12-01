import {useEffect,useId,useState,type FormEvent} from "react";
import {LoadStatus} from "../Feedback";
import {useI18n} from "../i18n/Language";
import {Grid} from "../components/table/Grid";
import {readRevisions,type Profile} from "../parameters/profiles";
import {describeControl,isSupportedControl,ordered,procedureCode,procedureName} from "../parameters/technics";
import {WorkspacePanel} from "./WorkspacePanel";

const ref=(profile:Profile)=>profile.id+"@"+profile.revision;
const sameModel=(a:string,b:string)=>a.trim().toLowerCase()===b.trim().toLowerCase();

function RouteReview({route,revisions}:{route:Profile;revisions:Profile[]}) {
  const {t,number}=useI18n();
  const byRef=new Map(revisions.map(profile=>[ref(profile),profile]));
  const rows=ordered(route.rows.filter(row=>!row.values.parent))
    .flatMap(row=>[row,...ordered(route.rows.filter(child=>child.values.parent===row.id))]);
  const unlinked=t("Belum diikat");
  const unresolved=t("Referensi revisi belum tersedia");
  function revisionFor(reference:string,section:Profile["section"]) {
    const profile=byRef.get(reference);
    if(profile?.section!==section)return;
    if(section==="station" || sameModel(profile.owner,route.owner))return profile;
  }
  function describe(reference:string|undefined,section:"station"|"resep") {
    if(!reference)return unlinked;
    const profile=revisionFor(reference,section);
    if(!profile)return unresolved;
    return profile.name+" · R"+number(profile.revision)+(section==="station" && profile.values.mode?" · "+t(profile.values.mode):"");
  }
  const hasUnsupportedControl=rows.some(row=>Boolean(row.values.control && !isSupportedControl(row.values.control)));
  return <>
    <p className="notice workspace-feedback" role="status">
      {t("Pratinjau revisi {revision} untuk {model}. Publikasi menunggu API rilis.",{revision:number(route.revision),model:route.owner})}
    </p>
    {hasUnsupportedControl&&<p className="alert workspace-feedback" role="alert">
      {t("Ada langkah dengan Flow Control di luar 0, 1, atau 2 dari data lama. Ubah ke Control 0, 1, atau 2 sebelum merilis.")}
    </p>}
    <Grid caption="Konfigurasi per langkah" headers={["Kode dan nama proses","Flow Control","Station & bench","Resep & titik uji","Function Plan"]}>
      {rows.map(row=>{
        const control=row.values.control;
        const source=row.functionRef;
        const linkedFunction=source && revisionFor(source.routeId+"@"+source.revision,"alur")?.rows.find(step=>step.id===source.rowId)?.functionPlan;
        const unsupported=Boolean(control && !isSupportedControl(control));
        return <tr key={row.id}>
          <th scope="row">{procedureCode(row)} · {t(procedureName(row))}</th>
          <td>{unsupported?<span className="status status-warning">{describeControl(control,t)}</span>:describeControl(control,t)}</td>
          <td>{describe(row.values.stationRef,"station")}</td>
          <td>{describe(row.values.recipeRef,"resep")}</td>
          <td>{row.functionPlan?.name ?? linkedFunction?.name ?? (source?unresolved:unlinked)}</td>
        </tr>;
      })}
    </Grid>
  </>;
}

export function ReleaseConfiguration() {
  const {t,number}=useI18n();
  const id=useId();
  const [drafts,setDrafts]=useState<Profile[]>();
  const [failed,setFailed]=useState(false);
  const [route,setRoute]=useState("");
  const [reviewed,setReviewed]=useState(false);
  useEffect(()=>{
    let active=true;
    readRevisions().then(items=>{if(active)setDrafts(items);},()=>{if(active)setFailed(true);});
    return ()=>{active=false;};
  },[]);
  const routes=drafts?.filter(profile=>profile.section==="alur")??[];
  const selected=routes.find(profile=>ref(profile)===route);
  function review(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(selected)setReviewed(true);
  }
  return <WorkspacePanel title="Tinjau konfigurasi" source="Draf lokal" actions={
    <a className="text-action" href="#set-parameter/alur">{t("Rute & kontrol")}</a>}>
    <p className="meta workspace-fields">{t("Pilih revisi rute. Pratinjau menampilkan resep, station, dan Function Plan yang diikat pada setiap langkah.")}</p>
    {failed ? <p className="alert workspace-feedback" role="alert">{t("Daftar draf tidak dapat dibaca. Periksa penyimpanan browser.")}</p>
      : !drafts ? <div className="workspace-fields"><LoadStatus/></div>
      : !routes.length ? <p className="empty workspace-feedback">{t("Simpan satu draf rute untuk memulai peninjauan.")}</p>
      : <form className="config-review-form" onSubmit={review}>
        <label htmlFor={id}>{t("Revisi rute")}
          <select id={id} name="route" value={route} required onChange={event=>{setRoute(event.target.value);setReviewed(false);}}>
            <option value="">{t("Pilih rute")}</option>
            {routes.map(profile=><option key={ref(profile)} value={ref(profile)}>{profile.owner} · {profile.name} · R{number(profile.revision)}</option>)}
          </select>
        </label>
        <button className="primary" type="submit">{t("Tinjau paket rilis")}</button>
      </form>}
    {reviewed && selected && drafts && <RouteReview route={selected} revisions={drafts}/>}
  </WorkspacePanel>;
}
