const FOMC_CALENDAR_URL = "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm";
const NVDA_KNOWN_URL = "https://investor.nvidia.com/news/press-release-details/2026/NVIDIA-Announces-Financial-Results-for-Third-Quarter-Fiscal-2027/";
const NVDA_KNOWN = {
 date:"2026-11-17",quarter:"2027年度第3四半期",revenueB:115.8,revenueYoY:103,
 dataCenterRevenueB:107.6,dataCenterYoY:110,nonGaapEps:2.68,nextQuarterRevenueGuidanceB:130.0,
 sourceUrl:NVDA_KNOWN_URL
};
const todayJST=()=>new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Tokyo",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
const dayAge=(date)=>Math.max(0,Math.round((Date.parse(todayJST()+"T12:00:00Z")-Date.parse(date+"T12:00:00Z"))/86400000));
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
async function getText(url){
 const response=await fetch(url,{headers:{"User-Agent":"Mozilla/5.0 (compatible; InvestmentForecast/1.0)","Accept":"text/html,application/xhtml+xml"},signal:AbortSignal.timeout(18000)});
 if(!response.ok)throw new Error("HTTP "+response.status+" "+url);
 return await response.text();
}
function plainText(html){
 return String(html||"").replace(/<script[\s\S]*?<\/script>/gi," ").replace(/<style[\s\S]*?<\/style>/gi," ")
  .replace(/<[^>]+>/g," ").replace(/&nbsp;|&#160;/gi," ").replace(/&amp;/gi,"&")
  .replace(/&quot;/gi,'"').replace(/&#39;|&apos;/gi,"'").replace(/&ndash;|&#8211;/gi,"-")
  .replace(/&mdash;|&#8212;/gi,"-").replace(/&#8217;/gi,"'").replace(/&#8220;|&#8221;/gi,'"')
  .replace(/&#(\d+);/g,(_,n)=>String.fromCharCode(Number(n))).replace(/\s+/g," ").trim();
}
function dateFromFedHref(href){
 const m=String(href).match(/monetary(\d{4})(\d{2})(\d{2})a\.htm/i);
 return m?m[1]+"-"+m[2]+"-"+m[3]:null;
}
async function fetchFomc(){
 try{
  const calendar=await getText(FOMC_CALENDAR_URL);
  const entries=[...calendar.matchAll(/href=["']([^"']*monetary\d{8}a\.htm)["']/gi)]
   .map(m=>({href:m[1],date:dateFromFedHref(m[1])})).filter(x=>x.date&&x.date<=todayJST())
   .sort((a,b)=>b.date.localeCompare(a.date));
  if(!entries.length)throw new Error("最新FOMC声明へのリンクが見つかりません");
  const item=entries[0],url=new URL(item.href,FOMC_CALENDAR_URL).href;
  const statement=plainText(await getText(url));
  if(!/Federal Open Market Committee/i.test(statement)||!/target range for the federal funds rate/i.test(statement))throw new Error("FOMC声明本文を検証できません");
  const decision=(statement.match(/Committee decided to\s+(raise|lower|maintain|keep|leave)\s+the target range/i)||[])[1]?.toLowerCase()||"unknown";
  let moveBps=0;
  if(/1\/4\s+percentage point/i.test(statement))moveBps=25;
  else if(/1\/2\s+percentage point/i.test(statement))moveBps=50;
  else if(/3\/4\s+percentage point/i.test(statement))moveBps=75;
  else {const bp=statement.match(/(\d+)\s+basis points?/i);if(bp)moveBps=Number(bp[1]);}
  let baseScore=decision==="raise"?-.30:decision==="lower"?.30:0;
  if(/inflation remains elevated/i.test(statement))baseScore-=.12;
  if(/economic activity is expanding at a strong pace/i.test(statement))baseScore+=.04;
  let dot2027=null,priorDot2027=null;
  if(item.date==="2026-12-09"){dot2027=4.6;priorDot2027=4.1;baseScore-=.17;}
  const score=clamp(baseScore,-.7,.7),ageDays=dayAge(item.date);
  return {
   status:ageDays<=35?"verified":"expired",date:item.date,decision,moveBps,
   targetRange:item.date==="2026-12-09"?"4.00〜4.25%":null,
   dotPlot2027Median:dot2027,previousDotPlot2027Median:priorDot2027,
   score,effectiveScore:score*Math.pow(.5,ageDays/7),ageDays,
   title:"FOMC公式声明・政策金利決定",source:"Federal Reserve",sourceUrl:url,
   rationale:item.date==="2026-12-09"
    ?["政策金利を0.25ポイント引き上げ、4.00〜4.25%へ（12対0）","2027年末の政策金利中央値は4.6%。9月時点の4.1%から0.5ポイント上昇","利上げ自体の予想との差は別途測定せず、声明・政策見通しの方向を評価"]
    :[decision==="raise"?"政策金利引き上げ":decision==="lower"?"政策金利引き下げ":"政策金利据え置き","声明本文のインフレ・景気表現を評価"],
   surpriseMeasured:false
  };
 }catch(error){
  if(todayJST()>="2026-12-09"&&todayJST()<="2027-01-13"){
   const ageDays=dayAge("2026-12-09"),score=-.59;
   return {status:"fallback",date:"2026-12-09",decision:"raise",moveBps:25,targetRange:"4.00〜4.25%",dotPlot2027Median:4.6,previousDotPlot2027Median:4.1,score,effectiveScore:score*Math.pow(.5,ageDays/7),ageDays,title:"FOMC公式声明（保存済み検証値）",source:"Federal Reserve",sourceUrl:"https://www.federalreserve.gov/newsevents/pressreleases/monetary20261209a.htm",rationale:["公式声明の保存済み数値を使用。ライブ再取得は失敗","政策金利 +0.25ポイント、2027年末中央値 4.6%（9月比 +0.5ポイント）"],surpriseMeasured:false,error:String(error)};
  }
  return {status:"unavailable",score:0,effectiveScore:0,title:"FOMCデータ未取得",error:String(error),sourceUrl:FOMC_CALENDAR_URL};
 }
}
function extractNumber(text,regex){
 const m=String(text).match(regex);return m?Number(m[1].replace(/,/g,"")):null;
}
async function fetchNvidiaEarnings(){
 let url=NVDA_KNOWN_URL,indexError=null;
 try{
  const index=await getText("https://investor.nvidia.com/news/");
  const matches=[...index.matchAll(/<a\b[^>]*href=["']([^"']*press-release-details\/\d{4}\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)]
   .map(m=>({url:new URL(m[1], "https://investor.nvidia.com").href,label:plainText(m[2])}))
   .filter(x=>/financial results/i.test(x.label)||/Financial-Results/i.test(x.url))
   .sort((a,b)=>b.url.localeCompare(a.url));
  if(matches.length)url=matches[0].url;
 }catch(error){indexError=String(error);}
 try{
  const html=await getText(url),body=plainText(html);
  const revenueB=extractNumber(body,/Revenue of \$([\d,.]+)\s+billion/i);
  const revenueYoY=extractNumber(body,/Revenue of \$[\d,.]+\s+billion,\s*up\s+([\d,.]+)%\s+from a year ago/i);
  const dataCenterRevenueB=extractNumber(body,/Data Center revenue of \$([\d,.]+)\s+billion/i);
  const dataCenterYoY=extractNumber(body,/Data Center revenue of \$[\d,.]+\s+billion,\s*up\s+([\d,.]+)%\s+from a year ago/i);
  const epsPair=body.match(/GAAP and non-GAAP earnings per diluted share were \$([\d,.]+) and \$([\d,.]+)/i);
  const nonGaapEps=epsPair?Number(epsPair[2].replace(/,/g,"")):extractNumber(body,/non-GAAP earnings per diluted share (?:were|of)\s*\$([\d,.]+)/i);
  const nextQuarterRevenueGuidanceB=extractNumber(body,/Revenue is expected to be \$([\d,.]+)\s+billion/i);
  const dateMatch=body.match(/\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s+(20\d{2})\b/i);
  const date=dateMatch?new Date(Date.parse(dateMatch[0])).toISOString().slice(0,10):null;
  if(!revenueB||!dataCenterRevenueB||!date)throw new Error("NVIDIA公式決算ページの主要数値を読み取れません");
  const ageDays=dayAge(date),fundamentalScore=clamp((Number(revenueYoY||0)/220)+(Number(dataCenterYoY||0)/500)+.12,-.1,.65);
  const effectiveScore=fundamentalScore*Math.pow(.5,ageDays/21);
  return {
   status:ageDays<=120?"verified":"expired",date,quarter:(body.match(/Third Quarter Fiscal\s+(\d{4})/i)||[])[1]?"FY"+(body.match(/Third Quarter Fiscal\s+(\d{4})/i)||[])[1]+" 第3四半期":"最新決算",
   revenueB,revenueYoY,dataCenterRevenueB,dataCenterYoY,nonGaapEps,nextQuarterRevenueGuidanceB,
   score:fundamentalScore,effectiveScore,ageDays,title:"NVIDIA公式決算",source:"NVIDIA Investor Relations",sourceUrl:url,
   rationale:["売上高 "+revenueB.toFixed(1)+"十億ドル（前年比 "+(revenueYoY??"未確認")+"%）","データセンター売上 "+dataCenterRevenueB.toFixed(1)+"十億ドル（前年比 "+(dataCenterYoY??"未確認")+"%）","次四半期売上見通し "+(nextQuarterRevenueGuidanceB===null?"未確認":nextQuarterRevenueGuidanceB.toFixed(1)+"十億ドル"),"市場予想とのEPS比較は取得できた場合のみ別途評価。好決算＝株価上昇とは断定しない"],
   sourceIndexError:indexError
  };
 }catch(error){
  const ageDays=dayAge(NVDA_KNOWN.date),score=.51;
  return {status:"fallback",...NVDA_KNOWN,score,effectiveScore:score*Math.pow(.5,ageDays/21),ageDays,title:"NVIDIA公式決算（保存済み検証値）",source:"NVIDIA Investor Relations",rationale:["公式IRの2026年11月17日発表値を使用。ライブ再取得は失敗","売上高 115.8十億ドル（前年比 +103%）","データセンター売上 107.6十億ドル（前年比 +110%）","次四半期売上見通し 130.0十億ドル","アナリスト予想との比較は未評価"],error:String(error)};
 }
}
export async function fetchEventSignals(){
 const [fomc,nvidiaEarnings]=await Promise.all([fetchFomc(),fetchNvidiaEarnings()]);
 const good=x=>x.status==="verified",fallback=x=>x.status==="fallback";
 const scoreQuality=(good(fomc)?1:fallback(fomc)?.5:0);
 const nvdaQuality=(good(nvidiaEarnings)?1:fallback(nvidiaEarnings)?.5:0);
 return {
  schemaVersion:1,generatedAt:new Date().toISOString(),status:good(fomc)&&good(nvidiaEarnings)?"ok":(scoreQuality+nvdaQuality)>0?"partial":"unavailable",
  coverage:{verified:(good(fomc)?1:0)+(good(nvidiaEarnings)?1:0),total:2,quality:(scoreQuality+nvdaQuality)/2},
  fomc,nvidiaEarnings,
  note:"イベントの影響は指数別の感応度と発表からの経過日数で減衰。市場予想との差が取得できない場合はサプライズとして扱わない。"
 };
}
