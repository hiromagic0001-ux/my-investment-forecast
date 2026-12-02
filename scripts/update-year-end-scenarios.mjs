import fs from "node:fs/promises";

const file="market-snapshot.json";
const snapshot=JSON.parse(await fs.readFile(file,"utf8"));
if(!snapshot.quotes||!snapshot.quotes.nikkei||!snapshot.quotes.fang)throw new Error("最新の市場スナップショットが不足しています。先に一括更新してください。");
if(!snapshot.generatedAt||Date.now()-Date.parse(snapshot.generatedAt)>36*60*60*1000)throw new Error("市場データが36時間以上古いため、年末シナリオを更新できません。");

async function fetchTopix(){
 const now=Math.floor(Date.now()/1000),url="https://query1.finance.yahoo.com/v8/finance/chart/%5ETOPX?period1="+(now-90*86400)+"&period2="+(now+86400)+"&interval=1d";
 const r=await fetch(url,{headers:{"User-Agent":"Mozilla/5.0","Cache-Control":"no-cache"},signal:AbortSignal.timeout(15000)});
 if(!r.ok)throw new Error("TOPIX価格取得失敗: HTTP "+r.status);
 const j=await r.json(),x=j.chart?.result?.[0],q=x?.indicators?.quote?.[0];
 const rows=(x?.timestamp||[]).map((t,i)=>({date:new Date(t*1000).toISOString().slice(0,10),price:q?.close?.[i]})).filter(v=>Number.isFinite(v.price)&&v.price>0);
 if(rows.length<22)throw new Error("TOPIXの価格履歴が不足しています。");
 return {price:rows.at(-1).price,date:rows.at(-1).date,closes:rows.map(v=>v.price)};
}
const topix=await fetchTopix();
const jstDate=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Tokyo",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
const horizon="2026-12-31";
const days=Math.max(1,Math.round((Date.parse(horizon+"T00:00:00Z")-Date.parse(jstDate+"T00:00:00Z"))/86400000));
const tradingDays=Math.max(1,Math.ceil(days*5/7));
const quote=(id)=>snapshot.quotes[id];
const items=[
 {id:"nikkei",name:"日経225",q:quote("nikkei")},
 {id:"topix",name:"TOPIX",q:{price:topix.price,dateISO:topix.date,series:topix.closes.map((price,i)=>({price}))}},
 {id:"fang",name:"NYSE FANG+",q:quote("fang")}
];
function annualVol(q){
 const closes=(q.series||[]).map(x=>Number(x.price)).filter(x=>Number.isFinite(x)&&x>0);
 if(closes.length<22)return 0.22;
 const returns=closes.slice(1).map((v,i)=>Math.log(v/closes[i])).slice(-60);
 const mean=returns.reduce((a,b)=>a+b,0)/returns.length;
 const variance=returns.reduce((a,b)=>a+(b-mean)**2,0)/returns.length;
 return Math.max(.12,Math.min(.75,Math.sqrt(variance)*Math.sqrt(252)));
}
const macro=snapshot.macroOutlook||{};
const macroScore=Number(macro.score||0);
const outlook=macro.scenarios||[];
const probability=(id,fallback)=>{const row=outlook.find(x=>x.id===id);return Number.isFinite(Number(row?.probability))?Number(row.probability):fallback;};
let probs=[probability("soft",50),probability("stag",25),probability("slow",25)];
const ptotal=probs.reduce((a,b)=>a+b,0)||100;
probs=probs.map(v=>Math.round(v/ptotal*100));
probs[0]+=100-probs.reduce((a,b)=>a+b,0);
const definitions=[
 {name:"基本シナリオ",probability:probs[0],path:"最新の市場トレンドとマクロ環境を踏まえ、年末まで方向感を探りながら推移する想定。",center:macroScore*.22,conditions:["主要市場のトレンドが急激に崩れない","米長期金利・原油が急騰しない","為替と企業業績の見通しが大きく変化しない"]},
 {name:"強気シナリオ",probability:probs[1],path:"景気・リスク選好が改善し、金利圧力が和らぐ場合の上振れ想定。",center:.95+Math.max(0,macroScore)*.25,conditions:["米国株・半導体株の上昇基調が続く","金利上昇が一服し、金融環境が安定する","主要企業の業績見通しが維持・改善する"]},
 {name:"弱気シナリオ",probability:probs[2],path:"金利・原油高や景気懸念が強まり、リスク回避が広がる場合の下振れ想定。",center:-1.0+Math.min(0,macroScore)*.25,conditions:["米長期金利または原油が一段高となる","半導体・大型グロース株の下落が広がる","景気指標や企業見通しが悪化する"]}
];
const marketBases=items.map(x=>({id:x.id,name:x.name,baseDate:x.q.dateISO||x.q.date||jstDate,base:Number(x.q.price),source:x.id==="nikkei"?"https://indexes.nikkei.co.jp/en/nkave/statistics":x.id==="topix"?"https://www.jpx.co.jp/markets/indices/topix/index.html":"https://www.nyse.com/"}));
if(marketBases.some(x=>!Number.isFinite(x.base)||x.base<=0))throw new Error("市場基準値が不正です。");
const scenarios=definitions.map(d=>({...d,indices:items.map(x=>{
 const vol=annualVol(x.q),sigma=vol*Math.sqrt(tradingDays/252);
 const width=Math.max(.012,sigma*.78),center=d.center*sigma;
 const low=x.q.price*(1+center-width),high=x.q.price*(1+center+width);
 return {id:x.id,low:Math.round(low*100)/100,high:Math.round(high*100)/100};
})}));
const result={
 asOf:new Intl.DateTimeFormat("ja-JP",{timeZone:"Asia/Tokyo",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hour12:false}).format(new Date()).replaceAll("/","-")+" JST",
 horizon,method:"最新の市場スナップショットと実現ボラティリティを使った条件付きシナリオ。確率・価格レンジは統計的に校正された予測や保証値ではありません。",
 marketBases,scenarios,
 monitoring:["米10年債利回りとFRBの金融政策見通し","半導体・大型AI企業の業績と設備投資","WTI・ブレント原油と地政学リスク","USD/JPYと日銀の政策姿勢","日経225・TOPIXの直近安値と移動平均線"],
 caveats:["シナリオ確率は最新のマクロ先行シグナルの比率を参考にした暫定値で、統計的に校正された発生確率ではありません。","価格レンジは最新取得価格を基準に残存期間の実現ボラティリティから算出した参考レンジで、価格目標・保証値ではありません。","TOPIXは指数現物、NYSE FANG+は指数ポイントです。投資信託の基準価額とは異なります。","市場データが古い場合や必要な指数価格を取得できない場合は更新を中止し、既存データを保持します。"],
 dataGeneratedAt:snapshot.generatedAt,macroRegime:macro.regime||"未取得"
};
await fs.writeFile("year-end-scenarios-2026.json",JSON.stringify(result,null,2)+"\n");
console.log(JSON.stringify({asOf:result.asOf,baseDates:marketBases.map(x=>x.baseDate),probabilities:scenarios.map(x=>x.probability),tradingDays}));
