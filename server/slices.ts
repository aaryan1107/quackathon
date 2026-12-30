import type {AnyNode} from "domhandler";
import * as cheerio from "cheerio";
import { hash } from "./cache.js";
import {estimateTokens,extractTables,detectAuthWall,extractPublishedDate,detectMediaEmbeds,type WarningItem,type MediaSlice} from "./analyzer.js";

export interface Slice {
  slice_id:string; title:string; content:string; tokens:number;
  kind:"section"|"table"|"video";
  structuredTable?:{headers:string[];rows:string[][]};
  videoMeta?:{mediaUrl:string;mediaKind:MediaSlice["kind"];segments:{text:string;offsetMs:number}[]};
}
export function slice(kind:Slice["kind"],title:string,content:string):Slice {
  return {kind,title,content,tokens:estimateTokens(content),slice_id:"slice-"+hash(content)};
}

function strip($:cheerio.CheerioAPI) {
  let count=0;
  $("script,noscript,template").remove();
  // Simple embedded rules, then inline declarations. No external stylesheets.
  $("style").each((_,node)=>{
    for(const [,sel,rule] of $(node).text().matchAll(/([^{}]+)\{([^{}]*)\}/g)){
      if(!/^[\w.,# >-]+$/.test(sel.trim())) continue;
      try { $(sel.trim()).each((_,e)=>{ $(e).attr("style",rule+";"+($(e).attr("style")||"")); }); } catch {}
    }
  }).remove();
  $("*").add($.root()).contents().each((_,el)=>{
    if(el.type==="comment"){
      if(el.data.trim()) count++;
      $(el).remove();
    }
  });
  const white=/^(white|#fff(?:fff)?|rgb\(255,255,255\))$/;
  $("*").each((_,el)=>{
    if(el.type!=="tag")return; const n=$(el);
    if(!n.parents("html").length && el.name!=="html")return;
    const css=Object.fromEntries((n.attr("style")||"").toLowerCase().replace(/\s|!important/g,"").split(";").map(x=>x.split(":")));
    const zero=/^0(?:\.0+)?(?:px|em|rem|%)?$/;
    let bg=css.background||css["background-color"];
    if(white.test(css.color)&&!bg){
      for(const parent of n.parents().toArray()){
        const m=($(parent).attr("style")||"").toLowerCase().replace(/\s/g,"").match(/background(?:-color)?:([^;!]+)/);
        if(m){bg=m[1];break;}
      }
    }
    if(n.is("[hidden],.sr-only")||n.attr("aria-hidden")?.toLowerCase()==="true"||
      css.display==="none"||css.visibility==="hidden"||zero.test(css.opacity)||zero.test(css["font-size"])||
      css.color==="transparent"||(white.test(css.color)&&white.test(bg||"white"))||
      [css.left,css.top,css.right,css.bottom,css["text-indent"],css.transform].some(x=>/-\d{3,}(?:px|em|vw|vh)|-100%/.test(x))||
      css["clip-path"]==="inset(50%)"||css.clip==="rect(0,0,0,0)"){
      if(n.text().trim())count++;
      n.remove();
    }
  });
  return count;
}

export function parse(url:string,html:string,status=200){
  const $=cheerio.load(html);
  const removed=strip($);
  const title=$("title").first().text().trim()||url;
  const warnings:WarningItem[]=[];
  if(removed)warnings.push({code:"prompt_injection",severity:"medium",message:removed+" hidden blocks/comments removed. Intent unknown."});
  const wall=detectAuthWall(status,$("body").text().trim(),$.html());
  if(wall)warnings.push(wall);
  const media=detectMediaEmbeds($,url);
  const slices:Slice[]=[];
  let heading="Overview", parts:string[]=[];
  function flush(){
    const text=parts.join("").replace(/[ \t]+/g," ").replace(/ *\n+ */g,"\n").trim();
    if(text)slices.push(slice("section",heading,text));
    parts=[];
  }
  function visit(node:AnyNode){
    if(node.type==="text"){parts.push(node.data);return}
    if(node.type!=="tag")return;
    const n=$(node),name=node.name;
    if(/^h[1-6]$/.test(name)){flush();heading=n.text().trim()||"Untitled";}
    if(name==="table"){
      flush();
      const t=extractTables(cheerio.load($.html(node)))[0];
      const caption=n.find("caption").text().trim();
      if(t)slices.push({...slice("table",caption||heading,[caption,t.markdown].filter(Boolean).join("\n")),structuredTable:{headers:t.headers,rows:t.rows}});
      return;
    }
    if(name==="figure"){
      flush();
      const content=n.find("figcaption").text().trim();
      const values=n.find("svg text, [data-value], img[alt], td, th").toArray().map(e=>$(e).attr("data-value")||$(e).attr("alt")||$(e).text());
      const body=[content,...values].join("\n").trim()||n.text().trim();
      if(body)slices.push(slice("section",content||heading,body));
      return;
    }
    const block=/^(div|p|li|br|section|article|pre|h[1-6]|blockquote|hr|dt|dd)$/.test(name);
    if(block)parts.push("\n");
    n.contents().each((_,child)=>visit(child));
    if(block)parts.push("\n");
  }
  if(!wall){$("body").contents().each((_,child)=>visit(child));flush();}
  if(!wall&&!slices.length&&!media.length)warnings.push({code:"blank_shell",severity:"medium",message:"No readable content"});
  return {url,title,date:extractPublishedDate($,$.html()),warnings,removed,blocked:wall?.code==="login_wall",slices,media:wall?[]:media};
}
