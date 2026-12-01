export type OrderBinding = {
  wo:string;
  model:string;
  planId:string;
  revision:number;
};

function openBindings(): Promise<IDBDatabase> {
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open("hexing-mes-order-technics",1);
    request.onupgradeneeded=()=>request.result.createObjectStore("bindings",{keyPath:"wo"});
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
}

export async function readBindings(): Promise<OrderBinding[]> {
  const db=await openBindings();
  try {
    return await new Promise<OrderBinding[]>((resolve,reject)=>{
      const req=db.transaction("bindings").objectStore("bindings").getAll();
      req.onsuccess=()=>resolve(req.result);
      req.onerror=()=>reject(req.error);
    });
  } finally {db.close();}
}

export async function bindOrder(binding:OrderBinding) {
  const db=await openBindings();
  try {
    await new Promise<void>((resolve,reject)=>{
      const tx=db.transaction("bindings","readwrite");
      tx.objectStore("bindings").add(binding);
      tx.oncomplete=()=>resolve();
      tx.onabort=()=>reject(new Error(tx.error?.name==="ConstraintError"
        ? "WO sudah terikat. Revisi yang tersimpan ditampilkan di sini."
        : "Ikatan belum tersimpan. Periksa penyimpanan browser."));
    });
  } finally {db.close();}
}

