import { canonical, read, save, trace } from "./cache.js";
const PRODUCK_BASE = "https://agentic.tryproduck.com/api/v1";

function getApiKey(): string {
  const key = process.env.PRODUCK_API_KEY?.trim();
  if (!key) {
    throw new Error("PRODUCK_API_KEY is not set in .env");
  }
  return key;
}

export async function callProduck<T = unknown>(
  routeId: string,
  payload: {
    body?: Record<string, unknown>;
    query?: Record<string, string | number | boolean>;
    path_params?: Record<string, string>;
  }
): Promise<T> {
  return request(routeId,{route_id:routeId,...payload}) as Promise<T>;
}

interface RecordEntry { status:number; body:unknown }
const active = new Map<string,Promise<RecordEntry>>();
export async function request(route:string,args?:object) {
  const key=canonical([route,args]);
  const cached=read<RecordEntry>("responses",key);
  const steps=trace.getStore();
  let record=cached;
  if(!record){
    if(process.env.QUACK_OFFLINE==="1") throw new Error("Offline cache miss: "+route);
    const pending=active.get(key);
    if(!pending){
      active.set(key,(async()=>{
        const secret=getApiKey();
        const endpoint=route.startsWith("/")?route:"/call";
        const res=await fetch(PRODUCK_BASE+endpoint,{
          method:args?"POST":"GET",
          headers:{Authorization:"Bearer "+secret,"Content-Type":"application/json"},
          body:args?JSON.stringify(args):undefined,signal:AbortSignal.timeout(25000)
        });
        const raw=await res.text();
        if(raw.includes(secret)) throw new Error("Rejected credential echo");
        let body;
        try { body=JSON.parse(raw) } catch {body=null}
        const entry={status:res.status,body};
        save("responses",key,entry);
        return entry;
      })().finally(()=>active.delete(key)));
    }
    record=await active.get(key)!;
  }
  steps?.push(route+" · "+(cached?"cache":"network")+" · "+record.status);
  if(record.status>=400 || record.body==null || (record.body as any).success===false || Number((record.body as any).status)>=400)
    throw new Error("Produck "+route+" failed ("+record.status+")");
  return record.body;
}

export async function checkProduckHealth(): Promise<{ ok: boolean; servicesCount?: number; error?: string }> {
  try {
    const data:any = await request("/services");
    const list = Array.isArray(data) ? data : data.services || [];
    return { ok: true, servicesCount: list.length };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export function extractProduckBody<T = Record<string, unknown>>(raw: unknown): T {
  if (raw && typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    if (obj.body && typeof obj.body === "object") return obj.body as T;
    if (obj.data && typeof obj.data === "object") return obj.data as T;
  }
  return raw as T;
}
