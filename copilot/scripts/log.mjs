#!/usr/bin/env node
// Append a well-formed row to a show-me-your-work decision log (TSV).
// Usage: node log.mjs <logfile> <phase> <decision> <why> <evidence> <result>

import { appendFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import { dirname } from "node:path";

const args = process.argv.slice(2);
if (args.length !== 6) {
  console.error("usage: node log.mjs <logfile> <phase> <decision> <why> <evidence> <result>");
  process.exit(1);
}

const [logfile, ...cells] = args;
const logdir = dirname(logfile);
if (logdir && logdir !== "." && !existsSync(logdir)) {
  mkdirSync(logdir, { recursive: true });
}

// Append-only so a transient stat failure never truncates existing rows.
let empty = true;
try {
  empty = statSync(logfile).size === 0;
} catch {
  empty = true;
}
if (empty) {
  appendFileSync(logfile, "ts\tphase\tdecision\twhy\tevidence\tresult\n", "utf8");
}

const ts = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");

// Strip tabs/newlines and guard spreadsheet formula prefixes (=, +, -, @).
function clean(value) {
  const flat = value.replace(/[\t\n\r]/g, " ");
  return /^[=+\-@]/.test(flat) ? `'${flat}` : flat;
}

appendFileSync(logfile, `${ts}\t${cells.map(clean).join("\t")}\n`, "utf8");
