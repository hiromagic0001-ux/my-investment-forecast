import fs from "node:fs/promises";
import { fetchFreeXSignals } from "./free-x-signals.mjs";

// Hourly standalone refresh; preserve all other market snapshot fields.\nconst path = "market-snapshot.json";
const snapshot = JSON.parse(await fs.readFile(path, "utf8"));
if (!snapshot || typeof snapshot !== "object") throw new Error("Invalid market snapshot");

const attemptedAt = new Date().toISOString();
try {
  const fresh = await fetchFreeXSignals(Array.isArray(snapshot.news) ? snapshot.news : []);
  if (!fresh.generatedAt || !Number.isFinite(Date.parse(fresh.generatedAt))) {
    throw new Error("X search returned no valid generatedAt timestamp");
  }
  if (!Array.isArray(fresh.posts) || fresh.posts.length === 0) {
    throw new Error("X search returned zero posts; keeping previous valid data");
  }
  snapshot.xSignals = fresh;
  snapshot.xSignalsLastSuccessAt = fresh.generatedAt;
  snapshot.xSignalsRefreshError = null;
  snapshot.xSignalsRefreshAttemptAt = attemptedAt;
  await fs.writeFile(path, JSON.stringify(snapshot, null, 2) + "\n");
  console.log(JSON.stringify({
    status: fresh.status,
    generatedAt: fresh.generatedAt,
    posts: fresh.attention?.posts ?? fresh.posts.length,
    authors: fresh.attention?.authors ?? 0,
    crediblePosts: fresh.attention?.crediblePosts ?? 0
  }));
} catch (error) {
  snapshot.xSignalsRefreshAttemptAt = attemptedAt;
  snapshot.xSignalsRefreshError = String(error?.message || error).slice(0, 300);
  await fs.writeFile(path, JSON.stringify(snapshot, null, 2) + "\n");
  console.error("X refresh failed; previous valid xSignals preserved:", snapshot.xSignalsRefreshError);
  process.exitCode = 1;
}
