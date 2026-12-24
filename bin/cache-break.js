#!/usr/bin/env node
// Usage: node bin/cache-break.js calls.jsonl [--fail-under 60]
const fs = require('node:fs'), { parse, analyze, CAUSES } = require('../src/cache.js');
const [file, ...rest] = process.argv.slice(2), limit = rest[0] === '--fail-under' ? Number(rest[1]) : null;
if (!file || (rest.length && !(limit >= 0))) { console.error('Usage: cache-break calls.jsonl [--fail-under 60]'); process.exit(2); }
let bad = 0;
for (const a of analyze(parse(fs.readFileSync(file, 'utf8')))) {
  const fail = limit !== null && a.hit * 100 < limit; bad += fail;
  console.log(`${fail ? 'FAIL' : 'ok  '}  ${a.name}: ${Math.round(a.hit * 100)}% read from cache. ${a.main === 'ok' ? 'No breaks.' : `${CAUSES[a.main][0]} (${a.tally[a.main]} of ${a.calls.length} calls).`}`);
  if (a.steps.length) for (const s of a.steps) console.log(`        ${s.name}${a.known ? `: saves ${Math.round((100 * s.saves) / a.cost)}% of input cost` : ''}`);
}
process.exit(bad ? 1 : 0);
