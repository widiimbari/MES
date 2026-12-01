import {useRef,useState} from "react";
import {request} from "../data";

export function useCommand(){
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[done,setDone]=useState(false);
  const locked=useRef(false),attempt=useRef({signature:"",key:""});
  async function run<T={id:number}>(path:string,data:unknown,method:"POST"|"PUT"="POST",idempotencyKey?:string){
    if(locked.current)throw new Error("Operasi sedang diproses.");
    locked.current=true;setBusy(true);setError("");setDone(false);
    const body=JSON.stringify(data),signature=method+" "+path+" "+body;
    const key=idempotencyKey||(attempt.current.signature===signature?attempt.current.key:crypto.randomUUID());
    if(!idempotencyKey&&attempt.current.signature!==signature)attempt.current={signature,key};
    try{
      const value=await request<T>(path,{method,headers:{"Content-Type":"application/json","Idempotency-Key":key},body});
      if(!idempotencyKey)attempt.current={signature:"",key:""};
      setDone(true);return value;
    }catch(e){setError((e as Error).message);throw e;}
    finally{locked.current=false;setBusy(false);}
  }
  return {run,busy,error,done};
}
