import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(new URL("../src/app/page.tsx", import.meta.url), "utf8");

test("dashboard polling is visibility-aware, throttled and non-overlapping", () => {
  assert.match(page, /const refreshInFlightRef = useRef\(false\)/);
  assert.match(page, /if \(refreshInFlightRef\.current\) return;/);
  assert.match(page, /refreshInFlightRef\.current = true;/);
  assert.match(page, /refreshInFlightRef\.current = false;/);
  assert.match(page, /document\.visibilityState === "visible"/);
  assert.match(page, /\}, 60_000\)/);
  assert.doesNotMatch(page, /setInterval\(\(\) => void refresh\(\), 30000\)/);
});
