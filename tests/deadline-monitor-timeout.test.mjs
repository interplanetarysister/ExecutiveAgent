import test from "node:test";
import assert from "node:assert/strict";
import worker from "../cloudflare/executive-deadline-monitor.mjs";

test("deadline monitor times out while consuming the RPC body", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let startBody;
  const bodyStarted = new Promise((resolve) => { startBody = resolve; });
  let signal;
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    signal = options.signal;
    return {
      ok: true,
      json() {
        startBody();
        return new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        });
      },
    };
  });
  t.mock.method(console, "error", () => {});
  let scheduled;
  await worker.scheduled({}, {
    SUPABASE_URL: "https://bimmfmydbmooarobilsq.supabase.co",
    SUPABASE_PUBLISHABLE_KEY: "synthetic-key",
    EXECUTIVE_SCHEDULER_TOKEN: "x".repeat(32),
  }, { waitUntil(work) { scheduled = work; } });
  await bodyStarted;
  t.mock.timers.tick(15_000);
  assert.equal(signal.aborted, true, "the request timer must cover the response body");
  await assert.rejects(scheduled, { name: "AbortError" });
});
