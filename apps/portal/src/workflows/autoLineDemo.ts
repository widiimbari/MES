export const lineGroups=[
  {label:"Assembly awal",start:1,end:5},
  {label:"AutoLine",start:6,end:16},
  {label:"Finishing",start:17,end:25},
  {label:"Packing",start:26,end:27},
] as const;
export const packingStart=26;
export const demoUnits=[
  {barcode:"MES-DEMO-ASM-01",wo:"WO-DEMO-LINI-01",start:1,label:"Masuk assembly"},
  {barcode:"MES-DEMO-PLC-01",wo:"WO-DEMO-LINI-01",start:8,label:"Menunggu WVT AutoLine"},
  {barcode:"MES-DEMO-QC-01",wo:"WO-DEMO-LINI-01",start:25,label:"Menunggu Final Visual Inspection"},
] as const;
export type ExampleOutcome="PASS"|"NG"|"Gangguan alat";
type StationResult={step:number;outcome:ExampleOutcome;time:string};
export type LineExample={next:number;state:"ready"|"busy"|"hold";results:StationResult[]};

export function newLineExample(start:number):LineExample {
  return {next:start,state:"ready",results:[]};
}
export function isAutoLine(step:number) {
  return step>=lineGroups[1].start && step<=lineGroups[1].end;
}
export function startLineStep(previous:LineExample,step:number):LineExample {
  if(step!==previous.next || step>=packingStart || previous.state!=="ready")return previous;
  return {...previous,state:"busy"};
}
export function finishLineStep(previous:LineExample,step:number,outcome:ExampleOutcome):LineExample {
  if(previous.next!==step || previous.state!=="busy")return previous;
  return {
    next:outcome==="PASS"?step+1:step,
    state:outcome==="PASS"?"ready":"hold",
    results:[...previous.results,{step,outcome,time:new Date().toISOString()}],
  };
}
