// Relances bornées sur HTTP 503 uniquement : même modèle, même requête.
const delays = [2,5];
function sleep(ms,signal){
  return new Promise((resolve,reject)=>{
    if(signal?.aborted){reject(new Error('Interrompu.'));return;}
    const cancel=()=>{clearTimeout(timer);signal?.removeEventListener('abort',cancel);reject(new Error('Interrompu.'));};
    const timer=setTimeout(()=>{signal?.removeEventListener('abort',cancel);resolve();},ms);
    signal?.addEventListener('abort',cancel,{once:true});
  });
}
export async function retryUnavailable(operation,{signal,onProgress=()=>{},wait=sleep}={}){
  for(let attempt=1;attempt<=3;attempt++){
    if(signal?.aborted)throw new Error('Interrompu.');
    onProgress({phase:'request',attempt});
    try{return await operation();}
    catch(error){
      if(signal?.aborted||error?.status!==503||attempt===3)throw error;
      for(let remaining=delays[attempt-1];remaining>0;remaining--){
        onProgress({phase:'waiting',attempt,remaining});
        await wait(1000,signal);
        if(signal?.aborted)throw new Error('Interrompu.');
      }
    }
  }
}
