// Novera Parfums – Cloudflare Pages (advanced mode)
// Bindings im Cloudflare-Dashboard: D1 "DB" (novera-orders), Variable/Secret "ADMIN_KEY"
const J=(o,s=200)=>new Response(JSON.stringify(o),{status:s,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store"}});
const OWN=/^orders\/[A-Za-z0-9_-]{20,64}$/;           // Kunden: nur eigene Bestell-Datei (zufaellige ID)
const ANY=/^[A-Za-z0-9_-]{1,40}\/[A-Za-z0-9_-]{1,64}$/;
function isAdmin(req,env){const k=req.headers.get("x-admin-key")||"";const a=env.ADMIN_KEY||"";
  if(!a||k.length!==a.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^k.charCodeAt(i);return d===0}
/* Rechnungsnummern: pro Jahr, vom Server vergeben. Neue Nummer = kleinste freie Nummer.
   Wird eine (unbezahlte) Bestellung im Dashboard geloescht, wird ihre Nummer wieder frei und bei der naechsten Bestellung verwendet.
   Bezahlte, stornierte Bestellungen bleiben gespeichert und behalten ihre Nummer. */
let metaReady=false;
async function usedNrs(env,y,skip){const r=await env.DB.prepare("SELECT path,data FROM docs WHERE path LIKE 'orders/%'").all();
  const re=new RegExp("^NP-"+y+"-(\\d+)$"),u=new Set();
  for(const x of r.results||[]){if(x.path===skip)continue;let l=[];try{l=JSON.parse(x.data).list||[]}catch(e){}
    for(const o of l){const k=o&&typeof o.nr==="string"&&o.nr.match(re);if(k)u.add(+k[1])}}
  return u}
async function nextNr(env,ts,ctx={}){if(!metaReady){await env.DB.prepare("CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY,n INTEGER NOT NULL)").run();metaReady=true}
  const y=new Date(ts||Date.now()).getUTCFullYear(),re=new RegExp("^NP-"+y+"-(\\d+)$");
  const u=await usedNrs(env,y,ctx.skip);for(const v of ctx.used||[]){const k=String(v).match(re);if(k)u.add(+k[1])}
  let n=1;while(u.has(n))n++;
  await env.DB.prepare("INSERT INTO meta(k,n) VALUES(?1,?2) ON CONFLICT(k) DO UPDATE SET n=MAX(n,?2)").bind("nr-"+y,n).run();
  return "NP-"+y+"-"+String(n).padStart(4,"0")}
const NR_RE=/^NP-\d{4}-\d{4,}$/;
/* Kunden duerfen nur NEUE Bestellungen anhaengen. Bestehende Eintraege kommen immer aus der gespeicherten Datei
   (Status, Preise, Guthaben usw. kann nur der Inhaber aendern). Felder, die nur der Inhaber setzt, werden entfernt. */
const ADMIN_F=["discChf","nr","asked","askedAt","paid","paidAt","incart","incartAt","ordered","orderedAt","done","doneAt","cancelled","cancelledAt","refCredit","kollege","kollegeName","sb","shipOv","noShip","edited","discOn","source"];
function custMerge(prev,incoming){const have=new Set(prev.map(x=>String(x&&x.ts)));
  const add=(incoming||[]).filter(x=>x&&typeof x==="object"&&!have.has(String(x.ts)));
  if(add.length>3)return {error:"too_many_new"};
  const now=Date.now();
  for(const x of add){ADMIN_F.forEach(k=>delete x[k]);if(x.disc&&(!x.sale||!(+x.disc>0&&+x.disc<=50))){delete x.disc;delete x.discAmt;delete x.sale}if(!(typeof x.ts==="number"&&Math.abs(x.ts-now)<864e5)||have.has(String(x.ts)))x.ts=now+Math.floor(Math.random()*1000);have.add(String(x.ts))}
  return {list:prev.concat(add)}}
/* Nummern aus der gespeicherten Datei uebernehmen (per Zeitstempel), fehlende neu vergeben. Vom Browser gesendete Nummern zaehlen nie. */
async function numberList(env,list,stored,skip){const byTs=new Map();(stored||[]).forEach(o=>{if(o&&o.nr&&NR_RE.test(o.nr))byTs.set(String(o.ts),o.nr)});
  const used=new Set();let changed=false;
  for(const o of list){if(!o||typeof o!=="object")continue;const keep=byTs.get(String(o.ts));
    if(keep&&!used.has(keep)){if(o.nr!==keep)changed=true;o.nr=keep}else{o.nr=await nextNr(env,o.ts,{skip,used});changed=true}used.add(o.nr)}
  return changed}
/* Euro-Kurs (EUR -> CHF) von der Europaeischen Zentralbank, offizieller Referenzkurs, werktags ca. 16 Uhr aktualisiert. 6 Std. zwischengespeichert. */
let FX=null;
function parseEcb(xml){const d=(xml.match(/time=['"](\d{4}-\d{2}-\d{2})['"]/)||[])[1],r=(xml.match(/currency=['"]CHF['"]\s+rate=['"]([\d.]+)['"]/)||[])[1];return r?{rate:+r,date:d||null,src:"EZB"}:null}
async function getFx(){if(FX&&Date.now()-FX.at<6*3600e3)return FX.v;
  try{const r=await fetch("https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml",{cf:{cacheTtl:3600}});const v=parseEcb(await r.text());if(v){v.fetchedAt=Date.now();FX={at:Date.now(),v};return v}}catch(e){}
  return FX?FX.v:null}
/* «★ Beliebt» automatisch (Luca, 18.12.2026): Top-3-Plaetze der meistverkauften Duefte, gleiche Anzahl = gleicher Platz,
   mind. 2 Stueck, nur bezahlte und nicht stornierte Bestellungen, ohne Etuis. 5 Minuten zwischengespeichert. */
let POP_C={t:0,v:[]};
async function popList(env){if(Date.now()-POP_C.t<300000)return POP_C.v;
 const {results}=await env.DB.prepare("SELECT data FROM docs WHERE path LIKE 'orders/%'").all();const q={};
 for(const r of results||[]){let d;try{d=JSON.parse(r.data)}catch(e){continue}
  for(const o of (d&&Array.isArray(d.list)?d.list:[])){if(!o||o.cancelled||!(o.paid||o.incart||o.ordered||o.done))continue;
   for(const i of (Array.isArray(o.items)?o.items:[])){const n=String(i&&i.name||"");if(!n||/^Etui\b/i.test(n))continue;q[n]=(q[n]||0)+(+i.qty||0)}}}
 const e=Object.entries(q).filter(([,n])=>n>=2),top=[...new Set(e.map(([,n])=>n))].sort((a,b)=>b-a).slice(0,3);
 const v=e.filter(([,n])=>top.includes(n)).sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).map(([n])=>n);POP_C={t:Date.now(),v};return v}
async function api(req,env,url){
  if(url.pathname==="/api/fx"){const v=await getFx();return v?J(v):J({error:"fx_unavailable"},503)}
  if(!env.DB)return J({error:"db_missing"},500);
  const p=url.pathname,path=url.searchParams.get("path")||"",admin=isAdmin(req,env);
  if(p==="/api/admin/check")return J({ok:admin},admin?200:401);
  if(p==="/api/list"){if(!admin)return J({error:"forbidden"},403);
    const pre=(url.searchParams.get("prefix")||"orders")+"/";
    const r=await env.DB.prepare("SELECT path,data,updated FROM docs WHERE path LIKE ?1 ORDER BY updated DESC").bind(pre+"%").all();
    const docs=(r.results||[]).map(x=>({path:x.path,id:x.path.slice(pre.length),data:JSON.parse(x.data),updated:x.updated}));
    /* Aeltere Bestellungen ohne Nummer: einmalig nummerieren, nach Bestellzeit sortiert */
    if(pre==="orders/"){const miss=[];docs.forEach(d=>(d.data&&Array.isArray(d.data.list)?d.data.list:[]).forEach(o=>{if(o&&!(o.nr&&NR_RE.test(o.nr)))miss.push({d,o})}));
      if(miss.length){miss.sort((a,b)=>(a.o.ts||0)-(b.o.ts||0));const ch=new Set(),used=new Set();for(const m of miss){m.o.nr=await nextNr(env,m.o.ts,{used});used.add(m.o.nr);ch.add(m.d)}
        for(const d of ch)await env.DB.prepare("UPDATE docs SET data=?2 WHERE path=?1").bind(d.path,JSON.stringify(d.data)).run()}}
    return J({docs:docs.map(({id,data,updated})=>({id,data,updated}))})}
  if(p==="/api/doc"){
    if(!ANY.test(path))return J({error:"bad_path"},400);
    if(!admin&&!OWN.test(path)&&!(req.method==="GET"&&path==="settings/public"))return J({error:"forbidden"},403); // settings/public: Sammelbestellungs-Frist, fuer alle lesbar
    if(req.method==="GET"){const r=await env.DB.prepare("SELECT data FROM docs WHERE path=?1").bind(path).first();
      if(path==="settings/public"){const d=r?JSON.parse(r.data):{list:[]};try{d.pop=await popList(env)}catch(e){}return J({exists:true,data:d})}
      return J(r?{exists:true,data:JSON.parse(r.data)}:{exists:false})}
    if(req.method==="PUT"){const t=await req.text();if(t.length>200000)return J({error:"too_large"},413);
      let o;try{o=JSON.parse(t)}catch(e){return J({error:"bad_json"},400)}
      if(!o||typeof o!=="object"||!Array.isArray(o.list)||o.list.length>200)return J({error:"bad_data"},400);
      if(path.startsWith("orders/")){POP_C.t=0;const old=await env.DB.prepare("SELECT data FROM docs WHERE path=?1").bind(path).first();
        let prev=[];try{prev=old?(JSON.parse(old.data).list||[]):[]}catch(e){}
        if(!admin){const r=custMerge(prev,o.list);if(r.error)return J({error:r.error},400);o.list=r.list}
        await numberList(env,o.list,prev,path)}
      await env.DB.prepare("INSERT INTO docs(path,data,updated) VALUES(?1,?2,?3) ON CONFLICT(path) DO UPDATE SET data=excluded.data,updated=excluded.updated").bind(path,JSON.stringify(o),Date.now()).run();
      return J({ok:true,nrs:path.startsWith("orders/")?o.list.map(x=>x&&x.nr||""):undefined})}
    if(req.method==="DELETE"){if(!admin)return J({error:"forbidden"},403);
      await env.DB.prepare("DELETE FROM docs WHERE path=?1").bind(path).run();return J({ok:true})}
    return J({error:"method"},405)}
  return J({error:"not_found"},404)}
export default{async fetch(req,env){const url=new URL(req.url);
  if(url.pathname.startsWith("/api/")){try{return await api(req,env,url)}catch(e){return J({error:"server",msg:String(e&&e.message||e)},500)}}
  const res=await env.ASSETS.fetch(req);
  const h=new Headers(res.headers);h.set("X-Content-Type-Options","nosniff");h.set("Referrer-Policy","strict-origin-when-cross-origin");
  return new Response(res.body,{status:res.status,headers:h})}};
