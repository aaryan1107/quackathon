import {parse,type Slice} from "./slices.js";
import {hash,logOpen,read,save} from "./cache.js";
import {estimateTokens,isDirectVideoOrSocialUrl, type WarningItem} from "./analyzer.js";
import { callProduck, extractProduckBody } from "./produck.js";
export type AgentRole = "general" | "engineering" | "sales" | "security";
export type Freshness = "any" | "day" | "week" | "month" | "year";

export interface FindResult {
  url: string;
  title: string;
  date: string | null;
  trustScore: number;
  whyItFits: string;
  sourceEngine: "exa" | "tavily";
  hasVideoHint: boolean;
}

const ROLE_QUERY_AUGMENT: Record<AgentRole, string> = {
  general: "",
  engineering: "documentation API reference rate limits changelog github",
  sales: "pricing plans per seat enterprise cost",
  security: "security advisory CVE breach SOC2 trust compliance",
};

const SPAM_DOMAIN_PATTERNS = [
  /top10|best-.*-list|review-?hub|affiliate|coupon|versus\.com|g2\.com\/compare/i,
  /medium\.com\/@.*best-/i,
];

function computeTrustAndReason(
  url: string,
  title: string,
  role: AgentRole,
  date: string | null
): { trustScore: number; whyItFits: string } {
  let score = 0.72;
  const reasons: string[] = [];
  let host = "";
  try {
    host = new URL(url).hostname.replace(/^www\./, "");
  } catch {
    host = url;
  }

  if (/^(docs\.|developer\.|api\.|github\.com|trust\.|security\.)/i.test(host)) {
    score += 0.18;
    reasons.push("primary/official technical source");
  }
  if (/\/(docs|pricing|security|trust|changelog|api|reference)\b/i.test(url)) {
    score += 0.08;
  }
  if (SPAM_DOMAIN_PATTERNS.some((re) => re.test(url) || re.test(title))) {
    score -= 0.35;
    reasons.push("penalized possible listicle/affiliate pattern");
  }

  if (role === "engineering" && /(docs|api|github|reference|changelog|sdk)/i.test(url + " " + title)) {
    score += 0.08;
    reasons.push("matches engineering intent");
  } else if (role === "sales" && /(pricing|plans|enterprise|seat|cost)/i.test(url + " " + title)) {
    score += 0.08;
    reasons.push("matches pricing/sales intent");
  } else if (role === "security" && /(security|cve|breach|trust|compliance|soc2)/i.test(url + " " + title)) {
    score += 0.08;
    reasons.push("matches security/compliance intent");
  }

  if (date) {
    const year = Number(date.slice(0, 4));
    if (year >= 2025) {
      score += 0.05;
      reasons.push(`recent (${date})`);
    } else if (year <= 2023) {
      score -= 0.1;
      reasons.push(`older source (${date})`);
    }
  }

  if (reasons.length === 0) reasons.push(`relevant on ${host}`);
  return {
    trustScore: Number(Math.max(0.1, Math.min(0.99, score)).toFixed(2)),
    whyItFits: reasons.join("; "),
  };
}

function freshnessToStartDate(freshness: Freshness): string | undefined {
  if (freshness === "any") return undefined;
  const now = new Date();
  const days = freshness === "day" ? 1 : freshness === "week" ? 7 : freshness === "month" ? 30 : 365;
  now.setUTCDate(now.getUTCDate() - days);
  return now.toISOString().slice(0,10)+"T00:00:00Z";
}

export async function find(query:string, requestedRole?:AgentRole, requestedFreshness?:Freshness) {
  const params={query,role:requestedRole,freshness:requestedFreshness};
  const started = Date.now();
  const role: AgentRole = params.role || "general";
  const freshness: Freshness = params.freshness || "any";
  const augmented = ROLE_QUERY_AUGMENT[role] ? `${params.query} ${ROLE_QUERY_AUGMENT[role]}` : params.query;
  const startPublishedDate = freshnessToStartDate(freshness);

  const [exaRes, tavilyRes] = await Promise.allSettled([
    callProduck("exa:post:/search", {
      body: {
        query: augmented,
        ...(startPublishedDate ? { startPublishedDate } : {}),
      },
    }),
    callProduck("tavily:post:/search", {
      body: {
        query: augmented,
        max_results: 6,
        ...(freshness !== "any" ? { time_range: freshness } : {}),
      },
    }),
  ]);

  const seen = new Set<string>();
  const merged: FindResult[] = [];

  if (exaRes.status === "fulfilled") {
    const body = extractProduckBody<{ results?: Array<Record<string, unknown>> }>(exaRes.value);
    for (const item of body.results || []) {
      const url = String(item.url || "");
      if (!url || seen.has(url)) continue;
      seen.add(url);
      const title = String(item.title || url);
      const rawDate = item.publishedDate ? String(item.publishedDate).slice(0, 10) : null;
      const { trustScore, whyItFits } = computeTrustAndReason(url, title, role, rawDate);
      merged.push({
        url,
        title,
        date: rawDate,
        trustScore,
        whyItFits,
        sourceEngine: "exa",
        hasVideoHint: isDirectVideoOrSocialUrl(url),
      });
    }
  }

  if (tavilyRes.status === "fulfilled") {
    const body = extractProduckBody<{ results?: Array<Record<string, unknown>> }>(tavilyRes.value);
    for (const item of body.results || []) {
      const url = String(item.url || "");
      if (!url || seen.has(url)) continue;
      seen.add(url);
      const title = String(item.title || url);
      const rawDate = item.published_date ? String(item.published_date).slice(0, 10) : null;
      const { trustScore, whyItFits } = computeTrustAndReason(url, title, role, rawDate);
      merged.push({
        url,
        title,
        date: rawDate,
        trustScore,
        whyItFits,
        sourceEngine: "tavily",
        hasVideoHint: isDirectVideoOrSocialUrl(url),
      });
    }
  }

  if (merged.length === 0 && exaRes.status === "rejected" && tavilyRes.status === "rejected") {
    throw new Error(`Both search providers failed: ${exaRes.reason}`);
  }

  merged.sort((a, b) => b.trustScore - a.trustScore);

  return {
    query: params.query,
    role,
    freshness,
    latencyMs: Date.now() - started,
    results: merged.slice(0, 8).map(r=>({...r,freshness:r.date??"unknown"})),
  };
}

type Page = ReturnType<typeof parse>;
type Stored = Slice & {fullPageTokens:number;url:string};
function base(url:string){
  const u=new URL(url);
  if(!/^https?:$/.test(u.protocol)||u.username||u.password)throw Error("Expected a public HTTP URL");
  u.hash="";
  return u.href;
}

async function loadPage(url:string):Promise<Page>{
  const raw=await callProduck("firecrawl:post:/scrape",{body:{url,formats:["rawHtml","html"],onlyMainContent:false}});
  const result=extractProduckBody<any>(raw);
  const body=result?.data??result;
  const html=body?.rawHtml||body?.html;
  const status=Number(body?.metadata?.statusCode||200);
  if(!html&&![401,403].includes(status))throw Error("Firecrawl returned no HTML");
  return parse(url,html||"",status);
}

function backing(s:Slice,query:string){
  const terms=(query.toLowerCase().match(/[\p{L}\p{N}]+/gu)||[])
    .filter(t=>!(/^(what|is|the|how|many|much|a|an|are|does|for|of|in|on|to|can|i|which|who|when|where|do|and|please)$/.test(t)));
  if(!terms.length)return null;
  const sentences=s.content.split(/\n|(?<=[.!?])\s+/u);
  for(const line of sentences){
    const words:string[]=line.toLowerCase().match(/[\p{L}\p{N}]+/gu)||[];
    if(!line.endsWith("?") && words.length>terms.length && terms.every(t=>words.includes(t)))
      return {sentence:line,method:"verbatim line or sentence containing all query terms",offset:s.content.indexOf(line)};
  }
  return null;
}

export async function inspect(input:string,query=""){
  const url=base(input),start=performance.now();
  const page=await loadPage(url);
  const {slices,media,...info}=page;
  const fullPageTokens=slices.reduce((n,s)=>n+s.tokens,0);
  let answer:(ReturnType<typeof backing> & {slice:Slice})|null=null;
  const outline=[]; for(const s of slices){
    save("slices",url+"#"+s.slice_id,{...s,url,fullPageTokens});
    const evidence=backing(s,query);
    if(evidence&&!answer)answer={...evidence,slice:s};
    outline.push({slice_id:s.slice_id,kind:s.kind,title:s.title.slice(0,120),tokens:s.tokens,relevance:evidence?1:0});
  }
  save("outline",url,outline.map(s=>s.slice_id));
  return {...info,fullPageTokens,outline,answer,fetchMode:"firecrawl",latencyMs:Math.round(performance.now()-start)};
}

export function open(input:string,slice_id:string){
  const url=base(input);
  const s=read<Stored>("slices",url+"#"+slice_id);
  if(!s||s.url!==url||"slice-"+hash(s.content)!==slice_id){
    const ids=read<string[]>("outline",url)||[];
    throw Object.assign(Error("Unknown slice. Inspect the URL first."),{status:404,available:ids.slice(0,3)});
  }
  logOpen({at:new Date().toISOString(),request:crypto.randomUUID(),urlHash:hash(url),slice_id,
    tokensReturned:estimateTokens(s.content),fullPageTokens:s.fullPageTokens,unit:"estimated chars/4"});
  return s.content;
}
