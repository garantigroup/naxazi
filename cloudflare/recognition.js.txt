(function(){
'use strict';
const byId=id=>document.getElementById(id);
const dialog=byId('recognitionDialog');
let detected=null, sourceCanvas=null, sourceName='';
function status(t){byId('recognitionStatus').textContent=t;}
const scriptLoads=new Map();
function loadScript(src){
 if(scriptLoads.has(src))return scriptLoads.get(src);
 const promise=new Promise((resolve,reject)=>{
  let s=[...document.scripts].find(x=>x.src===src);
  if(s&&s.dataset.failed==='1'){s.remove();s=null;}
  if(s&&s.dataset.ready==='1')return resolve();
  if(!s){s=document.createElement('script');s.src=src;document.head.append(s);}
  let settled=false;
  const finish=(err)=>{if(settled)return;settled=true;clearTimeout(timer);s.removeEventListener('load',onload);s.removeEventListener('error',onerror);if(err){s.dataset.failed='1';reject(err);}else{s.dataset.ready='1';resolve();}};
  const onload=()=>finish();const onerror=()=>finish(Error('სკრიპტის ჩამოტვირთვა ვერ მოხერხდა: '+src));
  s.addEventListener('load',onload,{once:true});s.addEventListener('error',onerror,{once:true});
  const timer=setTimeout(()=>finish(Error('სერვერის პასუხს ძალიან დიდხანს ველოდები.')),20000);
 });
 scriptLoads.set(src,promise);promise.catch(()=>scriptLoads.delete(src));return promise;
}
async function loadPdfJs(){
 const sources=[
  ['https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js','https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js'],
  ['https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js','https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js']
 ];
 let lastError;
 for(const [script,worker] of sources){
  try{await loadScript(script);if(!window.pdfjsLib)throw Error('PDF.js ჩაიტვირთა, მაგრამ ბიბლიოთეკა ვერ მოიძებნა.');pdfjsLib.GlobalWorkerOptions.workerSrc=worker;return pdfjsLib;}
  catch(e){lastError=e;}
 }
 throw Error('PDF წამკითხველი ვერ ჩაიტვირთა. შეამოწმე ინტერნეტი ან სცადე მოგვიანებით. '+(lastError?.message||''));
}
async function rasterize(file){
 const name=String(file.name||'').toLowerCase();
 const head=new Uint8Array(await file.slice(0,8).arrayBuffer());
 const signature=String.fromCharCode(...head);
 const isPdf=/\.pdf$/i.test(name)||/application\/(pdf|x-pdf)/i.test(file.type||'')||signature.startsWith('%PDF-');
 if(isPdf){
  const lib=await loadPdfJs();
  const bytes=new Uint8Array(await file.arrayBuffer());
  let pdf;
  try{pdf=await lib.getDocument({data:bytes, stopAtErrors:true}).promise;}
  catch(e){if(e?.name==='PasswordException')throw Error('PDF პაროლით არის დაცული. მოხსენი პაროლი და თავიდან ატვირთე.');throw Error('PDF ვერ გაიხსნა. შესაძლოა ფაილი დაზიანებულია ან დაცულია. '+(e?.message||''));}
  if(!pdf.numPages)throw Error('PDF ცარიელია.');
  const page=await pdf.getPage(1),v=page.getViewport({scale:1});
  const scale=Math.min(1.8,1500/Math.max(v.width,v.height));
  const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d',{willReadFrequently:true});
  const vp=page.getViewport({scale});canvas.width=Math.round(vp.width);canvas.height=Math.round(vp.height);
  await page.render({canvasContext:ctx,viewport:vp}).promise;
  await pdf.destroy();return canvas;
 }
 const isImage=/^image\/(png|jpeg|webp)$/i.test(file.type||'')||/\.(png|jpe?g|webp)$/i.test(name);
 if(!isImage)throw Error('ფაილის ტიპი ვერ განისაზღვრა. აირჩიე PDF, JPG, PNG ან WebP.');
 const url=URL.createObjectURL(file);
 try{const img=new Image();img.src=url;await img.decode();const k=Math.min(1,1500/Math.max(img.naturalWidth,img.naturalHeight));const c=document.createElement('canvas');c.width=Math.round(img.naturalWidth*k);c.height=Math.round(img.naturalHeight*k);c.getContext('2d').drawImage(img,0,0,c.width,c.height);return c;}finally{URL.revokeObjectURL(url);}
}
function cluster(values,minGap=2){const out=[];for(const v of values){const last=out[out.length-1];if(last&&v-last.at<=minGap){last.at=(last.at*last.n+v)/(last.n+1);last.n++;}else out.push({at:v,n:1});}return out.map(x=>x.at);}
function scan(canvas){
 const ctx=canvas.getContext('2d',{willReadFrequently:true}),w=canvas.width,h=canvas.height;
 const data=ctx.getImageData(0,0,w,h).data,gray=new Uint8Array(w*h);
 for(let i=0,p=0;i<data.length;i+=4,p++)gray[p]=(data[i]*.299+data[i+1]*.587+data[i+2]*.114);
 const row=[],col=[],threshold=165;
 for(let y=0;y<h;y++){let n=0;for(let x=0;x<w;x++)if(gray[y*w+x]<threshold)n++;if(n>w*.24)row.push(y);}
 for(let x=0;x<w;x++){let n=0;for(let y=0;y<h;y++)if(gray[y*w+x]<threshold)n++;if(n>h*.24)col.push(x);}
 const ys=cluster(row,3),xs=cluster(col,3);
 if(xs.length<2||ys.length<2)throw Error('ჩარჩოს მკაფიო ხაზები ვერ მოიძებნა. გადაიღე ფურცელი პირდაპირ, კარგი განათებით.');
 let left=xs[0],right=xs[xs.length-1],top=ys[0],bottom=ys[ys.length-1];
 // Prefer the broadest plausible rectangular frame; ignore short dimension/annotation strokes.
 const innerX=xs.filter(x=>x>left+Math.max(8,w*.015)&&x<right-Math.max(8,w*.015));
 const innerY=ys.filter(y=>y>top+Math.max(8,h*.015)&&y<bottom-Math.max(8,h*.015));
 const strongX=innerX.filter(x=>{let n=0;for(let y=top;y<=bottom;y++)if(gray[y*w+x]<threshold)n++;return n>(bottom-top)*.52;});
 const strongY=innerY.filter(y=>{let n=0;for(let x=left;x<=right;x++)if(gray[y*w+x]<threshold)n++;return n>(right-left)*.52;});
 const divX=strongX.map(x=>(x-left)/(right-left)).filter(x=>x>.025&&x<.975);
 const divY=strongY.map(y=>(y-top)/(bottom-top)).filter(y=>y>.025&&y<.975);
 return {left,top,right,bottom,dividers:[...new Set(divX.map(x=>Math.round(x*1000)/1000))].sort((a,b)=>a-b),horizontalDividers:[...new Set(divY.map(y=>Math.round(y*1000)/1000))].sort((a,b)=>a-b)};
}
async function readText(canvas){
 try{
  await loadScript('https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js');
  if(!window.Tesseract)return '';
  const result=await Tesseract.recognize(canvas,'eng');
  return result.data.text||'';
 }catch{return '';}
}
function dimensionsFromText(text){
 const clean=text.replace(/[,]/g,' ').replace(/[×хХ]/g,'x');
 const pairs=[...clean.matchAll(/(\d{3,5})\s*x\s*(\d{3,5})/gi)];
 if(pairs.length)return {width:Number(pairs[0][1]),height:Number(pairs[0][2])};
 const nums=[...clean.matchAll(/\b(\d{3,5})\b/g)].map(m=>Number(m[1])).filter(n=>n>=300&&n<=20000);
 return nums.length>=2?{width:Math.max(...nums),height:Math.min(...nums)}:null;
}
function preview(canvas,box){
 const out=byId('recognitionCanvas'),ctx=out.getContext('2d');
 out.width=canvas.width;out.height=canvas.height;ctx.drawImage(canvas,0,0);
 ctx.strokeStyle='#00a39a';ctx.lineWidth=Math.max(3,canvas.width/400);ctx.strokeRect(box.left,box.top,box.right-box.left,box.bottom-box.top);
 ctx.strokeStyle='#e24b3b';ctx.lineWidth=Math.max(2,canvas.width/600);
 box.dividers.forEach(x=>{ctx.beginPath();ctx.moveTo(box.left+x*(box.right-box.left),box.top);ctx.lineTo(box.left+x*(box.right-box.left),box.bottom);ctx.stroke()});
 box.horizontalDividers.forEach(y=>{ctx.beginPath();ctx.moveTo(box.left,box.top+y*(box.bottom-box.top));ctx.lineTo(box.right,box.top+y*(box.bottom-box.top));ctx.stroke()});
}
byId('recognitionButton').addEventListener('click',()=>{detected=null;sourceCanvas=null;byId('recognitionFile').value='';byId('recognitionPreview').style.display='none';byId('recognitionApply').disabled=true;status('PDF-ის ან ფოტოს არჩევის შემდეგ დააჭირე „ამოცნობა“-ს.');dialog.showModal();});
dialog.querySelectorAll('[data-recognition-close]').forEach(b=>b.onclick=()=>dialog.close());
byId('recognitionAnalyze').onclick=async()=>{
 const file=byId('recognitionFile').files[0];if(!file){status('ჯერ აირჩიე PDF ან ფოტო.');return;}
 const button=byId('recognitionAnalyze');button.disabled=true;byId('recognitionApply').disabled=true;
 try{
  status('ფურცელს ვკითხულობ…');sourceCanvas=await rasterize(file);sourceName=file.name;
  status('ჩარჩოსა და ტიხრების ხაზებს ვეძებ…');const box=scan(sourceCanvas);
  status('ზომებისა და წარწერების ამოცნობა…');const text=await readText(sourceCanvas),dims=dimensionsFromText(text);
  if(dims){byId('recognitionWidth').value=dims.width;byId('recognitionHeight').value=dims.height;}
  const type=byId('recognitionType').value==='auto'?(/(door|კარ)/i.test(text)?'door':'window'):byId('recognitionType').value;
  byId('recognitionType').value=type;
  detected={...box,type,ocrText:text};
  preview(sourceCanvas,box);byId('recognitionPreview').style.display='block';
  byId('recognitionSummary').textContent='ჩარჩო ნაპოვნია · ვერტიკალური ტიხარი: '+box.dividers.length+' · ჰორიზონტალური ტიხარი: '+box.horizontalDividers.length+(dims?' · ზომები OCR-ით: '+dims.width+' × '+dims.height+' მმ':' · ზომები ხელით გადაამოწმე.');
  status('ამოცნობა დასრულდა. მწვანე ჩარჩო და წითელი ტიხრები გადაამოწმე.');
  byId('recognitionApply').disabled=false;
 }catch(e){status(e.message||'ამოცნობა ვერ შესრულდა.');}
 finally{button.disabled=false;}
};
byId('recognitionApply').onclick=async()=>{
 if(!detected||!current||!current.id){status('ჯერ გახსენი ან შექმენი პროექტი.');return;}
 const widthMm=Number(byId('recognitionWidth').value),heightMm=Number(byId('recognitionHeight').value);
 if(!(widthMm>0&&heightMm>0)){status('მიუთითე რეალური სიგანე და სიმაღლე მილიმეტრებში.');return;}
 const w0=widthMm/8,h0=heightMm/8;
 if(w0<24||h0<24){status('მითითებული ზომები ძალიან მცირეა.');return;}
 const maxW=Number(DRAW_AREA.w)-48,maxH=Number(DRAW_AREA.h)-54,k=Math.min(1,maxW/w0,maxH/h0),fw=w0*k,fh=h0*k;
 const pos=placement(DRAW_AREA.x+(DRAW_AREA.w-fw)/2,DRAW_AREA.y+(DRAW_AREA.h-fh)/2,fw,fh).pos;
 const shape={type:detected.type,x:pos.x,y:pos.y,w:fw,h:fh,widthMm,heightMm,dividers:detected.dividers,horizontalDividers:detected.horizontalDividers,swing:detected.type==='door',recognition:{source:sourceName,method:'image-projection-v1',ocrText:detected.ocrText.slice(0,1200)}};
 checkpoint();selected=shapes.push(shape)-1;setTool('select');selectGroup([selected]);render();await persist();dialog.close();notify('ამოცნობილი კონსტრუქცია დაემატა — ზომები და ტიხრები გადაამოწმე.');
};
})();