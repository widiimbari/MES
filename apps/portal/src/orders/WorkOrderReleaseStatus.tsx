import {planningWoUrl} from "../data";
import {statusLabel,useI18n} from "../i18n/Language";
import {orderStages,usePlanningData,type OrderStage} from "./planning";

type Order={id:string;order_no:string;status:string};
const stages:Readonly<Record<string,OrderStage>>={Draft:"Disiapkan",Released:"Dirilis",InProduction:"Berjalan",Completed:"Selesai",Closed:"Ditutup",Cancelled:"Dibatalkan"};

export function WorkOrderReleaseStatus({wo,showStages=false}:{wo:string;showStages?:boolean}){
  const {t}=useI18n();
  const {data,error,refresh}=usePlanningData<{items:Order[]}>(wo?"planning/work-orders?"+new URLSearchParams({order_no:wo}):null);
  const match=data?.items.find(row=>row.order_no===wo);
  return <div>
    {showStages&&<ol className="pp-stages" aria-label={t("Tahap WO")}>{orderStages.map(stage=>
      <li key={stage} aria-current={match&&stage===stages[match.status]?"step":undefined}>{t(stage)}</li>)}</ol>}
    <p className="meta" role="status"><strong>{t("Status WO")}: </strong>
      {t(!wo?"Pilih WO":error?"Status WO belum dapat dimuat.":!data?"Memuat detail WO…":match?statusLabel(match.status):"WO tidak ditemukan di Planning.")}{" · "}
      <a className="text-action" href={planningWoUrl(match?.id)}>{t("Tinjau di Planning")}</a>
      {wo&&(error||!showStages)&&<> · <button type="button" className="text-action" onClick={refresh}>{t(error?"Coba lagi":"Muat ulang")}</button></>}
    </p>
  </div>;
}
