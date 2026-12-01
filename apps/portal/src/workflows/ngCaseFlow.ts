export const statusLabels = {
  hold:"Hold", repair:"Dalam perbaikan", review:"Menunggu Quality", retest:"Retest disetujui",
  released:"Lulus retest", rejected:"Ditolak",
} as const;
type CaseStatus=keyof typeof statusLabels;
type Actor="Test Station"|"Repair Station"|"Quality";
export type CaseEvent={
  actor:Actor;label:string;note:string;
  /** Stable translation key for built-in/system notes only; operator free text omits this. */
  noteKey?:string;
  time:string;
};
export type NgCase={
  barcode:string;wo:string;station:string;defect:string;
  /** Stable translation key for built-in demo defects only; operator-entered defects omit this. */
  defectKey?:string;
  status:CaseStatus;events:CaseEvent[];
};
export type CaseAction="start"|"handover"|"approve"|"hold"|"reject"|"pass"|"fail";

const transitions={
  start:{from:"hold",to:"repair",actor:"Repair Station",label:"Perbaikan dimulai"},
  handover:{from:"repair",to:"review",actor:"Repair Station",label:"Perbaikan diajukan ke Quality"},
  approve:{from:"review",to:"retest",actor:"Quality",label:"Retest diizinkan"},
  hold:{from:"review",to:"hold",actor:"Quality",label:"Tetap Hold"},
  reject:{from:"review",to:"rejected",actor:"Quality",label:"Unit ditolak"},
  pass:{from:"retest",to:"released",actor:"Test Station",label:"Retest PASS"},
  fail:{from:"retest",to:"hold",actor:"Test Station",label:"Retest NG"},
} as const;

export function isOpen(sample:NgCase) {
  return sample.status!=="released" && sample.status!=="rejected";
}

export function ngCaseDefectText(
  sample:Pick<NgCase,"defect"|"defectKey">,
  t:(key:string)=>string,
):string {
  return sample.defectKey ? t(sample.defectKey) : sample.defect;
}

export function ngEventNoteText(
  event:Pick<CaseEvent,"note"|"noteKey">,
  t:(key:string)=>string,
):string {
  return event.noteKey ? t(event.noteKey) : event.note;
}

export function makeNgExamples():NgCase[] {
  const today=new Date(),old=new Date(today);
  old.setDate(old.getDate()-21);
  return [
    {
      barcode:"MES-QC-DEMO-001",wo:"WO-DEMO-LINI-01",station:"Functional Unit",
      defect:"Status komunikasi tidak sesuai",defectKey:"Status komunikasi tidak sesuai",
      status:"hold",
      events:[{
        actor:"Test Station",label:"Uji pertama NG · Hold",
        note:"Pemeriksaan status komunikasi gagal.",noteKey:"Pemeriksaan status komunikasi gagal.",
        time:today.toISOString(),
      }],
    },
    {
      barcode:"MES-QC-DEMO-002",wo:"WO-DEMO-LINI-02",station:"Final Visual Inspection",
      defect:"Penutup tidak rata",defectKey:"Penutup tidak rata",
      status:"hold",
      events:[{
        actor:"Test Station",label:"Uji pertama NG · Hold",
        note:"Unit menunggu tindak lanjut perbaikan.",noteKey:"Unit menunggu tindak lanjut perbaikan.",
        time:old.toISOString(),
      }],
    },
  ];
}

export function moveNgCase(sample:NgCase,action:CaseAction,note:string,noteKey?:string):NgCase {
  const step=transitions[action],detail=note.trim();
  if(!step || step.from!==sample.status)throw Error("Tindakan ini belum tersedia pada status "+statusLabels[sample.status]+".");
  if(!detail)throw Error("Isi temuan, tindakan, atau alasan.");
  const entry:CaseEvent={actor:step.actor,label:step.label,note:detail,time:new Date().toISOString()};
  if(noteKey)entry.noteKey=noteKey;
  return {...sample,status:step.to,events:[...sample.events,entry]};
}
