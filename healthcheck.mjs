// Healthy only when the labeler answers AND the Jetstream cursor keeps moving.
// The HTTP server alone stayed green for four weeks with a dead event stream.
import fs from "node:fs";

const CURSOR_FILE = process.env.CURSOR_FILE ?? "/data/jetstream-cursor.txt";
const URL_TO_CHECK =
  process.env.HEALTH_URL ??
  "http://127.0.0.1:4001/xrpc/com.atproto.label.queryLabels?uriPatterns=*&limit=1";
// The cursor is saved every 30 s, also while catching up on old events.
const MAX_CURSOR_AGE_MS = 180_000;

const fail = (why) => {
  console.error(why);
  process.exit(1);
};

let ageMs;
try {
  ageMs = Date.now() - fs.statSync(CURSOR_FILE).mtimeMs;
} catch {
  fail("cursor file missing");
}
if (ageMs > MAX_CURSOR_AGE_MS) {
  fail(`event cursor has not moved for ${Math.round(ageMs / 1000)}s`);
}

try {
  const response = await fetch(URL_TO_CHECK, { signal: AbortSignal.timeout(5_000) });
  if (!response.ok) fail(`labeler answered ${response.status}`);
} catch (error) {
  fail(`labeler unreachable: ${error.message}`);
}
process.exit(0);
