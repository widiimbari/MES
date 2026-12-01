import { useState, type FormEvent } from "react";
import { useI18n } from "../i18n/Language";
import {Grid} from "../components/table/Grid";
import { statusLabels } from "./ngCaseFlow";
import { advanceDemo, demoUrl, emptyDemo, example, expectedCommand, restoreDemo, scenarioStatus, stageComplete, stageOrder, stages, type Stage } from "./scenarioRun";

const storageKey = "mes.owner-scenario.v1";
const roles = {
  incoming: "Warehouse / IQC", wo: "PPIC", mr: "PPIC", release: "Warehouse", receipt: "Production", start: "Production",
  test: "Test Station", ng: "Quality", repair: "Repair Station", review: "Quality", retest: "Test Station",
  packing: "Warehouse", oqc: "Quality", shipment: "Warehouse", trace: "Quality", report: "Reports",
};
const descriptions = {
  incoming: "Hitung fisik dua lot PCB. IQC menerima satu lot dan menahan lot kedua.",
  wo: "Buat WO untuk dua meter HXE12CP. Alokasi menerbitkan barcode dan serial untuk setiap meter.",
  mr: "PPIC mengajukan kebutuhan dua PCB untuk produksi harian dari WO dan revisi BOM ini.",
  release: "Keluarkan dua PCB dari lot yang lolos IQC untuk MR ini.",
  receipt: "Produksi memeriksa jumlah fisik dari gudang sebelum mengonfirmasi serah terima.",
  start: "Jalankan WO contoh setelah material diterima. Uji dijalankan pada Functional Unit.",
  test: "Catat hasil Functional Unit. Unit pertama PASS. Unit kedua gagal pemeriksaan komunikasi.",
  ng: "Quality menahan unit NG. Ikuti kasus yang sama di Repair Station dan verifikasi Quality.",
  repair: "Perbaiki konektor komunikasi dan serahkan hasil untuk verifikasi Quality.",
  review: "Quality meninjau tindakan perbaikan dan memberikan izin retest.",
  retest: "Jalankan ulang pemeriksaan komunikasi pada unit yang sama setelah Quality memberi izin.",
  packing: "Packing list mengikat kedua serial ke satu box dan satu pallet.",
  oqc: "Quality memeriksa hasil packing dan mencatat keputusan sebelum pengiriman.",
  shipment: "Konfirmasi jumlah kirim dari packing list yang sudah lulus OQC.",
  trace: "Telusuri serial dari lot PCB sampai surat jalan pengiriman.",
  report: "Output menghitung unit yang sudah lulus. FPY memakai hasil uji pertama, termasuk NG yang kemudian lulus retest.",
};

function loadDemo() {
  try { return restoreDemo(sessionStorage.getItem(storageKey)); }
  catch { return emptyDemo; }
}

export function OwnerScenario({ stage, barcode }: { stage: Stage; barcode: string }) {
  const { t, number, percent } = useI18n();
  const [state, setState] = useState(loadDemo);
  const [error, setError] = useState("");
  const status = scenarioStatus(state);
  const next = expectedCommand(state);
  const action = next?.stage === stage ? next : undefined;
  const complete = stageComplete(state, stage);
  const readOnly = stage === "report" || stage === "trace" || stage === "ng";
  const blocked = !readOnly && !complete && !action;
  const nextStage = next?.stage ?? "report";
  const followup = stage === "test" && nextStage === "repair" ? "ng" : nextStage;
  const selected = example.units.find(unit => unit.barcode === barcode) ?? example.units[0];
  const released = (step: Stage) => stageComplete(state, step);
  const firstResult = (index: number) => !status.tested ? "—" : index === 0 ? "PASS" : "NG · Hold";
  const finalResult = (index: number) => !status.tested ? "—" : index === 0 || status.retested ? "PASS" : statusLabels[state.ng!.status];

  function commit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!action) return;
    const quantity = Number(new FormData(event.currentTarget).get("quantity"));
    try {
      const updated = advanceDemo(state, action.label, quantity);
      setState(updated);
      try { sessionStorage.setItem(storageKey, JSON.stringify(updated)); } catch { /* Keep the active scenario in memory. */ }
      setError("");
    } catch (failure) {
      setError((failure as Error).message);
    }
  }

  const documentRows = [
    ["Incoming & IQC", released("incoming") ? `${example.receipt} / ${example.lot}` : "", "incoming"],
    ["Work Order", released("wo") ? `${example.wo} / ${example.model}` : "", "wo"],
    ["MR Harian", released("mr") ? example.mr : "", "mr"],
    ["Material Release", released("release") ? `${example.lot} · ${number(status.released)}` : "", "release"],
    ["Terima Material (MR)", released("receipt") ? `${example.mr} · ${number(status.received)}` : "", "receipt"],
    ["Mulai Produksi", released("start") ? example.route : "", "start"],
    ["Uji pertama", status.tested ? firstResult(example.units.indexOf(selected)) : "", "test"],
    ["Retest", selected === example.units[1] && status.retested ? "PASS" : "", "retest"],
    ["Packing list", released("packing") ? `${example.packing} / ${example.box} / ${example.pallet}` : "", "packing"],
    ["Barang Jadi (OQC)", released("oqc") ? "PASS" : "", "oqc"],
    ["Pengiriman barang jadi", released("shipment") ? example.shipment : "", "shipment"],
  ] as const;

  return <div className="grid gap-4" aria-label={t("Demo alur pabrik")}>
    <section className="panel workflow-panel" aria-labelledby="owner-demo-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h2 id="owner-demo-title">{t("Demo alur pabrik")}</h2><p className="meta mt-1">{t("Data contoh tersimpan di tab ini. Skenario mengikuti dua meter dari incoming sampai pengiriman.")}</p></div>
        <a className="secondary" href="#beranda">{t("Keluar dari demo")}</a>
      </div>
      <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2" aria-label={t("Referensi demo")}>
        <span>{t("Barang masuk")} <b>{example.receipt}</b></span>
        {released("wo") && <a className="text-action" href={demoUrl("wo")}>WO {example.wo}</a>}
        {released("mr") && <a className="text-action" href={demoUrl("mr")}>MR {example.mr}</a>}
        {released("packing") && <a className="text-action" href={demoUrl("packing")}>PL {example.packing}</a>}
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        {stage !== "report" && <a className="secondary" href={demoUrl("report")}>{t("Laporan demo")}</a>}
        {stage !== "trace" && <a className="secondary" href={demoUrl("trace")}>{t("Telusuri unit")}</a>}
        {status.tested > 0 && stage !== "packing" && <a className="secondary" href={demoUrl("packing")}>{t("Cek kesiapan packing")}</a>}
      </div>
      <details className="mt-4">
        <summary className="cursor-pointer w-fit">{t("Lihat semua tahap demo")}</summary>
        <ol className="mt-3 flex list-none flex-wrap gap-2 p-0">
          {stageOrder.map(item => <li key={item}><a className={item === stage ? "primary" : "secondary"} href={demoUrl(item)} aria-current={item === stage ? "step" : undefined}>{t(stages[item].label)}</a></li>)}
        </ol>
      </details>
    </section>

    <section className="panel workflow-panel" aria-label={t(stages[stage].label)} key={stage}>
      <p className="meta">{t(roles[stage])}</p>
      <p className="mb-4">{t(descriptions[stage])}</p>

      {["incoming", "release", "receipt"].includes(stage) && <Grid headers={["Lot", "Material", "Jumlah fisik", "Stok tersedia", "Hold", "Keluar", "Diterima Produksi"]}>
        <tr><th scope="row">{example.lot}</th><td>{example.material}</td><td>{status.counted ? number(status.target) : "—"}</td><td>{number(status.available)}</td><td>—</td><td>{number(status.released)}</td><td>{number(status.received)}</td></tr>
        <tr><th scope="row">{example.heldLot}</th><td>{example.material}</td><td>{status.counted ? number(1) : "—"}</td><td>—</td><td>{number(status.held)}</td><td>—</td><td>—</td></tr>
      </Grid>}
      {["wo", "mr", "start"].includes(stage) && <Grid headers={["Model meter", "BOM", "Revisi rute", "Target", "Kebutuhan PCB"]}>
        <tr><th scope="row">{example.model}</th><td>{example.bom}</td><td>{example.route}</td><td>{number(status.target)}</td><td>{number(status.target)}</td></tr>
      </Grid>}
      {released("wo") && ["wo", "test", "retest", "packing", "report"].includes(stage) && <div className="mt-4">
        <Grid headers={["Barcode", "Serial", "Uji pertama", "Status terkini"]}>{example.units.map((unit, index) => <tr key={unit.barcode}>
          <th scope="row"><a className="text-action" href={demoUrl("trace", unit.barcode)}>{unit.barcode}</a></th><td>{unit.serial}</td><td>{t(firstResult(index))}</td><td>{t(finalResult(index))}</td>
        </tr>)}</Grid>
      </div>}
      {state.ng && ["test", "ng", "repair", "review", "retest"].includes(stage) && <div className="mt-4">
        <p className="meta mb-2"><a className="text-action" href={demoUrl("trace", state.ng.barcode)}>{state.ng.barcode}</a> · {t(state.ng.defect)} · <strong>{t(statusLabels[state.ng.status])}</strong></p>
        <Grid headers={["Peran", "Tindakan", "Catatan"]}>{state.ng.events.map((event, index) => <tr key={index}><td>{t(event.actor)}</td><td>{t(event.label)}</td><td>{t(event.note)}</td></tr>)}</Grid>
      </div>}
      {released("packing") && ["packing", "oqc", "shipment"].includes(stage) && <Grid headers={["Packing list", "Box", "Pallet", "Jumlah", "OQC", "Surat jalan"]}>
        <tr><th scope="row">{example.packing}</th><td>{example.box}</td><td>{example.pallet}</td><td>{number(status.packed)}</td><td>{released("oqc") ? t("PASS") : t("Menunggu OQC")}</td><td>{released("shipment") ? example.shipment : "—"}</td></tr>
      </Grid>}
      {stage === "report" && <dl className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        {[["Output / Target", `${number(status.output)} / ${number(status.target)}`], ["NG terbuka", number(status.openNg)], ["FPY", status.tested ? percent(status.firstPass / status.tested) : "—"], ["Unit dikirim", number(status.shipped)]].map(([label, value]) => <div className="metric" key={label}><dt className="meta">{t(label)}</dt><dd className="m-0"><strong>{value}</strong></dd></div>)}
      </dl>}
      {stage === "trace" && (released("wo") ? <>
        <nav className="mb-4 flex flex-wrap gap-2" aria-label={t("Serial contoh")}>{example.units.map(unit => <a className={selected === unit ? "primary" : "secondary"} aria-current={selected === unit ? "true" : undefined} key={unit.barcode} href={demoUrl("trace", unit.barcode)}>{unit.serial}</a>)}</nav>
        <p className="meta mb-3">{selected.barcode} · {selected.serial}</p>
        <Grid headers={["Tahap", "Referensi demo"]}>{documentRows.filter(([, value]) => value).map(([label, value, step]) => <tr key={step}><th scope="row"><a className="text-action" href={demoUrl(step)}>{t(label)}</a></th><td>{t(value)}</td></tr>)}</Grid>
      </> : <p className="meta">{t("Barcode dan serial tersedia setelah WO dibuat.")}</p>)}

      {blocked && <p className="alert mt-4" role="status">{t(stage === "packing" && status.openNg ? "Packing ditahan sampai unit lulus retest." : stage === "shipment" && status.packed ? "Pengiriman ditahan sampai OQC lulus." : "Tahap sebelumnya belum lengkap.")}</p>}
      {complete && <p className="notice mt-4" role="status">{t("Tahap tersimpan di demo.")}</p>}
      {stage === "ng" && !status.tested && <p className="meta">{t("Belum ada hasil uji pertama.")}</p>}
      {action && <form className="form-actions" onSubmit={commit} key={action.label}>
        {"quantity" in action && <label className="block w-44">{t("Jumlah fisik")} <span className="meta">({t("contoh {qty}", {qty: number(action.quantity)})})</span><input className="w-full" required type="number" min="1" step="1" name="quantity" onChange={() => setError("")}/></label>}
        <button className="primary" type="submit">{t(action.label)}</button>
        {error && <p className="alert" role="alert">{t(error)}</p>}
      </form>}
      {!action && followup !== stage && <div className="form-actions"><a className="primary" href={demoUrl(followup)}>{t("Buka {name}", { name: t(stages[followup].label) })}</a></div>}
    </section>
  </div>;
}
