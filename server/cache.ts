import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";

export const hash = (s:string) => createHash("sha256").update(s).digest("hex");
const root = () => process.env.QUACK_CACHE || ".quacklens";
export const trace = new AsyncLocalStorage<string[]>();
function dir(kind:string) {
  const path = join(root(),kind);
  mkdirSync(path,{recursive:true, mode:0o700});
  return path;
}
export function read<T>(kind:string,key:string):T|undefined {
  try {return JSON.parse(readFileSync(join(dir(kind),hash(key)),"utf8"))}
  catch(e:any){ if(e.code !== "ENOENT") throw e; }
}
export function save(kind:string,key:string,value:unknown) {
  const path = join(dir(kind),hash(key));
  const tmp = path+"."+randomUUID();
  writeFileSync(tmp,JSON.stringify(value),{mode:0o600});
  renameSync(tmp,path);
}
export function logOpen(entry:object){
  appendFileSync(join(dir("logs"),"open.jsonl"),JSON.stringify(entry)+"\n",{mode:0o600});
}
export function canonical(value:unknown):string {
  return JSON.stringify(value,(_,v)=>v && typeof v==="object" && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])) : v);
}
