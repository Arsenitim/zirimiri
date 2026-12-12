import { test } from "node:test";
import assert from "node:assert/strict";
import { Store } from "../server/store";
import { Visits } from "../server/visits";
const UA = "Mozilla/5.0 (iPhone) Safari",
  noon = Date.UTC(2026, 11, 12, 11),
  DAY = 86400000;
test("visits count page loads and distinct visitors per day without keeping addresses", () => {
  const store = new Store(":memory:"),
    visits = new Visits(store);
  visits.record("203.0.113.5", UA, noon);
  visits.record("203.0.113.5", UA, noon + 60000);
  visits.record("203.0.113.9", UA, noon + 120000);
  assert.deepEqual(visits.summary(), [
    { day: "2026-12-12", visitors: 2, views: 3 },
  ]);
  const kept = JSON.stringify([
    store.db.prepare("SELECT * FROM visit_seen").all(),
    store.db.prepare("SELECT * FROM metadata").all(),
  ]);
  assert.ok(!kept.includes("203.0.113"));
  store.db.close();
});
test("a new day counts a returning visitor again and drops the previous day's hashes", () => {
  const store = new Store(":memory:"),
    visits = new Visits(store);
  visits.record("203.0.113.5", UA, noon);
  visits.record("203.0.113.5", UA, noon + DAY);
  assert.deepEqual(visits.summary(), [
    { day: "2026-12-13", visitors: 1, views: 1 },
    { day: "2026-12-12", visitors: 1, views: 1 },
  ]);
  const seen = store.db.prepare("SELECT day FROM visit_seen").all();
  assert.deepEqual(
    seen.map((r) => r.day),
    ["2026-12-13"],
  );
  store.db.close();
});
test("automated clients are not counted", () => {
  const store = new Store(":memory:"),
    visits = new Visits(store);
  assert.equal(
    visits.record("203.0.113.5", "WhatsApp/2 link preview", noon),
    false,
  );
  assert.equal(visits.record("203.0.113.5", "Googlebot/2.1", noon), false);
  assert.equal(visits.record("203.0.113.5", "", noon), false);
  assert.deepEqual(visits.summary(), []);
  store.db.close();
});
