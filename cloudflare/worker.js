import html from "../index.html";
import client from "../server/client.js.txt";
import {passkeyRoute} from "./passkeys.js";
import passkeyUI from "./passkey-ui.js.txt";
import loginPage from "./login.html";
const MAX=24*1024*1024, CHUNK=450000;
const encoder=new TextEncoder();
const headers={"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","X-Frame-Options":"DENY","Referrer-Policy":"no-referrer","Content-Security-Policy":"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"};
const response=(body,status=200,extra={})=>new Response(JSON.stringify(body),{status,headers:{...headers,"Content-Type":"application/json; charset=utf-8",...extra}});
class Fault extends Error{constructor(status,message){super(message);this.status=status;}}
const fail=(s,m)=>{throw new Fault(s,m)};
const schema=[
"CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, revision INTEGER NOT NULL, updated_at TEXT NOT NULL, generation TEXT NOT NULL)",
"CREATE TABLE IF NOT EXISTS project_chunks (id TEXT NOT NULL, generation TEXT NOT NULL, part INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY(id,generation,part))"
];
let ready;
async function init(db){if(!ready)ready=db.batch(schema.map(s=>db.prepare(s))).catch(e=>{ready=null;throw e});await ready;}
async function basicAuth(req,env){
  const secret=env.GARANTI_PASSWORD;
  if(typeof secret!=="string"||secret.length<12)return false;
  const value=req.headers.get("Authorization")||"";
  if(!/^Basic /i.test(value))return false;
  try{
    const received=Uint8Array.from(atob(value.slice(6)),c=>c.charCodeAt(0));
    const expected=encoder.encode((env.GARANTI_USERNAME||"garanti")+":"+secret);
    const a=await crypto.subtle.digest("SHA-256",received),b=await crypto.subtle.digest("SHA-256",expected);
    if(typeof crypto.subtle.timingSafeEqual==="function")return crypto.subtle.timingSafeEqual(a,b);
    let diff=0;const x=new Uint8Array(a),y=new Uint8Array(b);for(let i=0;i<x.length;i++)diff|=x[i]^y[i];return diff===0;
  }catch{return false}
}
const SESSION_COOKIE="__Host-garanti_session",SESSION_SECONDS=86400;
function base64url(bytes){return btoa(String.fromCharCode(...bytes)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");}
async function sessionKey(env){
  // Domain-separated HMAC key derived from the existing runtime secret; rotation invalidates sessions.
  const raw=await crypto.subtle.digest("SHA-256",encoder.encode("GARANTI/session/v1\0"+(env.GARANTI_USERNAME||"garanti")+"\0"+env.GARANTI_PASSWORD));
  return crypto.subtle.importKey("raw",raw,{name:"HMAC",hash:"SHA-256"},false,["sign","verify"]);
}
async function createSession(env){
  const exp=Math.floor(Date.now()/1000)+SESSION_SECONDS;
  const payload=exp+"."+base64url(crypto.getRandomValues(new Uint8Array(24)));
  const sig=base64url(new Uint8Array(await crypto.subtle.sign("HMAC",await sessionKey(env),encoder.encode(payload))));
  return SESSION_COOKIE+"="+payload+"."+sig+"; Max-Age="+SESSION_SECONDS+"; Path=/; Secure; HttpOnly; SameSite=Strict";
}
async function validSession(req,env){
  const value=(req.headers.get("Cookie")||"").split(";").map(v=>v.trim()).find(v=>v.startsWith(SESSION_COOKIE+"="))?.slice(SESSION_COOKIE.length+1);
  if(!value)return false;
  const m=value.match(/^(\d{10})\.([A-Za-z0-9_-]{32})\.([A-Za-z0-9_-]{43})$/);
  if(!m)return false;
  const now=Math.floor(Date.now()/1000),exp=Number(m[1]);
  if(exp<=now||exp>now+SESSION_SECONDS)return false;
  try{
    const sig=Uint8Array.from(atob(m[3].replace(/-/g,"+").replace(/_/g,"/")+"="),c=>c.charCodeAt(0));
    return await crypto.subtle.verify("HMAC",await sessionKey(env),sig,encoder.encode(m[1]+"."+m[2]));
  }catch{return false;}
}
const validId=id=>typeof id==="string"&&/^[A-Za-z0-9_-]{1,120}$/.test(id);
async function project(req){
  if(!/^application\/json(?:;|$)/i.test(req.headers.get("Content-Type")||""))fail(415,"Expected JSON");
  if(Number(req.headers.get("Content-Length")||0)>MAX)fail(413,"Project exceeds 24 MiB");
  const reader=req.body?.getReader();if(!reader)fail(400,"Empty request");
  const decoder=new TextDecoder("utf-8",{fatal:true});let total=0,parts=[];
  try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>MAX){await reader.cancel();fail(413,"Project exceeds 24 MiB")}parts.push(decoder.decode(value,{stream:true}));}parts.push(decoder.decode());}catch(e){if(e instanceof Fault)throw e;fail(400,"Invalid request")}
  let r;try{r=JSON.parse(parts.join(""))}catch{fail(400,"Invalid JSON")}
  if(!r||!validId(r.id)||typeof r.name!=="string"||!r.name.trim()||r.name.length>160)fail(400,"Invalid project");
  const fields=r.fields??[],pages=r.pages??[r.shapes??[]],pageIndex=r.pageIndex??0;
  if(!Array.isArray(fields)||fields.length>6||fields.some(f=>typeof f!=="string"||f.length>500))fail(400,"Invalid fields");
  if(!Array.isArray(pages)||!pages.length||pages.length>300||pages.some(p=>!Array.isArray(p)||p.some(s=>!s||typeof s!=="object"||Array.isArray(s)))||pages.reduce((a,p)=>a+p.length,0)>30000)fail(400,"Invalid pages");
  if(!Number.isInteger(pageIndex)||pageIndex<0||pageIndex>=pages.length)fail(400,"Invalid page index");
  return {id:r.id,name:r.name,fields,pages,pageIndex};
}
function revision(req){const n=Number(req.headers.get("If-Match"));if(!Number.isSafeInteger(n)||n<1)fail(428,"Revision required");return n;}
function chunks(body){const out=[];for(let i=0;i<body.length;){let end=Math.min(i+CHUNK,body.length);if(end<body.length&&/[\uD800-\uDBFF]/.test(body[end-1]))end--;out.push(body.slice(i,end));i=end;}return out;}
async function write(db,r,rev){
  const gen=crypto.randomUUID(),now=new Date().toISOString(),body=JSON.stringify(r);
  const pieces=chunks(body);if(pieces.length>60)fail(413,"Project too large");
  // Each piece is at most 1.8 MB UTF-8. All statements run in a single atomic D1 batch.
  const head=rev===null?db.prepare("INSERT OR IGNORE INTO projects VALUES (?,?,1,?,?)").bind(r.id,r.name,now,gen):
    db.prepare("UPDATE projects SET name=?,revision=revision+1,updated_at=?,generation=? WHERE id=? AND revision=?").bind(r.name,now,gen,r.id,rev);
  const statements=[head, ...pieces.map((p,i)=>db.prepare("INSERT INTO project_chunks(id,generation,part,body) SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM projects WHERE id=? AND generation=?)").bind(r.id,gen,i,p,r.id,gen)),db.prepare("DELETE FROM project_chunks WHERE id=? AND generation<>? AND EXISTS(SELECT 1 FROM projects WHERE id=? AND generation=?)").bind(r.id,gen,r.id,gen)];
  // D1 free has a per-invocation query ceiling. Multi-row INSERTs keep large projects within it.
  // Group up to 12 pieces per SQL statement (72 bound params maximum).
  const grouped=[head];
  for(let i=0;i<pieces.length;i+=12){
    const set=pieces.slice(i,i+12);
    grouped.push(db.prepare("INSERT INTO project_chunks(id,generation,part,body) "+set.map(()=> "SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM projects WHERE id=? AND generation=?)").join(" UNION ALL ")).bind(...set.flatMap((p,j)=>[r.id,gen,i+j,p,r.id,gen])));
  }
  grouped.push(statements[statements.length-1]);
  const result=await db.batch(grouped);
  if(result[0].meta.changes!==1)fail(409,"Project changed or already exists");
  return response({id:r.id,revision:rev===null?1:rev+1},rev===null?201:200);
}
async function handle(req,env){
  const url=new URL(req.url),path=url.pathname,m=req.method;
  if(path==="/healthz")return response({ok:true,configured:Boolean(env.DB&&env.GARANTI_PASSWORD?.length>=12),databaseBound:Boolean(env.DB),passwordConfigured:Boolean(typeof env.GARANTI_PASSWORD==="string"&&env.GARANTI_PASSWORD.length>=12)});
  if(!env.GARANTI_PASSWORD||env.GARANTI_PASSWORD.length<12)return response({error:"Configure GARANTI_PASSWORD secret (minimum 12 characters) in Worker settings."},503);
  const session=await validSession(req,env);
  const basic=!session&&await basicAuth(req,env);
  if(path==="/passkeys.js"&&m==="GET")return new Response(passkeyUI,{headers:{...headers,"Content-Type":"text/javascript; charset=utf-8"}});
  if(path.startsWith("/auth/"))return passkeyRoute(req,env,{response,fail,createSession,basicAuth,authenticated:session||basic});
  if(!session&&!basic){
    if((path==="/"||path==="/index.html")&&m==="GET")return new Response(loginPage,{headers:{...headers,"Content-Type":"text/html; charset=utf-8"}});
    return response({error:"Authentication required"},401);
  }
  if(!["GET","HEAD"].includes(m)){
    if(req.headers.get("X-Naxazi-Request")!=="1"||(req.headers.has("Origin")&&req.headers.get("Origin")!==url.origin)||!["same-origin","none"].includes(req.headers.get("Sec-Fetch-Site")||"same-origin"))fail(403,"Cross-origin request denied");
  }
  if((path==="/"||path==="/index.html")&&m==="GET"){
    return new Response(html.replace('</body>','<script src="/passkeys.js"></script></body>').replace("<script>\n'use strict';",'<script src="/server-client.js"></script>\n<script>\n\'use strict\';'),{headers:{...headers,"Content-Type":"text/html; charset=utf-8",...(basic?{"Set-Cookie":await createSession(env)}:{})}});
  }
  if(path==="/server-client.js"&&m==="GET")return new Response(client,{headers:{...headers,"Content-Type":"text/javascript; charset=utf-8"}});
  if(!env.DB)fail(503,"Bind D1 database as DB in Worker settings");
  const db=env.DB;await init(db);
  if(path==="/api/projects"){
    if(m==="GET"){const r=await db.prepare("SELECT id,name,revision,updated_at FROM projects ORDER BY name,id").all();return response(r.results);}
    if(m==="POST")return write(db,await project(req),null);
    fail(405,"Method not allowed");
  }
  const match=path.match(/^\/api\/projects\/([A-Za-z0-9_-]{1,120})$/);if(!match)fail(404,"Not found");const id=match[1];
  if(m==="GET"){
    const results=await db.prepare("SELECT p.revision,c.body FROM projects p JOIN project_chunks c ON c.id=p.id AND c.generation=p.generation WHERE p.id=? ORDER BY c.part").bind(id).all();
    if(!results.results.length)fail(404,"Project not found");
    return response({...JSON.parse(results.results.map(r=>r.body).join("")),revision:results.results[0].revision});
  }
  if(m==="PUT"){const r=await project(req);if(r.id!==id)fail(400,"ID mismatch");return write(db,r,revision(req));}
  if(m==="DELETE"){
    const rev=revision(req);const result=await db.batch([db.prepare("DELETE FROM project_chunks WHERE id=? AND EXISTS(SELECT 1 FROM projects WHERE id=? AND revision=?)").bind(id,id,rev),db.prepare("DELETE FROM projects WHERE id=? AND revision=?").bind(id,rev)]);
    if(result[1].meta.changes!==1)fail(409,"Project changed or deleted");return response({deleted:true});
  }
  fail(405,"Method not allowed");
}
export default {async fetch(req,env){try{return await handle(req,env)}catch(e){return response({error:e instanceof Fault?e.message:"Storage temporarily unavailable"},e instanceof Fault?e.status:503)}}};
