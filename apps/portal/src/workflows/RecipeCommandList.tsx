import {useId} from "react";
import {useI18n} from "../i18n/Language";
import {
  executionProfileEntries,
  explicitCommandItem,
  fromRecipeCommands,
  recipeItemIdentity,
  type ApiRecipeCommand,
  type ApiRecipeItem,
  type RecipeExecutionProfile,
} from "../parameters/commandSequence";
import "./engineering-order-route.css";

export function RecipeExecutionProfileView({profile,compact=false}:{profile?:RecipeExecutionProfile|null;compact?:boolean}){
  const {t}=useI18n();
  const entries=executionProfileEntries(profile);
  if(!entries.length)return null;
  return <div className={compact?"eng-exec-box eng-exec-compact":"eng-exec-box"} data-execution-profile="bound">
    <p className="eng-exec-title">{t("Profil eksekusi terikat resep")}</p>
    <dl className="eng-exec-meta">
      {entries.map(entry=><div key={entry.key}>
        <dt>{t(entry.label)}</dt>
        <dd>{entry.code?<code>{entry.value}</code>:entry.value}</dd>
      </div>)}
    </dl>
  </div>;
}

export function RecipeItemMeta({item,items,compact=false}:{item:ApiRecipeItem;items:readonly ApiRecipeItem[];compact?:boolean}){
  const {t,number}=useI18n();
  const meta=recipeItemIdentity(item,items);
  const evaluator=item.evaluator_code
    ?(item.evaluator_version!=null?`${item.evaluator_code} v${item.evaluator_version}`:item.evaluator_code)
    :null;
  if(meta.mesId===null&&meta.sourceId===null&&meta.position===null&&meta.dependsOnItemId===null&&meta.triggerMode===null&&evaluator===null)return null;
  return <dl className={compact?"eng-item-meta eng-item-meta-compact":"eng-item-meta"} data-item-identity={meta.mesId??undefined}>
    {meta.mesId!==null&&<div><dt>{t("ID MES")}</dt><dd><code>#{meta.mesId}</code></dd></div>}
    {meta.sourceId!==null&&<div><dt>{t("ID sumber")}</dt><dd><code>{meta.sourceId}</code></dd></div>}
    {meta.position!==null&&<div><dt>{t("Posisi item")}</dt><dd>{number(meta.position)}</dd></div>}
    {evaluator!==null&&<div><dt>{t("Evaluator")}</dt><dd><code>{evaluator}</code></dd></div>}
    {meta.dependsOnItemId!==null&&<div><dt>{t("Bergantung pada")}</dt><dd>
      <code>#{meta.dependsOnItemId}</code>
      {meta.dependsOnItem&&<> · {meta.dependsOnItem.code}{meta.dependsOnItem.position!=null?` (${t("Posisi")} ${number(meta.dependsOnItem.position)})`:""}</>}
      {meta.triggerMode&&<> · {meta.triggerMode}</>}
    </dd></div>}
    {meta.dependsOnItemId===null&&meta.triggerMode!==null&&<div><dt>{t("Mode pemicu")}</dt><dd>{meta.triggerMode}</dd></div>}
  </dl>;
}

export function RecipeCommandList({commands,items,compact=false}:{commands:readonly ApiRecipeCommand[];items?:readonly ApiRecipeItem[];compact?:boolean}){
  const {t,number}=useI18n();
  const captionId=useId();
  const rows=fromRecipeCommands(commands);
  if(!rows.length)return null;
  return <details className={compact?"eng-order-recipe-details":"form-disclosure"}>
    <summary>{t("Parameter List")} · {t("{count} perintah",{count:number(rows.length)})}</summary>
    <p className="eng-cmd-note">{t("Urutan mengikuti posisi numerik MES (nomor asal PIMS termasuk 0, ID berulang, dan nol di depan dipertahankan; satuan Wait Time mentah tidak diasumsikan; ID MES terpisah dari ID sumber dan tautan item hanya dari test_item_id eksplisit).")}</p>
    <div className="eng-cmd-scroll" tabIndex={0} role="region" aria-labelledby={captionId}>
      <table className="eng-cmd-table">
        <caption id={captionId} className="sr-only">{t("Parameter List")}</caption>
        <thead>
          <tr>
            <th scope="col">{t("Urutan MES")}</th>
            <th scope="col">{t("ID baris asal")}</th>
            <th scope="col">{t("CMDGROUP")}</th>
            <th scope="col">{t("Execution Order")}</th>
            <th scope="col">{t("Command ID")}</th>
            <th scope="col">{t("Command title")}</th>
            <th scope="col">{t("Execution Way")}</th>
            <th scope="col">{t("Data Length")}</th>
            <th scope="col">{t("Write Data")}</th>
            <th scope="col">{t("Wait Time")}</th>
            <th scope="col">{t("Control ID")}</th>
            <th scope="col">{t("ID MES")}</th>
            <th scope="col">{t("Item uji terikat")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(cmd=>{
            const link=explicitCommandItem(cmd,items);
            return <tr key={cmd.rowId+"/"+cmd.position}>
              <th scope="row">{number(cmd.position)}</th>
              <td>{cmd.sourceId?<code>{cmd.sourceId}</code>:"—"}</td>
              <td>{cmd.commandGroup !== null ? cmd.commandGroup : "—"}</td>
              <td>{cmd.sourceOrder!==null?cmd.sourceOrder:"—"}</td>
              <td><code>{cmd.commandCode||"—"}</code></td>
              <td>{cmd.commandTitle||"—"}</td>
              <td>{cmd.executionWay||"—"}</td>
              <td>{cmd.dataLength!==null?cmd.dataLength:"—"}</td>
              <td>{cmd.writeData!==""?<code>{cmd.writeData}</code>:"—"}</td>
              <td>{cmd.waitTimeRaw!==""?(cmd.waitTimeUnit==="ms"?`${cmd.waitTimeRaw} ms`:cmd.waitTimeRaw):"—"}</td>
              <td>{cmd.controlId||"—"}</td>
              <td>{cmd.mesId!==null?<code>#{cmd.mesId}</code>:"—"}</td>
              <td>{link?<><code>#{link.mesId}</code>{link.item?<> · {link.item.code}</>:null}</>:"—"}</td>
            </tr>;
          })}
        </tbody>
      </table>
    </div>
  </details>;
}
