import fs from "node:fs/promises";
import { fetchFreeXSignals } from "./free-x-signals.mjs";
import { fetchEarningsCalendar } from "./earnings-calendar.mjs";
import { fetchEventSignals } from "./event-signals.mjs";
let macroData={status:"missing",signals:[],series:[],error:"macro-data.json not found"};
try{macroData=JSON.parse(await fs.readFile("macro-data.json","utf8"));}catch{}
const eventSignals=await fetchEventSignals();
await fs.writeFile("event-signals.json",JSON.stringify(eventSignals,null,2)+"\n");

const assets = [
  {id:"fang",name:"NYSE FANG+（参考）",ticker:"^NYFANG",exp:{us:.22,nasdaq:.34,semi:.42,nvda:.28,fx:.08,rates:-.34,oil:-.14,risk:.22,japan:.02}},
  {id:"nikkei",name:"日経225",ticker:"^N225",exp:{us:.23,nasdaq:.20,semi:.34,nvda:.10,fx:.32,rates:-.10,oil:-.18,risk:.14,japan:.20,kospi:.12,shanghai:.08,csi300:.12,hangseng:.08}},
  {id:"topix",name:"TOPIX（1306連動ETF参考）",ticker:"1306.T",exp:{us:.14,nasdaq:.10,semi:.16,nvda:.05,fx:.22,rates:-.10,oil:-.15,risk:.13,japan:.32,kospi:.08,shanghai:.06,csi300:.08,hangseng:.06}}
];
const indicators = [
  ["us","^GSPC"],["nasdaq","^IXIC"],["semi","SOXX"],["nvda","NVDA"],
  ["kospi","^KS11"],["shanghai","000001.SS"],["csi300","ASHR"],["hangseng","^HSI"],
  ["fx","JPY=X"],["dxy","DX-Y.NYB"],["rates","^TNX"],["oil","CL=F"],["brent","BZ=F"],["risk","^VIX"],["japan","1306.T"],["gold","GC=F"],["copper","HG=F"],["hyg","HYG"],["lqd","LQD"]
];
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const jstDate=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Tokyo",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
const dayName=new Intl.DateTimeFormat("en-US",{timeZone:"Asia/Tokyo",weekday:"short"}).format(new Date());
let previousAsiaIntraday=null;
try{const previous=JSON.parse(await fs.readFile("market-snapshot.json","utf8"));if(previous.asiaIntraday?.date===jstDate&&Number(previous.asiaIntraday.validIndexCount)>=2)previousAsiaIntraday=previous.asiaIntraday;}catch{}
// Always publish a fresh, explicit degraded-state heartbeat before external providers run.
// The completed snapshot below replaces this placeholder when collection succeeds.
await fs.writeFile("market-snapshot.json",JSON.stringify({
 schemaVersion:1,generatedAt:new Date().toISOString(),date:jstDate,status:"collecting",
 quotes:{},forecasts:[],news:[],eventSignals:{status:"collecting"},xSignals:{status:"pending",posts:[]},
 source:"server-side GitHub Actions market collector",
 note:"Collection is in progress; this placeholder is not a completed forecast."
},null,2)+"\n");
// Run on weekends too so server-side quotes/news snapshots remain fresh; daily forecast history is still weekday-only.

function buildTechnicalSeries(closes){
 const mean=a=>a.reduce((s,v)=>s+v,0)/a.length;
 const rows=[],widths=[];
 for(let i=0;i<closes.length;i++){
  const row={};
  for(const n of [5,25,75,200])row["sma"+n]=i+1>=n?mean(closes.slice(i-n+1,i+1)):null;
  if(i>=19){
   const w=closes.slice(i-19,i+1),m=mean(w),sd=Math.sqrt(w.reduce((s,v)=>s+(v-m)**2,0)/w.length);
   row.bbMiddle=m;row.bbUpper=m+2*sd;row.bbLower=m-2*sd;
   row.bbPercentB=sd?((closes[i]-row.bbLower)/(row.bbUpper-row.bbLower)):0.5;
   row.bbWidth=m?(row.bbUpper-row.bbLower)/m*100:0;
  }else{row.bbMiddle=null;row.bbUpper=null;row.bbLower=null;row.bbPercentB=null;row.bbWidth=null;}
  rows.push(row);if(row.bbWidth!==null)widths.push(row.bbWidth);
 }
 const last=rows.at(-1),price=closes.at(-1);
 const rank=last.bbWidth===null?null:widths.slice(-60).filter(v=>v<=last.bbWidth).length/Math.min(60,widths.length);
 let score=0;
 if(last.sma25!==null)score+=price>last.sma25 ? .18 : -.18;
 if(last.sma75!==null)score+=price>last.sma75 ? .14 : -.14;
 if(last.sma200!==null)score+=price>last.sma200 ? .10 : -.10;
 if(last.sma5!==null&&last.sma25!==null)score+=last.sma5>last.sma25 ? .14 : -.14;
 if(last.sma25!==null&&last.sma75!==null)score+=last.sma25>last.sma75 ? .12 : -.12;
 if(last.sma75!==null&&last.sma200!==null)score+=last.sma75>last.sma200 ? .08 : -.08;
 const p=last.bbPercentB;
 if(p!==null){if(p>1)score+=score>0 ? .05 : -.10;else if(p<0)score+=score<0 ? -.05 : .10;else if(p>=.5)score+=.07;else if(p<=.25)score-=.07;}
 const trend=score>.22?"上昇トレンド":score<-.22?"下降トレンド":"方向感が弱い";
 const crossState=last.sma5!==null&&last.sma25!==null?(last.sma5>last.sma25?"5日線＞25日線":"5日線＜25日線"):"短期線データ不足";
 const midCross=last.sma25!==null&&last.sma75!==null?(last.sma25>last.sma75?"25日線＞75日線":"25日線＜75日線"):"中期線データ不足";
 const bbState=p===null?"算出中":p>1?"+2σ上抜け":p<0?"-2σ下抜け":p>=.8?"上限寄り":p<=.2?"下限寄り":"バンド内";
 return {rows:rows.map(r=>({sma5:r.sma5,sma25:r.sma25,sma75:r.sma75,sma200:r.sma200,bbMiddle:r.bbMiddle,bbUpper:r.bbUpper,bbLower:r.bbLower})),current:{sma5:last.sma5,sma25:last.sma25,sma75:last.sma75,sma200:last.sma200,bbMiddle:last.bbMiddle,bbUpper:last.bbUpper,bbLower:last.bbLower,bbPercentB:p,bbWidth:last.bbWidth,bbWidthPercentile:rank,squeeze:rank!==null&&rank<=.2,bbState,trend,crossState,midCross,score:Math.max(-1,Math.min(1,score))}};
}
function fxInterventionRisk(q){
 if(!q)return {score:0,label:"データ不足"};
 const p=q.price;
 let base=p>=160.5 ? .95 : p>=159.5 ? .82 : p>=158.5 ? .62 : p>=157.5 ? .38 : .12;
 const smaStretch=q.technical?.sma25?(q.price/q.technical.sma25-1):0;
 const pace=(q.day>=.8 ? .10 : 0)+(q.week>=1.8 ? .10 : 0)+(q.technical?.bbPercentB>1 ? .06 : 0)+(smaStretch>.01 ? .05 : 0);
 const score=Math.min(1,base+pace);
 return {score,label:score>=.8?"非常に高い":score>=.6?"高い":score>=.35?"警戒":"通常"};
}
const criticalIndexTickers=new Set(["^NYFANG","^N225","1306.T"]);
function quoteDateIsFresh(dateISO){
 const age=Math.round((Date.parse(jstDate+"T00:00:00Z")-Date.parse(dateISO+"T00:00:00Z"))/86400000);
 const maxAge=dayName==="Mon"?3:1;
 return Number.isFinite(age)&&age>=0&&age<=maxAge;
}

async function quoteNikkeiFred(){
 const url="https://fred.stlouisfed.org/graph/fredgraph.csv?id=NIKKEI225";
 const r=await fetch(url,{headers:{"User-Agent":"Mozilla/5.0"},signal:AbortSignal.timeout(20000)});
 if(!r.ok)throw new Error("FRED Nikkei CSV HTTP "+r.status);
 const csv=await r.text(),pairs=[];
 for(const line of csv.split(/\r?\n/).slice(1)){
  const m=line.match(/^(\d{4}-\d{2}-\d{2}),([0-9.]+)$/);
  if(!m)continue;
  const c=Number(m[2]);if(!Number.isFinite(c)||c<=0)continue;
  pairs.push({t:Date.parse(m[1]+"T06:00:00Z")/1000,c});
 }
 if(pairs.length<25)throw new Error("FRED Nikkei history insufficient: "+pairs.length);
 const c=pairs.map(v=>v.c),last=c.at(-1),prev=c.at(-2),w=c.at(-6),m=c.at(-22);
 const daily=c.slice(1).map((v,i)=>Math.log(v/c[i]));
 const vol=Math.sqrt(daily.slice(-20).reduce((s,v)=>s+v*v,0)/Math.min(20,daily.length))*Math.sqrt(252)*100;
 const avg60=c.slice(-Math.min(60,c.length)).reduce((s,v)=>s+v,0)/Math.min(60,c.length);
 const technical=buildTechnicalSeries(c);
 const series=pairs.map((v,i)=>({dateISO:new Date(v.t*1000).toISOString().slice(0,10),price:v.c,...technical.rows[i]}));
 const result={price:last,day:(last/prev-1)*100,week:(last/w-1)*100,month:(last/m-1)*100,vol,avg60,technical:technical.current,series,dateISO:series.at(-1).dateISO,source:"FRED NIKKEI225 (Nikkei Industry Research Institute)"};
 if(!quoteDateIsFresh(result.dateISO))throw new Error("FRED Nikkei quote stale "+result.dateISO);
 return result;
}
async function quoteCsi300Tencent(){
 const url="https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?_var=kline_dayqfq&param=sh510300,day,,,500,qfq";
 const r=await fetch(url,{headers:{"User-Agent":"Mozilla/5.0","Referer":"https://finance.qq.com/","Cache-Control":"no-cache"},signal:AbortSignal.timeout(20000)});
 if(!r.ok)throw new Error("Tencent CSI300 HTTP "+r.status);
 const raw=await r.text(),jsonText=raw.includes("=")?raw.slice(raw.indexOf("=")+1):raw;
 const j=JSON.parse(jsonText),node=j?.data?.sh510300,bars=node?.qfqday||node?.day||[];
 if(!Array.isArray(bars))throw new Error("Tencent CSI300 response has no kline data");
 const pairs=bars.map(v=>({dateISO:String(v[0]),c:Number(v[2])}))
  .filter(v=>/^\\d{4}-\\d{2}-\\d{2}$/.test(v.dateISO)&&Number.isFinite(v.c)&&v.c>0)
  .sort((a,b)=>a.dateISO.localeCompare(b.dateISO));
 if(pairs.length<25)throw new Error("Tencent CSI300 history insufficient: "+pairs.length);
 const c=pairs.map(v=>v.c),last=c.at(-1),prev=c.at(-2),w=c.at(-6),m=c.at(-22);
 const daily=c.slice(1).map((v,i)=>Math.log(v/c[i]));
 const vol=Math.sqrt(daily.slice(-20).reduce((s,v)=>s+v*v,0)/Math.min(20,daily.length))*Math.sqrt(252)*100;
 const avg60=c.slice(-Math.min(60,c.length)).reduce((s,v)=>s+v,0)/Math.min(60,c.length);
 const technical=buildTechnicalSeries(c);
 const series=pairs.map((v,i)=>({dateISO:v.dateISO,price:v.c,...technical.rows[i]}));
 const result={price:last,day:(last/prev-1)*100,week:(last/w-1)*100,month:(last/m-1)*100,vol,avg60,technical:technical.current,series,dateISO:series.at(-1).dateISO,source:"Tencent Finance 510300 CSI300 ETF proxy"};
 if(!quoteDateIsFresh(result.dateISO))throw new Error("Tencent CSI300 quote stale "+result.dateISO);
 return result;
}

async function quote(ticker){
 const now=Math.floor(Date.now()/1000),period1=now-370*86400,period2=now+86400;
 const hosts=criticalIndexTickers.has(ticker)?["query1.finance.yahoo.com","query2.finance.yahoo.com"]:["query1.finance.yahoo.com"];
 let best=null,lastError=null;
 for(const host of hosts){
  try{
   const url="https://"+host+"/v8/finance/chart/"+encodeURIComponent(ticker)+"?period1="+period1+"&period2="+period2+"&interval=1d&events=div%2Csplits&includeAdjustedClose=true&_="+Date.now();
   const r=await fetch(url,{headers:{"User-Agent":"Mozilla/5.0","Cache-Control":"no-cache"},signal:AbortSignal.timeout(15000)});
   if(!r.ok)throw new Error("Yahoo HTTP "+r.status+" "+host+" "+ticker);
   const j=await r.json(),x=j.chart?.result?.[0];
   if(!x)throw new Error("No Yahoo data: "+host+" "+ticker);
   const q=x.indicators?.quote?.[0];
   if(!q||!Array.isArray(x.timestamp)||!Array.isArray(q.close))throw new Error("Invalid Yahoo chart payload: "+host+" "+ticker);
   const pairs=x.timestamp.map((t,i)=>({t,c:q.close[i]})).filter(v=>Number.isFinite(v.t)&&Number.isFinite(v.c)&&v.c>0).sort((a,b)=>a.t-b.t);
   if(pairs.length<25)throw new Error("Insufficient history: "+host+" "+ticker);
   const c=pairs.map(v=>v.c),last=c.at(-1),prev=c.at(-2),w=c.at(-6),m=c.at(-22);
   const daily=c.slice(1).map((v,i)=>Math.log(v/c[i]));
   const vol=Math.sqrt(daily.slice(-20).reduce((s,v)=>s+v*v,0)/Math.min(20,daily.length))*Math.sqrt(252)*100;
   const avg60=c.slice(-Math.min(60,c.length)).reduce((s,v)=>s+v,0)/Math.min(60,c.length);
   const technical=buildTechnicalSeries(c);
   const series=pairs.map((v,i)=>({dateISO:new Date(v.t*1000).toISOString().slice(0,10),price:v.c,...technical.rows[i]}));
   const result={price:last,day:(last/prev-1)*100,week:(last/w-1)*100,month:(last/m-1)*100,vol,avg60,technical:technical.current,series,dateISO:series.at(-1).dateISO,source:"Yahoo Finance "+host};
   if(!best||result.dateISO>best.dateISO)best=result;
   if(!criticalIndexTickers.has(ticker)||quoteDateIsFresh(result.dateISO))return result;
   console.log("Yahoo quote is stale; trying alternate host",JSON.stringify({ticker,host,dateISO:result.dateISO}));
  }catch(e){
   lastError=e;
   console.log("Yahoo quote source failed",JSON.stringify({ticker,host,error:String(e)}));
  }
 }
 if(best)throw new Error("Yahoo quote stale "+ticker+" "+best.dateISO);
 throw lastError||new Error("No valid Yahoo quote source: "+ticker);
}

const feeds=[
 ["rates","Federal Reserve interest rates inflation CPI Treasury yields"],
 ["tech","AI semiconductor chip demand Nvidia data center technology stocks Jensen Huang testimony Congress export controls"],
 ["buffett","Warren Buffett death obituary Berkshire Hathaway December 2026 official announcement"],
 ["nvidia","Jensen Huang Nvidia latest news December 2026 Congress testimony"],
 ["ipo","Anthropic IPO index inclusion Nasdaq 100 S&P 500 passive inflows listing pricing demand"],
 ["ipo","Anthropic IPO valuation pricing range bookbuilding oversubscribed delay withdrawal investor demand"],
 ["japan","Japan economy BOJ yen Nikkei stocks"],
 ["aviation","FAA nationwide ground stop lifted air traffic control communications outage flight delays November 13 2026"],
 ["geo","Iran war"],
 ["geo","Strait of Hormuz"],
 ["geo","Houthi attack"],
 ["oil","Brent crude OR WTI crude OR oil prices OR oil supply OR OPEC OR 原油価格 OR 原油高 OR 石油供給"]
];
function sentimentFor(title,category){
 const s=title.toLowerCase();
 if(category==="ipo"){
  const positive=["index inclusion","nasdaq 100","s&p 500","passive inflow","passive demand","index demand","oversubscribed","strong demand","priced above","pricing above","successful debut","strong debut","指数採用","指数組み入れ","パッシブ資金","資金流入","需要旺盛","応募超過","公開価格上限","好調な上場"];
  const negative=["delay","postpone","withdraw","pull","weak demand","undersubscribed","priced below","price range cut","valuation cut","valuation concern","延期","上場延期","撤回","需要低迷","応募不足","公開価格引き下げ","評価額引き下げ","割高懸念"];
  const p=positive.some(w=>s.includes(w)),n=negative.some(w=>s.includes(w));
  if(p&&!n)return .85;
  if(n&&!p)return -.9;
  return 0;
 }
 const relief=["ceasefire","truce","de-escalation","deescalation","peace deal","talks resume","tensions ease","easing tensions","停戦","和平","緊張緩和","協議再開","攻撃停止"];
 const escalation=["airstrike","air strike","missile attack","tanker hit","tanker attack","pipeline attack","oil facility attack","military escalation","blockade tightened","strait closure","shipping disrupted","attack","attacks","strike","strikes","explosion","explosions","爆発","攻撃","空爆","ミサイル","タンカー被害","石油施設","パイプライン攻撃","封鎖強化","航行停止"];
 if(category==="aviation")return 0; // 航空管制の復旧は主要指数に対して中立扱い
 if(category==="geo"){
  if(relief.some(w=>s.includes(w)))return .85;
  if(escalation.some(w=>s.includes(w)))return -.9;
  if(["war","conflict","iran","israel","houthi","hormuz","戦争","紛争","イラン","ホルムズ"].some(w=>s.includes(w)))return -.35;
 }
 const pos=["beat","surge","rally","rise","gain","growth","strong demand","upgrade","利下げ","需要増","好調","上昇","反発"];
 const neg=["miss","selloff","plunge","slump","fell","drop","decline","recession","downgrade","tariff","inflation","利上げ","急落","下落","景気後退","関税","懸念","売り"];
 const raw=clamp((pos.filter(w=>s.includes(w)).length-neg.filter(w=>s.includes(w)).length)*.45,-1,1);
 return category==="oil"?-raw:raw;
}
function parseItems(xml,category){
 const out=[];
 for(const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)){
  const b=m[1],get=k=>((b.match(new RegExp("<"+k+">([\\s\\S]*?)</"+k+">"))||[])[1]||"").replace(/<!\[CDATA\[|\]\]>/g,"").replace(/<[^>]+>/g," ").trim();
  const title=get("title"); if(!title)continue;
  const sourceUrl=(b.match(/<source[^>]*url="([^"]+)"/i)||[])[1]||"";
  let domain="";try{domain=new URL(sourceUrl).hostname.toLowerCase().replace(/^www\\./,"")}catch{}
  out.push({title,category,score:sentimentFor(title,category),date:get("pubDate"),link:get("link"),domain});
 }
 return out.slice(0,7);
}
async function newsItems(){
 const all=[];
 for(const [category,q] of feeds){
  try{
   const url="https://news.google.com/rss/search?q="+encodeURIComponent(q+" when:7d")+"&hl=ja&gl=JP&ceid=JP:ja";
   const r=await fetch(url);if(r.ok)all.push(...parseItems(await r.text(),category));
  }catch{}
 }
 return all;
}
let earningsCalendar;
try{earningsCalendar=await fetchEarningsCalendar();}
catch(e){console.log("Earnings calendar unavailable:",String(e));earningsCalendar={asOfDate:jstDate,status:"unavailable",events:[],error:String(e)};}
if(!earningsCalendar||typeof earningsCalendar!=="object")earningsCalendar={asOfDate:jstDate,status:"unavailable",events:[]};
if(!Array.isArray(earningsCalendar.events))earningsCalendar.events=[];
const eventTickers=[...new Set(earningsCalendar.events.map(e=>e.symbol))];
const quoteJobs=[...indicators.map(async ([id,t])=>[id,await quote(t)]),...assets.map(async a=>[a.id,await quote(a.ticker)]),...eventTickers.map(async ticker=>[ticker,await quote(ticker)])];
const settled=await Promise.allSettled(quoteJobs),quotes={},errors=[];
for(const x of settled){if(x.status==="fulfilled")quotes[x.value[0]]=x.value[1];else errors.push(String(x.reason));}
if(!quotes.nikkei){
 try{quotes.nikkei=await quoteNikkeiFred();console.log("Nikkei recovered from FRED",quotes.nikkei.dateISO);}
 catch(e){errors.push(String(e));console.log("FRED Nikkei fallback failed",String(e));}
}
if(!quotes.csi300){
 try{quotes.csi300=await quoteCsi300Tencent();console.log("CSI300 recovered from Eastmoney",quotes.csi300.dateISO);}
 catch(e){errors.push(String(e));console.log("Tencent CSI300 fallback failed",String(e));}
}
let signalNews=[];
let xAttention={posts:0,authors:0,engagement:0};
function earningsRiskForAsset(assetId){
 const baseWeight=assetId==="fang"?.20:assetId==="nikkei"?.055:.045;
 const relevant=earningsCalendar.events.map(e=>{
  const dayDiff=Math.round((Date.parse(e.date+"T12:00:00Z")-Date.parse(earningsCalendar.asOfDate+"T12:00:00Z"))/86400000);
  const afterClose=/after/i.test(e.reportTime),beforeOpen=/before/i.test(e.reportTime);
  let windowWeight=dayDiff===0?(afterClose?1:beforeOpen ? .25 : .65)
   :dayDiff===1?(beforeOpen ? .8 : afterClose ? .7 : .65)
   :dayDiff===2 ? .35
   :dayDiff===3 ? .20
   :dayDiff===4 ? .12
   :dayDiff===5 ? .08
   :dayDiff===-1?(afterClose ? .12 : .05)
   :dayDiff===-2?(afterClose ? .78 : .10):0;
  if(!windowWeight)return null;
  const q=quotes[e.symbol],nasdaq=quotes.nasdaq;
  const relativeStrength=q&&nasdaq?q.month-nasdaq.month:0;
  const bandStretch=q && q.technical && q.technical.bbPercentB > 0.8 ? 0.15 : 0;
  const pricedInScore=clamp((relativeStrength-2)/13,0,1)+bandStretch;
  const pricedIn=clamp(pricedInScore,0,1);
  return {...e,dayDiff,windowWeight,relativeStrength,pricedInScore:pricedIn,
   risk:windowWeight*baseWeight*(1+.35*pricedIn)};
 }).filter(Boolean);
 const score=clamp(relevant.reduce((sum,e)=>sum+e.risk,0),0,.85);
 const avgPriceIn=relevant.length?relevant.reduce((sum,e)=>sum+e.pricedInScore*e.risk,0)/Math.max(.001,relevant.reduce((sum,e)=>sum+e.risk,0)):0;
 return {score,pricedInScore:avgPriceIn,label:earningsCalendar.status==="unavailable"?"決算日程データ未取得":score>=.35?"非常に高い":score>=.18?"高い":score>=.07?"注意":relevant.length?"決算予定あり":"通常",
  dataStatus:earningsCalendar.status,events:relevant.map(e=>({symbol:e.symbol,name:e.name,date:e.date,reportTime:e.reportTime,epsForecast:e.epsForecast,estimateCount:e.estimateCount,dayDiff:e.dayDiff,relativeStrength:e.relativeStrength,pricedInScore:e.pricedInScore,risk:e.risk,sourceUrl:e.sourceUrl}))};
}
const liveNews=await newsItems();
let cachedNews=[];
try{
 let cached;
 try{cached=JSON.parse(await fs.readFile("market-news.json","utf8"));}
 catch{
  const newsResponse=await fetch("https://raw.githubusercontent.com/hiromagic0001-ux/my-investment-forecast/news-cache/market-news.json",{signal:AbortSignal.timeout(12000)});
  if(!newsResponse.ok)throw new Error("news cache HTTP "+newsResponse.status);
  cached=await newsResponse.json();
 }
 const age=Date.now()-Date.parse(cached.generatedAt||"");
 if(Array.isArray(cached.items)&&Number.isFinite(age)&&age>=0&&age<36*60*60*1000){
  cachedNews=cached.items.map(n=>({...n,score:n.signalEligible?n.score:0,source:"NEWS",sourceWeight:Number(n.sourceWeight||0)}));
 }
}catch{}
const news=[...new Map([...cachedNews,...liveNews].map(n=>[n.link||n.title,n])).values()];
let xSignals;
try{xSignals=await fetchFreeXSignals(news);}
catch(e){console.log("X signals unavailable:",String(e));xSignals={status:"unavailable",reason:String(e),attention:{posts:0,authors:0,engagement:0,crediblePosts:0},usage:null,posts:[]};}
if(!xSignals||typeof xSignals!=="object")xSignals={status:"unavailable",reason:"No X signal response",posts:[],attention:{posts:0,authors:0,engagement:0,crediblePosts:0},usage:null};
if(!Array.isArray(xSignals.posts))xSignals.posts=[];
if(!xSignals.attention)xSignals.attention={posts:0,authors:0,engagement:0,crediblePosts:0};
const trustedX=xSignals.posts.filter(p=>p.verifiedForSignal).map(p=>({title:p.title,category:p.category,score:p.impactScore,date:p.createdAt,link:p.url,source:"X",trustScore:p.trustScore,label:"X "+p.sourceClass,verifiedForSignal:true}));
signalNews=[...news,...trustedX];
const faaGroundStopNews={title:"【速報】米FAAが全国の航空機地上待機命令を解除。管制通信障害は復旧したが、遅延・欠航の影響は残る見通し",category:"aviation",score:0,date:"2026-11-14T01:55:00.000Z",link:"https://apnews.com/article/f81b0904331dafad6133f291e5f531a8",domain:"apnews.com"};
if(Date.now()-Date.parse(faaGroundStopNews.date)<72*60*60*1000)signalNews.push(faaGroundStopNews);
xAttention=xSignals.attention||xAttention;
await fs.writeFile("market-signals.json",JSON.stringify({date:jstDate,generatedAt:new Date().toISOString(),status:xSignals.status,reason:xSignals.reason,attention:xSignals.attention,usage:xSignals.usage,posts:xSignals.posts},null,2)+"\n");
function attachEarningsReactions(){
 earningsCalendar.events=earningsCalendar.events.map(e=>{
  const q=quotes[e.symbol],benchmark=quotes.nasdaq;
  if(!q?.series?.length)return e;
  const afterClose=/after/i.test(e.reportTime);
  const response=q.series.find(v=>afterClose?v.dateISO>e.date:v.dateISO>=e.date);
  if(!response)return e;
  const prior=q.series.filter(v=>v.dateISO<response.dateISO).at(-1);
  const marketResponse=benchmark?.series?.find(v=>v.dateISO===response.dateISO);
  const marketPrior=prior?benchmark?.series?.find(v=>v.dateISO===prior.dateISO):null;
  if(!prior)return e;
  const stockPct=(response.price/prior.price-1)*100;
  const marketPct=marketResponse&&marketPrior?(marketResponse.price/marketPrior.price-1)*100:null;
  const excessPct=marketPct===null?null:stockPct-marketPct;
  const surprisePct=e.actualEPS!==null&&e.epsForecast!==null&&e.epsForecast>0?(e.actualEPS/e.epsForecast-1)*100:null;
  let label="決算後の株価反応を確認";
  if(surprisePct!==null&&excessPct!==null){
   if(surprisePct>=1&&excessPct<-.5)label="EPS上振れでも指数比で売られた";
   else if(surprisePct>=1&&excessPct>.5)label="EPS上振れ・指数比で買われた";
   else if(surprisePct<=-1&&excessPct>.5)label="EPS下振れでも指数比で買われた";
   else if(surprisePct<=-1&&excessPct<-.5)label="EPS下振れ・指数比で売られた";
  }
  return {...e,reaction:{responseDate:response.dateISO,stockPct,marketPct,excessPct,surprisePct,label}};
 });
}
attachEarningsReactions();
await fs.writeFile("earnings-calendar.json",JSON.stringify(earningsCalendar,null,2)+"\n");
function factorValue(id){
 if(id==="oil"){
  const oilQuotes=[quotes.oil,quotes.brent].filter(Boolean);
  if(!oilQuotes.length)return null;
  const signals=oilQuotes.map(v=>{
   const momentum=clamp((v.day*.4+v.week*.6)/4,-1,1);
   const premium=v.avg60?clamp(((v.price/v.avg60)-1)/.15,-1,1):0;
   return momentum*.55+premium*.45;
  });
  return clamp(signals.reduce((s,v)=>s+v,0)/signals.length,-1,1);
 }
 const q=quotes[id];if(!q)return null;
 const trend=q.week*.65+q.day*.35;
 let raw=trend;if(id==="rates"||id==="risk")raw=-trend;
 const scale=id==="rates"?1.4:id==="fx"?1.2:id==="risk"?2.2:id==="nvda"?3:2.5;
 const fxRisk=fxInterventionRisk(quotes.fx).score;
 return id==="fx" ? clamp((raw/scale)*(1-.65*fxRisk)-.10*fxRisk,-1,1) : clamp(raw/scale,-1,1);
}
function relFor(asset,cat){
 if(cat==="ipo")return asset.id==="fang"?1.0:asset.id==="nikkei"?.42:.30;
 if(cat==="tech")return asset.id==="fang"?1.25:asset.id==="nikkei"?1:.55;
 if(cat==="nvda")return asset.id==="fang"?1.55:asset.id==="nikkei"?.8:.4;
 if(cat==="rates")return asset.id==="fang"?1:asset.id==="nikkei"?.75:.7;
 if(cat==="japan")return asset.id==="fang"?.15:asset.id==="nikkei"?.8:1;
 if(cat==="geo")return 1.0;if(cat==="oil")return asset.id==="fang"?.65:asset.id==="nikkei"?.75:.65;
 if(cat==="aviation")return .08;
 return .3;
}
function forecast(a){
 const own=quotes[a.id];if(!own)return null;
 const fxRisk=fxInterventionRisk(quotes.fx);
 const earningsRisk=earningsRiskForAsset(a.id);
 const macroWeights=a.id==="fang"
  ?{macro_cpi:-.25,macro_core_cpi:-.45,macro_unemployment:.25,macro_payrolls:.25,macro_claims:.20,macro_indpro:.18,macro_sentiment:.12,macro_curve:.18,macro_10y:-.25,macro_hy:.35,macro_nfci:.25,macro_cli_JPN:.06,macro_cli_CHN:.12,macro_cli_EA:.10,macro_cli_DEU:.06,macro_cli_GBR:.05}
  :a.id==="nikkei"
  ?{macro_cpi:-.12,macro_core_cpi:-.20,macro_unemployment:.15,macro_payrolls:.18,macro_claims:.12,macro_indpro:.20,macro_sentiment:.10,macro_curve:.12,macro_10y:-.12,macro_hy:.18,macro_nfci:.15,macro_cli_JPN:.25,macro_cli_CHN:.12,macro_cli_EA:.06,macro_cli_DEU:.04,macro_cli_GBR:.03}
  :{macro_cpi:-.12,macro_core_cpi:-.20,macro_unemployment:.15,macro_payrolls:.18,macro_claims:.12,macro_indpro:.20,macro_sentiment:.10,macro_curve:.12,macro_10y:-.12,macro_hy:.18,macro_nfci:.15,macro_cli_JPN:.28,macro_cli_CHN:.12,macro_cli_EA:.06,macro_cli_DEU:.04,macro_cli_GBR:.03};
 const macroById=Object.fromEntries((macroData.signals||[]).map(s=>[s.id,s.value]));
 const macroKeys=Object.keys(macroWeights).filter(k=>Number.isFinite(macroById[k]));
 const macroDen=macroKeys.reduce((sum,k)=>sum+Math.abs(macroWeights[k]),0);
 const macroScore=macroDen?macroKeys.reduce((sum,k)=>sum+macroById[k]*macroWeights[k],0)/macroDen:0;
 const macroContribution=macroScore*(a.id==="fang"?.14:.09);
 const eventFomc=eventSignals.fomc||{},eventNvda=eventSignals.nvidiaEarnings||{};
 const fomcWeight=a.id==="fang"?.11:a.id==="nikkei"?.07:.06;
 const nvdaEarningsWeight=a.id==="fang"?.08:a.id==="nikkei"?.045:.03;
 const fomcContribution=Number(eventFomc.effectiveScore||0)*fomcWeight;
 const nvdaEarningsContribution=Number(eventNvda.effectiveScore||0)*nvdaEarningsWeight;
 const parts=[
  macroContribution,
  fomcContribution,
  nvdaEarningsContribution,
  clamp(own.week/2.8,-1,1)*.24,
  clamp(own.month/7,-1,1)*.18,
  clamp((12-own.vol)/18,-.5,.5)*.05,
  (own.technical?.score||0)*.18,
  ...(a.id==="nikkei"?[-fxRisk.score*.12]:a.id==="topix"?[-fxRisk.score*.08]:[])
 ];
 for(const [id,exp] of Object.entries(a.exp)){const v=factorValue(id);if(v!==null&&Math.abs(exp)>.01)parts.push(v*exp*.42);}
 if(quotes.nvda&&a.exp.nvda)parts.push(clamp(quotes.nvda.day/4,-1,1)*a.exp.nvda*.7);
 if(a.id==="fang"){
  const semi=quotes.semi,nasdaq=quotes.nasdaq,vix=quotes.risk,nvda=quotes.nvda;
  const semiShock=semi?Math.max(0,-semi.day-1.5)*.025:0;
  const nasdaqShock=nasdaq?Math.max(0,-nasdaq.day-1.0)*.02:0;
  const nvdaShock=nvda?Math.max(0,-nvda.day-2.0)*.012:0;
  const volatilityShock=vix?Math.max(0,vix.day-8.0)*.004:0;
  const shockPenalty=clamp(semiShock+nasdaqShock+nvdaShock+volatilityShock,0,.25);
  if(shockPenalty>0)parts.push(-shockPenalty);
 }
 let total=0,weight=0;
 for(const n of signalNews){const rel=relFor(a,n.category),sourceWeight=n.source==="X"?(n.verifiedForSignal?Number(n.trustScore||0):0):n.source==="NEWS"?Number(n.sourceWeight||0):1;total+=n.score*rel*sourceWeight;weight+=rel*sourceWeight;}
 const ns=weight?clamp(total/Math.max(2,weight),-1,1):0;
 parts.push(ns*.28);
 const rawScore=clamp(parts.reduce((s,v)=>s+v,0),-.85,.85);
 const score=clamp(rawScore*(1-.65*earningsRisk.score)-.035*earningsRisk.pricedInScore*earningsRisk.score,-.85,.85);
 const coverage=Object.keys(a.exp).filter(id=>id==="oil"?(quotes.oil||quotes.brent):quotes[id]).length/Object.keys(a.exp).length;
 const coveredFeeds=new Set(signalNews.map(n=>n.category));
 const missingFeeds=["geo","oil","rates","tech","japan"].filter(id=>!coveredFeeds.has(id));
 const criticalCoverage=["geo","oil"].filter(id=>coveredFeeds.has(id)).length/2;
 const broadCoverage=["rates","tech","japan"].filter(id=>coveredFeeds.has(id)).length/3;
 const newsCoverage=.7*criticalCoverage+.3*broadCoverage;
 const macroCoverage=clamp(macroKeys.length/8,0,1);
 const baseQuality=clamp((.2+.4*coverage+.4*newsCoverage)*(.88+.12*macroCoverage),.2,1);
 const xPosts=Number(xAttention.posts||0),xAuthors=Number(xAttention.authors||0),xEngagement=Number(xAttention.engagement||0);
 const attentionHeat=0; // RSS検索ヒット数はX上の実際の注目度ではないため、予測レンジに使わない
 const authorConcentration=0; // RSS検索結果では投稿者集中度を測定できない
 const attentionRisk=attentionHeat*(.5+.5*authorConcentration);
 const eventCoverage=Number(eventSignals.coverage?.quality||0);
 const macroAgeHours=Number.isFinite(Date.parse(macroData.generatedAt||""))?Math.max(0,(Date.now()-Date.parse(macroData.generatedAt))/3600000):Infinity;
 const macroFresh=macroAgeHours<=6&&macroData.status==="ok";
 const macroFreshnessFactor=macroFresh?1:(macroAgeHours<=12&&macroData.status==="partial"?.9:.75);
 const eventCoverageFactor=.75+.25*eventCoverage;
 const quality=clamp(baseQuality*(1-attentionRisk*.12)*(a.id==="fang"?1:1-fxRisk.score*.08)*(1-earningsRisk.score*.18)*eventCoverageFactor*macroFreshnessFactor,.2,1);
 // Missing news feeds reduce quality and pull the forecast toward neutral; they do not silently erase a forecast.
 const probability=Math.round(clamp(50+score*.75*23*quality,28,72)*10)/10;
 const sigma=(own.vol/Math.sqrt(252))/100,rangePct=Math.max(.003,sigma*1.5*(1+attentionHeat*.2+earningsRisk.score*.8));
 const positives=parts.filter(p=>p>.035).map((v,i)=>({name:"上昇要因 "+(i+1),value:v}));
 const negatives=parts.filter(p=>p<-.035).map((v,i)=>({name:"下落要因 "+(i+1),value:v}));
 const relatedNews=signalNews.filter(n=>relFor(a,n.category)>0).slice(0,8).map(n=>({title:n.title,category:n.category,score:n.score,link:n.link}));
 const eventFactors=[{id:"fomc",label:"FOMC政策決定",contribution:fomcContribution,status:eventFomc.status,date:eventFomc.date,score:eventFomc.effectiveScore,sourceUrl:eventFomc.sourceUrl},{id:"nvidiaEarnings",label:"NVIDIA決算・会社見通し",contribution:nvdaEarningsContribution,status:eventNvda.status,date:eventNvda.date,score:eventNvda.effectiveScore,sourceUrl:eventNvda.sourceUrl}];
 return {id:a.id,name:a.name,macroScore:Number(macroScore.toFixed(3)),macroSignalsUsed:macroKeys.length,macroDataAgeHours:Number.isFinite(macroAgeHours)?Number(macroAgeHours.toFixed(1)):null,macroFresh,eventCoverage,eventSignalsUsed:eventFactors.filter(x=>x.status==="verified").length,eventFactors,basePrice:own.price,baseDate:own.dateISO,technical:own.technical,fxInterventionRisk:fxRisk,earningsRisk,probability,direction:probability>=50?"上昇":"下落",probs:[probability],rangeLow:own.price*(1-rangePct*(1+earningsRisk.pricedInScore*.2)),rangeHigh:own.price*(1+rangePct),actual:null,actualUp:null,actualDate:null,hit:null,quality,score,coverage,newsCoverage,missingFeeds,positives,negatives,news:relatedNews,modelVersion:"2.5.0",source:"GitHub Actions server-side model"};
}
function buildMacroOutlook(){
 const q=quotes, valid=id=>q[id]&&Number.isFinite(q[id].week)&&Number.isFinite(q[id].day);
 const components=[];
 const add=(id,label,value,weight,detail)=>{if(Number.isFinite(value))components.push({id,label,value:clamp(value,-1,1),weight,detail});};
 add("us","米国株トレンド",valid("us")?clamp((q.us.week*.65+q.us.month*.35)/5,-1,1):null,.18,valid("us")?"S&P 500 5日 "+q.us.week.toFixed(2)+"%":"未取得");
 add("nasdaq","成長株・NASDAQ",valid("nasdaq")?clamp((q.nasdaq.week*.65+q.nasdaq.month*.35)/6,-1,1):null,.16,valid("nasdaq")?"NASDAQ 5日 "+q.nasdaq.week.toFixed(2)+"%":"未取得");
 add("semi","半導体サイクル",valid("semi")?clamp((q.semi.week*.6+q.semi.month*.4)/8,-1,1):null,.18,valid("semi")?"SOXX 5日 "+q.semi.week.toFixed(2)+"%":"未取得");
 add("kospi","韓国 KOSPI",valid("kospi")?clamp((q.kospi.week*.65+q.kospi.month*.35)/7,-1,1):null,.09,valid("kospi")?"KOSPI 5日 "+q.kospi.week.toFixed(2)+"%":"未取得");
 add("shanghai","上海総合",valid("shanghai")?clamp((q.shanghai.week*.65+q.shanghai.month*.35)/7,-1,1):null,.06,valid("shanghai")?"上海総合 5日 "+q.shanghai.week.toFixed(2)+"%":"未取得");
 add("csi300","中国 CSI300",valid("csi300")?clamp((q.csi300.week*.65+q.csi300.month*.35)/7,-1,1):null,.09,valid("csi300")?"CSI300 5日 "+q.csi300.week.toFixed(2)+"%":"未取得");
 add("hangseng","香港ハンセン",valid("hangseng")?clamp((q.hangseng.week*.65+q.hangseng.month*.35)/7,-1,1):null,.07,valid("hangseng")?"ハンセン 5日 "+q.hangseng.week.toFixed(2)+"%":"未取得");
 add("volatility","市場ストレス",valid("risk")?clamp(-((q.risk.price-18)/18)*.65-(q.risk.week/20)*.35,-1,1):null,.16,valid("risk")?"VIX "+q.risk.price.toFixed(1)+"｜5日 "+q.risk.week.toFixed(2)+"%":"未取得");
 add("rates","金利圧力",valid("rates")?clamp(-((q.rates.price-3.5)/2)*.55-(q.rates.week/1.2)*.45,-1,1):null,.12,valid("rates")?"米10年金利 "+q.rates.price.toFixed(2)+"｜5日 "+q.rates.week.toFixed(2)+"%":"未取得");
 add("fx","ドル円圧力",valid("fx")?clamp(-((q.fx.week*.6+q.fx.month*.4)/4),-1,1):null,.05,valid("fx")?"ドル円 5日 "+q.fx.week.toFixed(2)+"%":"未取得");
 add("dxy","ドル指数",valid("dxy")?clamp(-((q.dxy.week*.6+q.dxy.month*.4)/4),-1,1):null,.06,valid("dxy")?"ドル指数 5日 "+q.dxy.week.toFixed(2)+"%":"未取得");
 add("copper","銅価格・製造業需要 proxy",valid("copper")?clamp((q.copper.week*.6+q.copper.month*.4)/8,-1,1):null,.08,valid("copper")?"銅 5日 "+q.copper.week.toFixed(2)+"%":"未取得");
 const credit=valid("hyg")&&valid("lqd")?q.hyg.week-q.lqd.week:null;
 add("credit","信用市場リスク選好",credit===null?null:clamp(credit/3,-1,1),.08,credit===null?"HY/IG債券ETF proxy 未取得":"HYG－LQD 5日相対 "+credit.toFixed(2)+"pt");
 add("gold","金価格・逃避需要 proxy",valid("gold")?clamp(-((q.gold.week*.6+q.gold.month*.4)/8),-1,1):null,.04,valid("gold")?"金 5日 "+q.gold.week.toFixed(2)+"%":"未取得");
 const oil=valid("oil")?q.oil:valid("brent")?q.brent:null;
 add("energy","エネルギー価格圧力",oil?clamp(-((oil.week*.6+oil.month*.4)/8),-1,1):null,.12,oil?"原油 5日 "+oil.week.toFixed(2)+"%":"未取得");
 for(const s of (macroData.signals||[]))add(s.id,s.label,s.value,.035,(s.detail||"")+"｜公式統計 "+(s.observationDate||"日付不明"));
 const used=components.reduce((s,x)=>s+x.weight,0),score=used?components.reduce((s,x)=>s+x.value*x.weight,0)/used:0;
 const breadth=components.filter(x=>["us","nasdaq","semi"].includes(x.id)),positive=breadth.filter(x=>x.value>.12).length,negative=breadth.filter(x=>x.value<-.12).length;
 const stress=components.find(x=>x.id==="volatility")?.value??0,rates=components.find(x=>x.id==="rates")?.value??0,energy=components.find(x=>x.id==="energy")?.value??0;
 let regime="方向感が定まらない局面",regimeKey="mixed";
 if(score>.28&&positive>=2&&stress>-.35){regime="景気・リスク選好が優位";regimeKey="risk-on";}
 else if(score<-.28&&(negative>=2||stress<-.45)){regime="景気減速・リスク回避が優位";regimeKey="risk-off";}
 else if(energy<-.45&&rates<-.2){regime="インフレ再燃・金利圧力に警戒";regimeKey="inflation";}
 const raw={soft:Math.max(.05,.42+score*.34+stress*.08),slow:Math.max(.05,.30-score*.28-stress*.10),stag:Math.max(.05,.18-energy*.22-rates*.10)},sum=raw.soft+raw.slow+raw.stag;
 const scenarios=[{id:"soft",name:"景気軟着陸・リスク選好",probability:Math.round(raw.soft/sum*100)},{id:"slow",name:"景気減速・リスク回避",probability:Math.round(raw.slow/sum*100)},{id:"stag",name:"インフレ再燃・金利上昇",probability:0}];
 scenarios[2].probability=100-scenarios[0].probability-scenarios[1].probability;
 const allocation=regimeKey==="risk-on"?[{asset:"成長株・半導体",bias:"相対的に追い風"},{asset:"日本株",bias:"米国株・為替を併せて確認"},{asset:"現金・短期債",bias:"急変への備えは維持"}]:regimeKey==="risk-off"?[{asset:"成長株・半導体",bias:"慎重・急落耐性を優先"},{asset:"日本株",bias:"外需・円相場の影響に注意"},{asset:"現金・短期債",bias:"待機資金の選択肢を重視"}]:regimeKey==="inflation"?[{asset:"成長株・半導体",bias:"金利上昇による評価圧縮に注意"},{asset:"日本株",bias:"円安メリットと輸入コストを比較"},{asset:"資源・エネルギー",bias:"価格上昇の持続性を確認"}]:[{asset:"成長株・半導体",bias:"方向確認まで追いかけ買いを抑制"},{asset:"日本株",bias:"米国株・円相場の確認を優先"},{asset:"現金・短期債",bias:"次の転換に備え選択肢を確保"}];
 const catalysts=signalNews.filter(n=>Math.abs(Number(n.score||0))>=.3).slice(0,5).map(n=>({title:n.title,category:n.category,score:n.score,link:n.link}));
 return {generatedAt:new Date().toISOString(),model:"Market Regime v1.0",regime,regimeKey,score:Number(score.toFixed(3)),quality:Number(Math.min(1,used/.92).toFixed(2)),coverage:components.length,components,scenarios,allocation,catalysts,limitations:["市場価格を使った先行シグナルであり、GDP・CPI・PMI・信用スプレッド等の確定マクロ統計を直接代替しません","シナリオ比率は暫定モデル値で、統計的に校正された発生確率ではありません","データ不足時は信頼度を下げ、売買指示ではなく判断材料として表示します"]};
}
const liveResults=assets.map(forecast).filter(f=>f&&typeof f==='object'&&typeof f.id==='string');
if(previousAsiaIntraday){
 const adjustments=previousAsiaIntraday.forecastAdjustments||{};
 for(const f of liveResults){const base=Number(f.probability),adj=Number(adjustments[f.id]||0);f.baseProbability=base;f.intradayAdjustmentPct=Number(adj.toFixed(2));f.probability=Number(clamp(base+adj,28,72).toFixed(1));f.direction=f.probability>=50?"上昇":"下落";f.intradaySignal=Number(previousAsiaIntraday.pulsePct.toFixed(3));}
}
const macroOutlook=buildMacroOutlook();
const marketSnapshot={
 schemaVersion:1,
 generatedAt:new Date().toISOString(),
 date:jstDate,
 status:(assets.every(a=>quotes[a.id])&&liveResults.every(f=>f.macroFresh&&f.eventCoverage>=1))?"ok":"partial",
 quotes,
 forecasts:liveResults,
 macroOutlook,
 macroData:{status:macroData.status,generatedAt:macroData.generatedAt,ageHours:Number.isFinite(Date.parse(macroData.generatedAt||""))?Number(Math.max(0,(Date.now()-Date.parse(macroData.generatedAt))/3600000).toFixed(1)):null,signalCount:(macroData.signals||[]).length,signals:macroData.signals||[],series:macroData.series||[],error:macroData.error||null},
 news:signalNews,
 eventSignals,
 xSignals:{status:xSignals.status,reason:xSignals.reason,attention:xSignals.attention,usage:xSignals.usage,posts:xSignals.posts},
 earningsCalendar,
 asiaIntraday:previousAsiaIntraday,
 source:"server-side GitHub Actions market collector"
};
await fs.writeFile("market-snapshot.json",JSON.stringify(marketSnapshot,null,2)+"\n");
const path="forecast-history.json";
let history=[];
try{history=JSON.parse(await fs.readFile(path,"utf8"));if(!Array.isArray(history))history=[];}catch{}
let changed=0;
for(const day of history){
 for(const x of day.results||[]){
  const q=quotes[x.id],firstNextClose=q?.series?.find(v=>v.dateISO>x.baseDate);
  if(firstNextClose&&(x.actual===null||x.actual===undefined)){
   x.actual=firstNextClose.price;x.actualDate=firstNextClose.dateISO;x.actualUp=x.actual>x.basePrice;
   x.hit=(x.actualUp&&x.probability>=50)||(!x.actualUp&&x.probability<50);changed++;
  }
 }
}
if(!["Sat","Sun"].includes(dayName)&&!history.some(x=>x.date===jstDate)){
 const results=assets.map(forecast);
 const age=date=>Math.round((Date.parse(jstDate+"T00:00:00Z")-Date.parse(date+"T00:00:00Z"))/86400000);
 const maxAge=dayName==="Mon"?3:1;
 const stale=assets.filter(a=>!quotes[a.id]||age(quotes[a.id].dateISO)>maxAge).map(a=>({id:a.id,date:quotes[a.id]?.dateISO||null}));
 const criticalOilAvailable=Boolean(quotes.oil||quotes.brent);
 if(results.every(Boolean)&&!stale.length&&criticalOilAvailable){
  const marketContext=Object.fromEntries(Object.entries(quotes).map(([id,q])=>[id,{price:q.price,day:q.day,week:q.week,avg60:q.avg60,dateISO:q.dateISO,technical:q.technical||null}]));
  const newsContext=signalNews.map(n=>({title:n.title,category:n.category,score:n.score,date:n.date,link:n.link,source:n.source||"RSS",trustScore:n.trustScore??1}));
  history.push({date:jstDate,savedAt:new Date().toISOString(),modelVersion:"2.5.0",fxInterventionRisk:fxInterventionRisk(quotes.fx),earningsCalendarStatus:earningsCalendar.status,earningsRisk:results.map(x=>({id:x.id,...x.earningsRisk})),eventSignals,results,newsCount:news.length,xCount:xSignals.posts.length,xAttention,marketContext,newsContext});
 }else{
  console.log("Forecast not saved: stale or missing critical data",JSON.stringify({stale,criticalOilAvailable}));
 }
}
history=history.slice(-365);
await fs.writeFile(path,JSON.stringify(history,null,2)+"\n");
console.log(JSON.stringify({date:jstDate,quotes:Object.keys(quotes),earningsCalendarStatus:earningsCalendar.status,earningsEvents:earningsCalendar.events.length,news:news.length,xStatus:xSignals.status,xSearchHits:xSignals.posts.length,xCredible:xSignals.attention.crediblePosts,xUsage:xSignals.usage,newsCoverage:[...new Set(signalNews.map(n=>n.category))],errors,validated:changed,days:history.length}));
if(!assets.every(a=>quotes[a.id]))console.log("Partial market snapshot only: one or more index prices are unavailable; daily forecast history remains unchanged.");
