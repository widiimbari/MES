import {useI18n} from "./i18n/Language";
import {meterSpecUrl} from "./orders/planning";
import { useEffect, useId, useState, type FormEvent } from "react";
import { orderUrl, request, traceUrl, type Unit } from "./data";
import { Status } from "./Units";
import { Icon } from "./Icon";
import {LoadStatus} from "./Feedback";
import {DeliveryTrace, type DatabaseTrace} from "./orders/DeliveryTrace";
import { packingListPath, repairReviewPath } from "./factoryModules";

export function BarcodeLookup({ barcode = "", onSearch }: { barcode?: string; onSearch: (code: string) => void }) {
  const {t}=useI18n();
  const [text, setText] = useState(barcode);
  const [invalid,setInvalid]=useState(false);
  const errorId=useId();
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!text.trim()) {setInvalid(true);e.currentTarget.querySelector("input")?.focus();return;}
    setInvalid(false);onSearch(text.trim());
  }
  return <form className="lookup" noValidate onSubmit={submit}>
    <label>{t("Barcode unit")}<input required maxLength={64} value={text} aria-invalid={invalid||undefined} aria-describedby={invalid?errorId:undefined} onChange={e => {setInvalid(false);setText(e.target.value);}}
      placeholder={t("Pindai atau ketik barcode")} /></label>
    <button className="primary" type="submit"><Icon name="search" size={16}/>{t("Cari unit")}</button>
    {invalid&&<p className="field-error" id={errorId} role="alert">{t("Isi atau pindai barcode unit.")}</p>}
  </form>;
}

export function Trace({ barcode,databaseOnly=false }: { barcode: string;databaseOnly?:boolean }) {
  const {t}=useI18n();
  const [retry, setRetry] = useState(0);
  const [unit, setUnit] = useState<Unit>();
  const [databaseTrace, setDatabaseTrace] = useState<DatabaseTrace>();
  const [error, setError] = useState("");
  useEffect(() => {
    if (!barcode) return;
    const controller = new AbortController();
    setError("");
    setUnit(undefined);
    setDatabaseTrace(undefined);
    request<Unit | {source:"postgres"; data:DatabaseTrace}>("trace/" + encodeURIComponent(barcode), { signal: controller.signal })
      .then(result => {
        if (controller.signal.aborted) return;
        if ("source" in result) setDatabaseTrace(result.data);
        else if(databaseOnly)setError("Sumber data halaman ini belum terhubung.");
        else setUnit(result);
      })
      .catch(e => { if (!controller.signal.aborted) setError(e instanceof TypeError ? "Koneksi terputus. Ulangi pencarian." : e.message); });
    return () => controller.abort();
  }, [barcode, retry,databaseOnly]);
  return <>
    <section className="panel"><h2>{t("Cari berdasarkan barcode")}</h2>
      <BarcodeLookup barcode={barcode} onSearch={code => {
        if (code === barcode) setRetry(i => i + 1);
        else window.location.hash = traceUrl(code);
      }}/>
      {error && <p className="alert" role="alert">{t(error)}</p>}
      {barcode && !unit && !databaseTrace && !error && <LoadStatus label="Mencari unit…"/>}
    </section>
    {databaseTrace && <DeliveryTrace trace={databaseTrace}/>}
    {unit && <section className="panel"><div className="panel-heading"><h2>{unit.barcode}</h2><Status unit={unit}/></div>
      {unit.meter_type && <a className="text-action" href={meterSpecUrl(unit.meter_type)}>{t("Spesifikasi {type}",{type:unit.meter_type})}</a>}
      <dl className="details">{Object.entries({
        "Work order": unit.wo, "Model meter": unit.model, "Nomor seri": unit.serial, "Profil serial": unit.profile === "STS" ? "STS" : "Non-STS",
        "ID run": unit.run_id || t("Belum dimulai"), "Item uji": "STATUS_READY", "Harapan": "ON",
        "Aktual": unit.actual || t("Menunggu hasil"), "Gate packing simulasi": t(unit.simulated_gate ? "Terbuka" : "Tertahan"),
      }).map(([label, value]) => <div key={label}><dt>{t(label)}</dt><dd>{label==="Work order"?<a className="text-action" href={orderUrl(unit.wo,unit.barcode)}>{value}</a>:value}</dd></div>)}</dl>
      <div className="form-actions"><a className="secondary" href={"#"+packingListPath+"?"+new URLSearchParams({barcode:unit.barcode})}>{t("Periksa gate packing")}</a>
      {unit.outcome==="TEST_NG" && <a className="secondary" href={"#"+repairReviewPath+"?"+new URLSearchParams({barcode:unit.barcode})}>{t("Tinjau retest")}</a>}</div>
    </section>}
  </>;
}

