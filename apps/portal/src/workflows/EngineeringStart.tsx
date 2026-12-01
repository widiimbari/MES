import {useId,useRef,useState,type KeyboardEvent,type ReactNode} from "react";
import {Icon} from "../Icon";
import {engineeringOrderPath} from "../factoryModules";
import {useI18n} from "../i18n/Language";
import "./engineering.css";
import "./engineering-start.css";

const tasks=[
  {icon:"runs",label:"Buka rute model",path:"product-model",help:"Pilih model, lalu tinjau prosedur, urutan proses, dan kontrol tiap langkah."},
  {icon:"orders",label:"Rute per WO",path:engineeringOrderPath,help:"Pilih work order untuk memeriksa revisi rute yang dipakai."},
  {icon:"settings",label:"Konfigurasi Uji",path:"set-parameter/resep",help:"Periksa resep, titik uji, dan station untuk langkah pengujian."},
] as const;

export function EngineeringStart(){
  const {t}=useI18n();
  const titleId=useId();
  return <nav className="engineering-start" aria-labelledby={titleId}>
    <h2 id={titleId}>{t("Alur Engineering")}</h2>
    <ul className="engineering-start-tasks">
      {tasks.map(({icon,label,path,help})=><li key={path}>
        <a href={"#"+path} className={"engineering-task"+(path==="product-model"?" engineering-task-primary":"")}
          aria-labelledby={titleId+"-"+icon} aria-describedby={titleId+"-"+icon+"-help"}>
          <span className="engineering-task-icon"><Icon name={icon} size={23}/></span>
          <span className="engineering-task-label" id={titleId+"-"+icon}>{t(label)}</span>
          <span className="engineering-task-help" id={titleId+"-"+icon+"-help"}>{t(help)}</span>
          <span className="engineering-task-arrow"><Icon name="arrow" size={18}/></span>
        </a>
      </li>)}
    </ul>
    <a className="engineering-start-reference" href="#engineering/models/product-master"
      aria-labelledby={titleId+"-master"} aria-describedby={titleId+"-master-help"}>
      <Icon name="guide" size={18}/>
      <strong id={titleId+"-master"}>{t("Master Data")}</strong>
      <span id={titleId+"-master-help"}>{t("Referensi produk, proses, dan fungsi uji.")}</span>
      <Icon name="arrow" size={16}/>
    </a>
  </nav>;
}

const registers=["Model produk","Resep & titik uji"] as const;

export function EngineeringRegisters({models,recipes}:{models:ReactNode;recipes:ReactNode}){
  const {t}=useI18n();
  const id=useId();
  const [selected,setSelected]=useState(0);
  const [openedRecipes,setOpenedRecipes]=useState(false);
  const buttons=useRef<(HTMLButtonElement|null)[]>([]);

  function select(index:number) {
    if(index===1)setOpenedRecipes(true);
    setSelected(index);
  }

  function move(event:KeyboardEvent<HTMLButtonElement>,index:number) {
    let next:number;
    switch(event.key){
      case "Home": next=0;break;
      case "End": next=registers.length-1;break;
      case "ArrowLeft": next=(index-1+registers.length)%registers.length;break;
      case "ArrowRight": next=(index+1)%registers.length;break;
      default:return;
    }
    event.preventDefault();
    select(next);
    buttons.current[next]?.focus();
  }

  return <div className="engineering-registers">
    <div role="tablist" aria-label={t("Model produk")+" / "+t("Resep & titik uji")} className="engineering-register-tabs">
      {registers.map((label,index)=><button type="button" role="tab" key={label} id={id+"-tab-"+index}
        ref={element=>{buttons.current[index]=element;}} aria-selected={selected===index} tabIndex={selected===index?0:-1}
        aria-controls={id+"-panel-"+index} onClick={()=>select(index)} onKeyDown={event=>move(event,index)}>
        <Icon name={index===0?"units":"settings"} size={17}/>{t(label)}
      </button>)}
    </div>
    {registers.map((label,index)=><div role="tabpanel" className="engineering-register-panel" key={label}
      aria-labelledby={id+"-tab-"+index} id={id+"-panel-"+index} hidden={selected!==index}>
      {index===0?models:openedRecipes&&recipes}
    </div>)}
  </div>;
}
