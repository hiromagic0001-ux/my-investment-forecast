#!/usr/bin/env python3
"""Fetch Yahoo Finance daily closes and run a leak-free monthly seasonality backtest."""
import csv
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

ASSETS = [
    {"id": "fang", "name": "FANG+", "ticker": "^NYFANG"},
    {"id": "nikkei", "name": "日経225", "ticker": "^N225"},
    {"id": "topix", "name": "TOPIX proxy (1306)", "ticker": "1306.T"},
]


def fetch_chart(ticker):
    encoded = urllib.parse.quote(ticker, safe="")
    errors = []
    for host in ("query1.finance.yahoo.com", "query2.finance.yahoo.com"):
        url = f"https://{host}/v8/finance/chart/{encoded}?range=10y&interval=1d&events=history"
        req = urllib.request.Request(
            url,
            headers={"User-Agent": "Mozilla/5.0 (compatible; SeasonalityBacktest/1.0)", "Accept": "application/json"},
        )
        try:
            with urllib.request.urlopen(req, timeout=30) as response:
                payload = json.loads(response.read().decode("utf-8"))
            chart = payload.get("chart") or {}
            if chart.get("error"):
                raise RuntimeError(str(chart["error"]))
            result = (chart.get("result") or [None])[0]
            if not result:
                raise RuntimeError("Yahoo Finance returned no chart result")
            quote = ((result.get("indicators") or {}).get("quote") or [{}])[0]
            timestamps = result.get("timestamp") or []
            closes = quote.get("close") or []
            adjusted = ((result.get("indicators") or {}).get("adjclose") or [{}])[0].get("adjclose") or []
            if not timestamps or not closes:
                raise RuntimeError("Yahoo Finance response lacks timestamps/close prices")
            tz_name = (result.get("meta") or {}).get("exchangeTimezoneName") or "UTC"
            tz = ZoneInfo(tz_name)
            daily = {}
            invalid = 0
            for index, stamp in enumerate(timestamps):
                value = adjusted[index] if index < len(adjusted) and adjusted[index] is not None else (closes[index] if index < len(closes) else None)
                try:
                    price = float(value)
                    if price <= 0:
                        raise ValueError("non-positive close")
                    date = datetime.fromtimestamp(int(stamp), tz=timezone.utc).astimezone(tz).date().isoformat()
                    daily[date] = price
                except (TypeError, ValueError, OverflowError):
                    invalid += 1
            if len(daily) < 500:
                raise RuntimeError(f"only {len(daily)} valid daily observations (minimum 500)")
            return daily, tz_name, invalid, bool(adjusted)
        except Exception as exc:
            errors.append(f"{host}: {exc}")
    raise RuntimeError(" | ".join(errors))


def analyze(asset):
    daily, tz_name, invalid, used_adjusted = fetch_chart(asset["ticker"])
    month_last = {}
    for date, close in sorted(daily.items()):
        month_last[date[:7]] = close
    current_month = datetime.now(ZoneInfo(tz_name)).strftime("%Y-%m")
    completed_months = sorted(key for key in month_last if key < current_month)
    returns = []
    skipped = 0
    for key in completed_months:
        year, month = map(int, key.split("-"))
        previous_month = month - 1
        previous_year = year
        if previous_month == 0:
            previous_month = 12
            previous_year -= 1
        previous_key = f"{previous_year:04d}-{previous_month:02d}"
        if previous_key not in month_last:
            skipped += 1
            continue
        ret = (month_last[key] / month_last[previous_key] - 1.0) * 100.0
        returns.append({"key": key, "month": month - 1, "ret": ret, "up": ret > 0})

    monthly_samples = defaultdict(list)
    for item in returns:
        monthly_samples[item["month"]].append(item)

    tests = []
    for target in returns:
        prior = [item for item in returns if item["key"] < target["key"]]
        same_month = [item for item in prior if item["month"] == target["month"]]
        if len(same_month) < 5 or len(prior) < 5:
            continue
        seasonal_p = (sum(item["up"] for item in same_month) + 1) / (len(same_month) + 2)
        baseline_p = (sum(item["up"] for item in prior) + 1) / (len(prior) + 2)
        tests.append({"actual": target["up"], "seasonal_p": seasonal_p, "baseline_p": baseline_p})

    def score(field):
        if not tests:
            return None
        accuracy = sum((test[field] >= 0.5) == test["actual"] for test in tests) / len(tests) * 100
        brier = sum((test[field] - (1.0 if test["actual"] else 0.0)) ** 2 for test in tests) / len(tests)
        return {"accuracy_pct": round(accuracy, 3), "brier": round(brier, 6)}

    stats = []
    for month in range(12):
        sample = monthly_samples[month]
        stats.append({
            "month": month + 1,
            "sample_count": len(sample),
            "average_return_pct": round(sum(x["ret"] for x in sample) / len(sample), 4) if sample else None,
            "up_rate_pct": round(sum(x["up"] for x in sample) / len(sample) * 100, 2) if sample else None,
        })

    return {
        "id": asset["id"], "name": asset["name"], "ticker": asset["ticker"],
        "status": "success", "exchange_timezone": tz_name,
        "first_date": min(daily), "last_date": max(daily),
        "daily_observations": len(daily), "completed_calendar_months": len(completed_months),
        "monthly_return_samples": len(returns), "skipped_missing_previous_month": skipped,
        "invalid_daily_rows": invalid, "adjusted_close_used": used_adjusted,
        "backtest": {"test_months": len(tests), "seasonality": score("seasonal_p"), "all_month_baseline": score("baseline_p")},
        "monthly_stats": stats,
    }


def main():
    os.makedirs("backtest-results", exist_ok=True)
    results = []
    for asset in ASSETS:
        print(f"Fetching {asset['name']} ({asset['ticker']})...", flush=True)
        try:
            result = analyze(asset)
        except Exception as exc:
            result = {"id": asset["id"], "name": asset["name"], "ticker": asset["ticker"], "status": "error", "error": str(exc)}
        results.append(result)
        print(json.dumps(result, ensure_ascii=False), flush=True)
        time.sleep(2)

    output = {
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "source": "Yahoo Finance chart API",
        "method": "Monthly last trading-day close versus prior calendar month's last trading-day close; current exchange-local month excluded; walk-forward uses only earlier observations.",
        "results": results,
    }
    with open("backtest-results/seasonality-backtest.json", "w", encoding="utf-8") as file:
        json.dump(output, file, ensure_ascii=False, indent=2)

    with open("backtest-results/monthly-seasonality.csv", "w", newline="", encoding="utf-8-sig") as file:
        writer = csv.writer(file)
        writer.writerow(["asset", "ticker", "month", "sample_count", "average_return_pct", "up_rate_pct"])
        for result in results:
            for row in result.get("monthly_stats", []):
                writer.writerow([result["name"], result["ticker"], row["month"], row["sample_count"], row["average_return_pct"], row["up_rate_pct"]])

    lines = ["## Yahoo Finance real-data seasonality backtest", "", f"Generated: {output['generated_at_utc']}", "", "| Asset | Data | Daily rows | Test months | Seasonal accuracy | Seasonal Brier | Baseline accuracy | Baseline Brier |", "|---|---:|---:|---:|---:|---:|---:|---:|"]
    failures = 0
    for result in results:
        if result["status"] != "success":
            failures += 1
            lines.append(f"| {result['name']} ({result['ticker']}) | ERROR | — | — | — | — | — | — |")
            lines.append(f"\nError: {result.get('error', 'unknown')}")
            continue
        bt = result["backtest"]
        seasonal = bt["seasonality"] or {}
        baseline = bt["all_month_baseline"] or {}
        lines.append(f"| {result['name']} ({result['ticker']}) | OK | {result['daily_observations']} | {bt['test_months']} | {seasonal.get('accuracy_pct', 'n/a')}% | {seasonal.get('brier', 'n/a')} | {baseline.get('accuracy_pct', 'n/a')}% | {baseline.get('brier', 'n/a')} |")
    lines += ["", "Brier score is better when lower. Small samples are descriptive only; this report does not alter live forecast probabilities.", "Missing prior calendar months are excluded; the current exchange-local month is excluded. See the JSON/CSV artifacts for full coverage and monthly statistics."]
    summary = "\n".join(lines)
    print("\n" + summary, flush=True)
    github_summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if github_summary:
        with open(github_summary, "a", encoding="utf-8") as file:
            file.write(summary + "\n")
    if failures == len(results):
        print("All data sources failed.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
