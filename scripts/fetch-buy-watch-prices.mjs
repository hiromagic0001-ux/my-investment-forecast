// Refresh buy-watch daily prices (69 tickers) from Yahoo Finance chart API.
// Writes stock-prices.json in the current directory. No API key required.
import fs from "node:fs";
const codes = ["1343","1414","1514","1605","1928","2003","2124","2169","2659","2914","3003","3076","3231","3333","3371","3817","3844","3901","3923","4008","4041","4042","4097","4206","4248","4290","4502","4540","4641","4674","4746","4755","4958","5108","5334","5982","6345","6501","6785","6976","6981","7011","7272","7723","7974","7989","7994","8001","8002","8053","8058","8130","8267","8306","8309","8424","8584","8593","8725","8766","9364","9381","9432","9434","9757","9769","9984","9986","9989"];
const out = { generatedAt: new Date().toISOString(), source: "Yahoo Finance chart API", stocks: {} };
let failures = 0;
for (const code of codes) {
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${code}.T?range=1y&interval=1d`, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(20000) });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const j = await r.json();
      const res = j.chart?.result?.[0];
      const q = res?.indicators?.quote?.[0];
      if (!res?.timestamp || !q) throw new Error("no price data");
      const rows = res.timestamp.map((t, i) => ({ t, o: q.open[i], h: q.high[i], l: q.low[i], c: q.close[i] }))
        .filter(x => [x.o, x.h, x.l, x.c].every(Number.isFinite));
      if (rows.length < 200) throw new Error("insufficient rows " + rows.length);
      out.stocks[code] = { rows, status: "ok" };
      lastErr = null; break;
    } catch (e) { lastErr = e; await new Promise(s => setTimeout(s, 1000 * (attempt + 1))); }
  }
  if (lastErr) { failures++; out.stocks[code] = { rows: [], status: "error", error: String(lastErr.message || lastErr) }; console.error("FAILED", code, lastErr.message); }
  else console.log("OK", code, out.stocks[code].rows.length);
}
fs.writeFileSync("stock-prices.json", JSON.stringify(out) + "\n");
console.log(`saved failures=${failures}/${codes.length}`);
if (failures === codes.length) process.exitCode = 1;
