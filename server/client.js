/* Loaded only when GARANTI Studio is served by its authenticated backend. */
(() => {
  'use strict';
  const revisions=new Map(),saved=new Map(),jobs=new Map();
  const path=id=>'/api/projects/'+encodeURIComponent(id);
  function status(){
    const all=[...jobs.values()];
    const failed=all.find(j=>j.error);
    const detail=failed?{state:failed.error.status===409?'conflict':'error',message:failed.error.message}:
      all.some(j=>j.running||j.pending)?{state:'saving'}:{state:'saved'};
    window.dispatchEvent(new CustomEvent('naxazi:storage',{detail}));
  }
  async function request(url,method='GET',body,revision){
    const headers={'Accept':'application/json','X-Naxazi-Request':'1'};
    if(body!==undefined)headers['Content-Type']='application/json';
    if(revision!==undefined)headers['If-Match']=String(revision);
    let response;
    try{response=await fetch(url,{method,headers,body,cache:'no-store',credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(120000)});}
    catch(e){throw Error('სერვერთან კავშირი ვერ დამყარდა. ცვლილებები ჯერ არ შენახულა.');}
    if(!response.ok){
      const e=Error(({401:'ავტორიზაცია საჭიროა. განაახლე გვერდი.',403:'სერვერზე წვდომა შეზღუდულია.',409:'პროექტი შეიცვალა ან წაიშალა სხვა მოწყობილობაზე.',413:'პროექტი 64 მბ-ზე დიდია.',404:'პროექტი ვერ მოიძებნა.'})[response.status]||'სერვერის შეცდომა ('+response.status+')');
      e.status=response.status;throw e;
    }
    return response.json();
  }
  function bodyOf(r){
    const pages=Array.isArray(r.pages)&&r.pages.length?r.pages:[r.shapes||[]];
    return JSON.stringify({id:r.id,name:r.name,fields:r.fields||[],pages,pageIndex:r.pageIndex||0});
  }
  function jobFor(id){
    if(!jobs.has(id))jobs.set(id,{running:false,pending:null,timer:null,error:null});
    return jobs.get(id);
  }
  function arm(id,j,delay=500){clearTimeout(j.timer);j.timer=setTimeout(()=>flush(id,j),delay);}
  async function flush(id,j){
    if(j.running||!j.pending)return;
    const batch=j.pending;j.pending=null;j.running=true;j.error=null;status();
    try{
      if(saved.get(id)!==batch.body){
        if(!revisions.has(id))throw Error('პროექტის ვერსია უცნობია. გახსენი პროექტი ხელახლა.');
        const result=await request(path(id),'PUT',batch.body,revisions.get(id));
        revisions.set(id,result.revision);saved.set(id,batch.body);
      }
      for(const w of batch.waiters)w.resolve(true);
    }catch(e){
      j.error=e;
      // Retain the latest unsaved snapshot; do not overwrite a conflicting server revision.
      if(!j.pending)j.pending={body:batch.body,waiters:[]};
      for(const w of batch.waiters)w.reject(e);
      if(j.pending.waiters.length){
        for(const w of j.pending.waiters)w.reject(e);
        j.pending.waiters=[];
      }
    }finally{
      j.running=false;status();
      if(j.pending&&!j.error)arm(id,j,0);
    }
  }
  function save(record){
    const id=record.id,body=bodyOf(record),j=jobFor(id);
    if(j.error?.status===409)return Promise.reject(j.error);
    if(!j.running&&!j.pending&&saved.get(id)===body)return Promise.resolve(true);
    return new Promise((resolve,reject)=>{
      const waiters=j.pending?.waiters||[];
      j.pending={body,waiters:[...waiters,{resolve,reject}]};
      j.error=null;status();arm(id,j);
    });
  }
  async function create(record){
    const body=bodyOf(record),result=await request('/api/projects','POST',body);
    revisions.set(record.id,result.revision);saved.set(record.id,body);return result;
  }
  async function open(id){
    const j=jobs.get(id);
    if(j&&(j.pending||j.running||j.error))throw Error('ჯერ დაასრულე მიმდინარე პროექტის შენახვა.');
    const record=await request(path(id));
    revisions.set(id,record.revision);saved.set(id,bodyOf(record));return record;
  }
  async function remove(id,revision){
    const j=jobs.get(id);
    if(j&&(j.pending||j.running||j.error))throw Error('ჯერ შეინახე პროექტი.');
    await request(path(id),'DELETE',undefined,revision??revisions.get(id));
    jobs.delete(id);revisions.delete(id);saved.delete(id);status();
  }
  function abandon(id){
    const j=jobs.get(id);
    if(j?.running)throw Error('შენახვა მიმდინარეობს');
    if(j){clearTimeout(j.timer);for(const w of j.pending?.waiters||[])w.reject(Error('ცვლილებები ცალკე ასლში შეინახა'));}
    jobs.delete(id);revisions.delete(id);saved.delete(id);status();
  }
  window.addEventListener('online',()=>{for(const [id,j] of jobs)if(j.pending&&!j.running&&j.error?.status!==409){j.error=null;arm(id,j,0);}status();});
  window.addEventListener('beforeunload',e=>{if([...jobs.values()].some(j=>j.pending||j.running||j.error)){e.preventDefault();e.returnValue='';}});
  window.NaxaziServer={list:()=>request('/api/projects'),open,create,save,remove,abandon,hasConflict:id=>jobs.get(id)?.error?.status===409,readBackup:id=>request(path(id))};
})();
