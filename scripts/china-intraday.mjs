import fs from "node:fs/promises";
const file="market-snapshot.json",snapshot=JSON.parse(await fs.readFile(file,"utf8"));
const now=new Date(),jst=new Date(now.getTime()+9*60*60*1000),date=jst.toISOString().slice(0,10),hour=jst.getUTCHours(),minute=jst.getUTCMinutes(),jstMinutes=hour*60+minute;
const session=jstMinutes>=630&&jstMinutes<750?"morning":jstMinutes>=840&&jstMinutes<960?"afternoon":null;
if(!session){console.log("Outside China opening-monitor windows.");process.exit(0);}
const openClock=session==="morning"?"10:30":"14:00",openAt=Date.parse(date+"T"+openClock+":00+09:00");
// Use only same-day 5-minute bars; never carry a prior session into today.
const specs=[["kospi","^KS11",.18],["shanghai","000001.SS",.18],["csi300","000300.SS",.34],["hangseng","^HSI",.30],["nikkei","^N225",0]];
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
async function getBars(id,ticker){
 const url="https://query1.finance.yahoo.com/v8/finance/chart/"+encodeURIComponent(ticker)+"?range=1d&interval=5m";
 const r=await fetch(url,{headers:{"User-Agent":"Mozilla/5.0"},signal:AbortSignal.timeout(15000)});
 if(!r.ok)throw Error(id+" Yahoo HTTP "+r.status);
 const result=(await r.json()).chart?.result?.[0];if(!result)throw Error(id+" 5-minute data unavailable");
 const q=result.indicators?.quote?.[0]||{},bars=(result.timestamp||[]).map((t,i)=>({time:t*1000,open:q.open?.[i]??null,close:q.close?.[i]??null})).filter(x=>Number.isFinite(x.close)&&new Date(x.time).toLocaleDateString("en-CA",{timeZone:"Asia/Tokyo"})===date);
 if(!bars.length)throw Error(id+" has no bars");
 const last=bars.at(-1),after=bars.filter(x=>x.time>=openAt),first=after[0],meta=result.meta||{};
 const p=Number(meta.chartPreviousClose??meta.previousClose),fallback=Number(snapshot.quotes?.[id]?.price),base=Number.isFinite(p)&&p>0?p:Number.isFinite(fallback)&&fallback>0?fallback:null;
 const opening=first?.open??first?.close??null;
 return {price:last.close,dayChangePct:base?(last.close/base-1)*100:null,sinceOpenPct:first&&opening?(last.close/opening-1)*100:null,sourceTime:new Date(last.time).toISOString(),previousClose:base,barsSinceOpen:after.length};
}
const settled=await Promise.allSettled(specs.map(async([id,ticker,weight])=>[id,{...(await getBars(id,ticker)),weight}]));
const indices={},errors=[];for(const x of settled){if(x.status==="fulfilled")indices[x.value[0]]=x.value[1];else errors.push(String(x.reason?.message||x.reason));}
const usable=specs.filter(x=>x[0]!=="nikkei").map(([id])=>({weight:indices[id]?.weight,value:indices[id]?.sinceOpenPct})).filter(x=>Number.isFinite(x.value));
let pulsePct=null,adjustments={nikkei:0,topix:0,fang:0};
if(usable.length<2){console.log(JSON.stringify({date,session,validIndexCount:usable.length,errors,skipped:"2指数以上の当日5分足が取得できないため、前回の有効データを保持"}));process.exit(0);}
if(usable.length>=2){
 const total=usable.reduce((s,x)=>s+x.weight,0);pulsePct=usable.reduce((s,x)=>s+x.value*x.weight,0)/total;
 const n=clamp(pulsePct*2.4,-3,3);adjustments={nikkei:n,topix:n*.65,fang:0};
 for(const f of snapshot.forecasts||[]){
  const base=Number.isFinite(f.baseProbability)?f.baseProbability:Number(f.probability);f.baseProbability=base;
  const adj=adjustments[f.id]??0;f.intradayAdjustmentPct=Number(adj.toFixed(2));
  f.probability=Number(clamp(base+adj,28,72).toFixed(1));f.direction=f.probability>=50?"上昇":"下落";f.intradaySignal=Number(pulsePct.toFixed(3));
 }
}
snapshot.dailyGeneratedAt=snapshot.dailyGeneratedAt||snapshot.generatedAt;snapshot.intradayUpdatedAt=now.toISOString();snapshot.generatedAt=now.toISOString();
snapshot.asiaIntraday={date,session,sessionLabel:session==="morning"?"午前 10:30 開始後":"午後 14:00 再開後",updatedAt:now.toISOString(),indices,pulsePct,forecastAdjustments:adjustments,validIndexCount:usable.length,errors,note:usable.length>=2?"5分足の開始後変化による暫定補正。":"2指数未満のため予測確率は補正していません。"};
await fs.writeFile(file,JSON.stringify(snapshot,null,2)+"\n");
console.log(JSON.stringify({date,session,validIndexCount:usable.length,pulsePct,forecastAdjustments:adjustments,errors}));
