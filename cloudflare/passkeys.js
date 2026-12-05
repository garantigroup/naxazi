import { generateRegistrationOptions, verifyRegistrationResponse, generateAuthenticationOptions, verifyAuthenticationResponse } from "@simplewebauthn/server";
const enc=new TextEncoder();
const b64=b=>btoa(String.fromCharCode(...b)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
const un64=s=>Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/")+"=".repeat((4-s.length%4)%4)),c=>c.charCodeAt(0));
const schema=[
"CREATE TABLE IF NOT EXISTS passkeys (id TEXT PRIMARY KEY, public_key TEXT NOT NULL, counter INTEGER NOT NULL, label TEXT NOT NULL, epoch TEXT NOT NULL, created_at TEXT NOT NULL)",
"CREATE TABLE IF NOT EXISTS passkey_challenges (id TEXT PRIMARY KEY, challenge TEXT NOT NULL, kind TEXT NOT NULL, epoch TEXT NOT NULL, expires INTEGER NOT NULL)"
];
export async function passkeyRoute(req,env,{response,fail,createSession,basicAuth,authenticated}){
 const url=new URL(req.url),p=url.pathname,db=env.DB;
 if(!db)fail(503,"Database unavailable");
 if(req.method!=="POST"||req.headers.get("Origin")!==url.origin||req.headers.get("X-Naxazi-Request")!=="1"||!/^application\/json(?:;|$)/i.test(req.headers.get("Content-Type")||""))fail(403,"Invalid request");
 if(Number(req.headers.get("Content-Length")||0)>65536)fail(413,"Request too large");
 const reader=req.body?.getReader();if(!reader)fail(400,"Empty request");let size=0,parts=[];
 while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>65536){await reader.cancel();fail(413,"Request too large")}parts.push(value);}
 let body;try{body=JSON.parse(await new Blob(parts).text());}catch{fail(400,"Invalid JSON");}
 if(!body||typeof body!=="object")fail(400,"Invalid request");
 // Password rotation disables all previously registered passkeys.
 const epoch=b64(new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode("GARANTI/passkey/v1\0"+(env.GARANTI_USERNAME||"garanti")+"\0"+env.GARANTI_PASSWORD))));
 const rpID=url.hostname,origin=url.origin,now=Math.floor(Date.now()/1000);
 await db.batch(schema.map(s=>db.prepare(s)));
 const entries=async()=> (await db.prepare("SELECT id,public_key,counter,label,created_at FROM passkeys WHERE epoch=? LIMIT 100").bind(epoch).all()).results;
 async function challenge(options,kind){
  const id=crypto.randomUUID();
  await db.batch([db.prepare("DELETE FROM passkey_challenges WHERE expires<=?").bind(now),db.prepare("INSERT INTO passkey_challenges VALUES (?,?,?,?,?)").bind(id,options.challenge,kind,epoch,now+180)]);
  return response({id,options});
 }
 async function consume(kind){
  if(typeof body.id!=="string"||body.id.length>80)fail(400,"Invalid challenge");
  const row=await db.prepare("DELETE FROM passkey_challenges WHERE id=? AND kind=? AND epoch=? AND expires>? RETURNING challenge").bind(body.id,kind,epoch,now).first();
  if(!row)fail(400,"Challenge expired; retry");return row.challenge;
 }
 if(p==="/auth/password"){
  // Explicit password entry, no browser Basic popup required.
  if(typeof body.password!=="string"||body.password.length>1024)fail(401,"Invalid password");
  const bytes=enc.encode((env.GARANTI_USERNAME||"garanti")+":"+body.password);
  const basic=new Request(req.url,{headers:{Authorization:"Basic "+btoa(String.fromCharCode(...bytes))}});
  if(!await basicAuth(basic,env))fail(401,"Invalid password");
  return response({ok:true},200,{"Set-Cookie":await createSession(env)});
 }
 if(p==="/auth/register/options"||p==="/auth/register/verify"||p==="/auth/keys"||p==="/auth/revoke"){
  if(!authenticated)fail(401,"Sign in first");
 }
 if(p==="/auth/register/options"){
  const keys=await entries();if(keys.length>=100)fail(409,"Passkey limit reached");
  // Re-enter the master password for enrollment, not just a stolen session.
  if(typeof body.password!=="string"||body.password.length>1024)fail(401,"Password required");
  const bytes=enc.encode((env.GARANTI_USERNAME||"garanti")+":"+body.password);
  if(!await basicAuth(new Request(req.url,{headers:{Authorization:"Basic "+btoa(String.fromCharCode(...bytes))}}),env))fail(401,"Invalid password");
  const options=await generateRegistrationOptions({rpName:"GARANTI Studio",rpID,userName:env.GARANTI_USERNAME||"garanti",userID:enc.encode("garanti-studio"),attestationType:"none",excludeCredentials:keys.map(k=>({id:k.id})),authenticatorSelection:{residentKey:"required",userVerification:"required"},supportedAlgorithmIDs:[-7,-257]});
  return challenge(options,"register");
 }
 if(p==="/auth/register/verify"){
  const expectedChallenge=await consume("register");
  let result;try{result=await verifyRegistrationResponse({response:body.credential,expectedChallenge,expectedOrigin:origin,expectedRPID:rpID,requireUserVerification:true});}catch{fail(400,"Passkey verification failed");}
  if(!result.verified||!result.registrationInfo)fail(400,"Passkey verification failed");
  const c=result.registrationInfo.credential,label=String(body.label||"Passkey").slice(0,80);
  await db.prepare("INSERT INTO passkeys VALUES (?,?,?,?,?,?)").bind(c.id,b64(c.publicKey),c.counter,label,epoch,new Date().toISOString()).run();
  return response({ok:true});
 }
 if(p==="/auth/login/options"){
  const options=await generateAuthenticationOptions({rpID,userVerification:"required"});
  return challenge(options,"login");
 }
 if(p==="/auth/login/verify"){
  const expectedChallenge=await consume("login"),id=body.credential?.id;
  if(typeof id!=="string"||id.length>2048)fail(401,"Unknown passkey");
  const c=await db.prepare("SELECT * FROM passkeys WHERE id=? AND epoch=?").bind(id,epoch).first();
  if(!c)fail(401,"Unknown passkey");
  let result;try{result=await verifyAuthenticationResponse({response:body.credential,expectedChallenge,expectedOrigin:origin,expectedRPID:rpID,credential:{id:c.id,publicKey:un64(c.public_key),counter:c.counter},requireUserVerification:true});}catch{fail(401,"Passkey verification failed");}
  if(!result.verified)fail(401,"Passkey verification failed");
  const updated=await db.prepare("UPDATE passkeys SET counter=? WHERE id=? AND epoch=? AND counter=?").bind(result.authenticationInfo.newCounter,id,epoch,c.counter).run();
  if(updated.meta.changes!==1)fail(409,"Passkey changed; retry");
  return response({ok:true},200,{"Set-Cookie":await createSession(env)});
 }
 if(p==="/auth/keys")return response((await entries()).map(({id,label,created_at})=>({id,label,created_at})));
 if(p==="/auth/revoke"){
  if(typeof body.id!=="string")fail(400,"Invalid passkey");
  await db.prepare("DELETE FROM passkeys WHERE id=? AND epoch=?").bind(body.id,epoch).run();return response({ok:true});
 }
 fail(404,"Not found");
}
