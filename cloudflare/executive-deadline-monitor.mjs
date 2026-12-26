/**
 * Michelle Rogers Executive — scheduled deadline monitor.
 * No owner access token, Supabase service role, or browser credential is used.
 */
const RELEASE = "2026.12.17-2";
const json = (obj,status=200,extraHeaders) => new Response(JSON.stringify(
  obj && typeof obj === "object" && typeof obj.error === "string" && !obj.code
    ? { ...obj, code: status === 404 ? "not_found" : status === 405 ? "method_not_allowed" : "error" } : obj),{
  status, headers:{"content-type":"application/json","cache-control":"no-store","x-content-type-options":"nosniff","referrer-policy":"no-referrer","x-executive-worker-release":RELEASE,...extraHeaders}
});
export default {
  async fetch(request, env) {
    const url=new URL(request.url);
    if(url.pathname==="/health") {
      if(!["GET","HEAD"].includes(request.method)) return json({error:"Method not allowed"},405,{allow:"GET, HEAD"});
      const health=json({service:"executive-deadline-monitor",status:"ok",release:RELEASE,
        configured:{supabase:!!env?.SUPABASE_URL,scheduler_token:!!env?.EXECUTIVE_SCHEDULER_TOKEN,publishable_key:!!env?.SUPABASE_PUBLISHABLE_KEY},
        schedule:"*/30 * * * *",time:new Date().toISOString()});
      return request.method==="HEAD" ? new Response(null,{status:health.status,headers:health.headers}) : health;
    }
    return json({error:"Not found"},404);
  },
  async scheduled(_event,env,ctx) {
    ctx.waitUntil((async()=>{
      const started=Date.now();
      try {
        const base=new URL(String(env.SUPABASE_URL||"").trim());
        if(base.protocol!=="https:" || base.hostname!=="bimmfmydbmooarobilsq.supabase.co")
          throw Error("Unexpected Executive Supabase host");
        const token=String(env.EXECUTIVE_SCHEDULER_TOKEN||"").trim();
        const key=String(env.SUPABASE_PUBLISHABLE_KEY||"").trim();
        if(token.length<32||!key)throw Error("Executive scheduler binding missing");
        const ctrl=new AbortController();
        const timer=setTimeout(()=>ctrl.abort(),15000);
        let result;
        try {
          const res=await fetch(new URL("/rest/v1/rpc/executive_refresh_due_tasks",base),{
            method:"POST",
            headers:{"apikey":key,"authorization":"Bearer "+key,"content-type":"application/json"},
            body:JSON.stringify({token}),
            redirect:"manual",
            signal:ctrl.signal
          });
          if(!res.ok)throw Error("Executive scheduler RPC HTTP "+res.status);
          result=await res.json();
        } finally { clearTimeout(timer); }
        if(!Number.isInteger(result?.refreshed)||result.refreshed<0)throw Error("Unexpected scheduler response");
        console.log(JSON.stringify({event:"deadline_refresh_ok",release:RELEASE,refreshed:result.refreshed,ms:Date.now()-started}));
      } catch (error) {
        console.error(JSON.stringify({event:"deadline_refresh_failed",release:RELEASE,error:error?.name||"unknown",ms:Date.now()-started}));
        throw error;
      }
    })());
  }
};
