import {readTabRecords} from "./OperationsRegister";

export type OqcRecord={id:string;packing:string;size:number;failed:number;note:string};
export const initialOqc:OqcRecord[]=[
  {id:"OQC-DEMO-02",packing:"PL-DEMO-03",size:1,failed:1,note:"Tampilan label perlu diperiksa."},
  {id:"OQC-DEMO-01",packing:"PL-DEMO-01",size:2,failed:0,note:"Identifikasi dan kondisi kemasan sesuai."},
];
export function readOqcRecords(){return readTabRecords("oqc",initialOqc);}

export type UstRecord={id:string;packing:string;serial:string;voltage:number;current:number;frequency:number;result:string};
export const initialUst:UstRecord[]=[];
export function readUstRecords(){return readTabRecords("ust",initialUst);}
