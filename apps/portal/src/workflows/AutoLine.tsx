import {useState,type FormEvent} from "react";
import {laserStationPath,packingListPath,repairStationPath,testStationPath} from "../factoryModules";
import {Grid} from "../components/table/Grid";
import {useI18n} from "../i18n/Language";
import {processes} from "../parameters/catalog";
import {
  demoUnits,finishLineStep,isAutoLine,lineGroups,newLineExample,packingStart,startLineStep,type ExampleOutcome,type LineExample,
} from "./autoLineDemo";

const storageKey="mes.autoline-example.v1";
const exampleRecipes:Record<number,string>={9:"FCT",10:"Calibration",15:"Accuracy / ErrCheck"};
const unitChecks=[7,14,20];
const labels:Record<ExampleOutcome,string>={PASS:"PASS",NG:"NG","Gangguan alat":"Gangguan alat"};

function loadExamples():LineExample[] {
  const initial=demoUnits.map(unit=>newLineExample(unit.start));
  try {
    const saved=JSON.parse(sessionStorage.getItem(storageKey)??"null");
    return Array.isArray(saved) && saved.length===initial.length && saved.every(item=>item && Number.isInteger(item.next) &&
      item.next>=1 && item.next<=packingStart && ["ready","busy","hold"].includes(item.state) && Array.isArray(item.results))?saved:initial;
  } catch {
    return initial;
  }
}

function stationMode(step:number) {
  return step>=packingStart?"Packing App":isAutoLine(step)?"Dipicu PLC":"Manual";
}

function evidence(step:number,t:(text:string,values?:Record<string,string|number>)=>string) {
  if(step>=packingStart)return t("Catatan packing");
  if(exampleRecipes[step])return t("Schema {name}",{name:exampleRecipes[step]});
  if(unitChecks.includes(step))return t("Cek identitas atau status");
  return t("Status proses");
}

function status(example:LineExample,step:number) {
  if(step>=packingStart)return example.next===packingStart?"Serah terima ke Packing App":"Menunggu final inspection";
  if(step<example.next)return "Lulus";
  if(step>example.next)return "Menunggu tahap sebelumnya";
  return example.state==="busy"?"Sedang berjalan":example.state==="hold"?"Tertahan":"Siap dijalankan";
}

export function AutoLine() {
  const {t,locale}=useI18n();
  const [examples,setExamples]=useState(loadExamples);
  const [unitIndex,setUnitIndex]=useState(1);
  const [selection,setSelection]=useState(()=>examples[1].next);
  const unit=demoUnits[unitIndex];
  const example=examples[unitIndex];
  const group=lineGroups.find(item=>selection>=item.start && selection<=item.end)??lineGroups[0];
  const [code,name]=processes[selection-1];
  const stepStatus=status(example,selection);
  const canStart=selection===example.next && selection<packingStart && example.state==="ready";
  const canFinish=selection===example.next && example.state==="busy";
  const canPack=example.next===packingStart && selection>=packingStart;
  const latest=example.results.at(-1);
  function store(next:LineExample) {
    const values=examples.map((value,index)=>index===unitIndex?next:value);
    setExamples(values);
    try {sessionStorage.setItem(storageKey,JSON.stringify(values));} catch { /* The active example still works. */ }
  }
  function finish(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const outcome=String(new FormData(event.currentTarget).get("outcome")) as ExampleOutcome;
    const next=finishLineStep(example,selection,outcome);
    store(next);
    setSelection(next.next);
  }
  return <>
    <section className="panel workflow-panel">
      <div className="panel-heading"><h2>{t("Rute lini perakitan")}</h2><span className="draft-label">{t("Simulasi UI")}</span></div>
      <p className="meta">{t("27 proses dari diagram lini. Mode station dan schema di bawah adalah contoh untuk verifikasi pilot.")}</p>
      <div className="fields"><label>{t("Unit contoh")}<select value={unitIndex} onChange={event=>{
        const index=Number(event.target.value);
        setUnitIndex(index);
        setSelection(examples[index].next);
      }}>
        {demoUnits.map((item,index)=><option key={item.barcode} value={index}>{t(item.label)} · {item.barcode}</option>)}
      </select></label></div>
      <dl className="workflow-facts">
        <div><dt>{t("Work order")}</dt><dd>{unit.wo}</dd></div>
        <div><dt>{t("Barcode")}</dt><dd>{unit.barcode}</dd></div>
        <div><dt>{t("Progres sebelum packing")}</dt><dd>{t("{done} dari 25 proses lulus",{done:example.next-1})}</dd></div>
        <div><dt>{t("Tahap aktif")}</dt><dd>{processes[example.next-1][1]}</dd></div>
      </dl>
      <div className="autoline-phases" role="group" aria-label={t("Bagian alur produksi")}>
        {lineGroups.map(item=><button key={item.label} type="button" className="secondary" aria-pressed={item===group}
          onClick={()=>setSelection(example.next>=item.start && example.next<=item.end?example.next:item.start)}>
          {t(item.label)}<span>PRC-{String(item.start).padStart(2,"0")}–{String(item.end).padStart(2,"0")}</span>
        </button>)}
      </div>
    </section>
    {latest && <p className={latest.outcome==="PASS"?"notice":"alert"} role="status">
      {processes[latest.step-1][0]} · {t(labels[latest.outcome])}.{" "}
      {t(example.state==="hold"?"Unit tertahan di station ini.":example.next===packingStart?"Rute contoh siap diserahkan ke Packing App.":"Tahap berikutnya sudah siap.")}
    </p>}
    <div className="workflow-layout autoline-workspace">
      <section className="panel workflow-panel">
        <div className="panel-heading"><h2>{t("Proses {group}",{group:t(group.label)})}</h2></div>
        <Grid headers={["Proses","Mode contoh","Status unit"]}>
          {processes.slice(group.start-1,group.end).map(([id,station],index)=>{
            const step=group.start+index;
            return <tr key={id} data-selected={selection===step}>
              <th scope="row"><button className="text-action autoline-station" type="button" aria-pressed={selection===step} onClick={()=>setSelection(step)}>
                <span>{id}</span> {station}
              </button></th>
              <td>{t(stationMode(step))}</td><td>{t(status(example,step))}</td>
            </tr>;
          })}
        </Grid>
      </section>
      <section className="panel workflow-panel">
        <div className="panel-heading"><h2>{name}</h2><span className="draft-label">{code}</span></div>
        <dl className="workflow-facts">
          <div><dt>{t("Mode contoh")}</dt><dd>{t(stationMode(selection))}</dd></div>
          <div><dt>{t("Bukti proses")}</dt><dd>{evidence(selection,t)}</dd></div>
          <div><dt>{t("Status unit")}</dt><dd>{t(stepStatus)}</dd></div>
        </dl>
        {canStart && <button type="button" className="primary" onClick={()=>store(startLineStep(example,selection))}>
          {t(isAutoLine(selection)?"Simulasikan trigger PLC":"Mulai proses manual")}
        </button>}
        {canFinish && <form onSubmit={finish}>
          <p className="meta">{t(isAutoLine(selection)?"BUSY · Menunggu hasil siklus PLC contoh.":"Proses manual contoh sedang berjalan.")}</p>
          <div className="fields"><label>{t("Hasil contoh")}<select name="outcome">
            {(Object.keys(labels) as ExampleOutcome[]).map(value=><option key={value} value={value}>{t(labels[value])}</option>)}
          </select></label></div>
          <div className="form-actions"><button className="primary">{t("Catat hasil contoh")}</button></div>
        </form>}
        {selection===example.next && example.state==="hold" && <p className="workflow-message">
          {t("Hasil {outcome} menahan unit di {code}.",{outcome:latest?t(labels[latest.outcome]):"",code})}{" "}
          <a className="text-action" href={"#"+repairStationPath}>{t("Buka Repair Station")}</a>
        </p>}
        {canPack && <a className="secondary" href={"#"+packingListPath}>{t("Buka Packing list")}</a>}
        {selection===19 && <div className="form-actions"><a className="secondary" href={"#"+laserStationPath}>{t("Buka Laser Validation")}</a></div>}
        {exampleRecipes[selection] && <div className="form-actions">
          <a className="secondary" href={"#"+testStationPath}>{t("Buka Test Station")}</a>
          <a className="text-action" href="#set-parameter/resep">{t("Lihat resep & titik uji")}</a>
        </div>}
      </section>
    </div>
    {example.results.length>0 && <section className="panel workflow-panel">
      <h2>{t("Riwayat contoh")}</h2>
      <Grid headers={["Waktu","Proses","Mode","Hasil"]}>
        {[...example.results].reverse().map(result=><tr key={result.step}>
          <td>{new Date(result.time).toLocaleTimeString(locale)}</td><th scope="row">{processes[result.step-1].join(" · ")}</th>
          <td>{t(stationMode(result.step))}</td><td>{t(labels[result.outcome])}</td>
        </tr>)}
      </Grid>
    </section>}
  </>;
}
