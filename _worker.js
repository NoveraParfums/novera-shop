// Novera Parfums – Cloudflare Pages (advanced mode)
// Bindings im Cloudflare-Dashboard: D1 "DB" (novera-orders), Variable/Secret "ADMIN_KEY"
const J=(o,s=200)=>new Response(JSON.stringify(o),{status:s,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store"}});
const OWN=/^orders\/[A-Za-z0-9_-]{20,64}$/;           // Kunden: nur eigene Bestell-Datei (zufaellige ID)
const ANY=/^[A-Za-z0-9_-]{1,40}\/[A-Za-z0-9_-]{1,64}$/;
function isAdmin(req,env){const k=req.headers.get("x-admin-key")||"";const a=env.ADMIN_KEY||"";
  if(!a||k.length!==a.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^k.charCodeAt(i);return d===0}
async function api(req,env,url){
  if(!env.DB)return J({error:"db_missing"},500);
  const p=url.pathname,path=url.searchParams.get("path")||"",admin=isAdmin(req,env);
  if(p==="/api/admin/check")return J({ok:admin},admin?200:401);
  if(p==="/api/list"){if(!admin)return J({error:"forbidden"},403);
    const pre=(url.searchParams.get("prefix")||"orders")+"/";
    const r=await env.DB.prepare("SELECT path,data,updated FROM docs WHERE path LIKE ?1 ORDER BY updated DESC").bind(pre+"%").all();
    return J({docs:(r.results||[]).map(x=>({id:x.path.slice(pre.length),data:JSON.parse(x.data),updated:x.updated}))})}
  if(p==="/api/doc"){
    if(!ANY.test(path))return J({error:"bad_path"},400);
    if(!admin&&!OWN.test(path))return J({error:"forbidden"},403);
    if(req.method==="GET"){const r=await env.DB.prepare("SELECT data FROM docs WHERE path=?1").bind(path).first();
      return J(r?{exists:true,data:JSON.parse(r.data)}:{exists:false})}
    if(req.method==="PUT"){const t=await req.text();if(t.length>200000)return J({error:"too_large"},413);
      let o;try{o=JSON.parse(t)}catch(e){return J({error:"bad_json"},400)}
      if(!o||typeof o!=="object"||!Array.isArray(o.list)||o.list.length>200)return J({error:"bad_data"},400);
      await env.DB.prepare("INSERT INTO docs(path,data,updated) VALUES(?1,?2,?3) ON CONFLICT(path) DO UPDATE SET data=excluded.data,updated=excluded.updated").bind(path,JSON.stringify(o),Date.now()).run();
      return J({ok:true})}
    if(req.method==="DELETE"){if(!admin)return J({error:"forbidden"},403);
      await env.DB.prepare("DELETE FROM docs WHERE path=?1").bind(path).run();return J({ok:true})}
    return J({error:"method"},405)}
  return J({error:"not_found"},404)}
export default{async fetch(req,env){const url=new URL(req.url);
  if(url.pathname.startsWith("/api/")){try{return await api(req,env,url)}catch(e){return J({error:"server",msg:String(e&&e.message||e)},500)}}
  const res=await env.ASSETS.fetch(req);
  const h=new Headers(res.headers);h.set("X-Content-Type-Options","nosniff");h.set("Referrer-Policy","strict-origin-when-cross-origin");
  return new Response(res.body,{status:res.status,headers:h})}};
