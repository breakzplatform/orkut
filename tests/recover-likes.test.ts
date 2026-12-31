import assert from "node:assert/strict";
import { test } from "node:test";
import { planRecovery } from "../scripts/recover-likes.js";

const since = "2026-11-28T18:00:00Z";
const like = (did: string, day: string) => ({ did, at: `2026-${day}T00:00:00Z` });

test("keeps only each person's last request inside the window, oldest first", () => {
  const plan = planRecovery(
    [like("a", "12-01"), like("b", "12-05"), like("c", "12-02"), like("old", "11-01"), like("tie", "12-09")],
    [like("a", "12-03"), like("b", "12-04"), like("tie", "12-09")],
    since,
  );
  assert.deepEqual(plan.map(({ did, action }) => `${did}:${action}`), ["c:run", "a:remove", "b:run", "tie:remove"]);
});
