// Runs the daily job once (what the GitHub workflow does every hour).
//
//   npm run job -- [--data data] [--site-data _site/data] [--now 2026-12-07T15:05:00Z]
//
// Needs two environment variables: GOOGLE_SERVICE_ACCOUNT_JSON (the service account's JSON key) and COMMAND_CENTER_SHEET_ID.
// Exit code 1 means the commissioner has something to fix (the warnings say what). When run by GitHub, it also writes
// "changed=true|false" to the step's outputs so the workflow knows whether there is anything to commit and deploy.

import { appendFileSync } from "node:fs";
import { runJob } from "./job.js";
import { GoogleSheetsApi, sheetIdFrom, parseServiceAccountKey } from "./sheet/api.js";

const args = process.argv.slice(2);
const arg = (name: string, fallback?: string): string | undefined => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1]! : fallback;
};

const need = (name: string): string => {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set (see the README, "Secrets")`);
  return v;
};

try {
  const sheets = new GoogleSheetsApi(sheetIdFrom(need("COMMAND_CENTER_SHEET_ID")), parseServiceAccountKey(need("GOOGLE_SERVICE_ACCOUNT_JSON")));
  const now = arg("now") ? new Date(arg("now")!) : new Date();
  if (Number.isNaN(now.getTime())) throw new Error(`--now "${arg("now")}" is not a date and time`);
  const report = await runJob({ sheets, dataDir: arg("data", "data")!, siteDataDir: arg("site-data", "_site/data")!, now, log: (m) => console.log(m) });
  for (const w of report.warnings) console.log(`${report.ok ? "::warning::" : "::error::"}${w}`);
  console.log(JSON.stringify({ ok: report.ok, changed: report.changed, revealed: report.revealed, simulated: report.simulated }));
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `changed=${report.changed}\nlive=${report.live}\nok=${report.ok}\n`);
  if (!report.ok) process.exitCode = 1;
} catch (e) {
  console.log(`::error::${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
}
