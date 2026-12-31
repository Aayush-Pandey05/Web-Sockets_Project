import assert from "node:assert/strict";
import test from "node:test";
import { getMatchStatus, syncMatchStatus } from "../src/utils/match-status.js";
import { createMatchSchema, listMatchesQuerySchema, matchIdParamSchema } from "../src/validation/matches.js";
import { createCommentarySchema, listCommentaryQuerySchema } from "../src/validation/commentary.js";

const start = "2026-05-10T15:00:00Z";
const end = "2026-05-10T16:45:00Z";

test("kickoff is inclusive and the final whistle ends live status", () => {
  assert.equal(getMatchStatus(start, end, new Date(Date.parse(start) - 1)), "scheduled");
  assert.equal(getMatchStatus(start, end, new Date(start)), "live");
  assert.equal(getMatchStatus(start, end, new Date(end)), "finished");
  assert.equal(getMatchStatus("invalid", end), null);
});

test("status sync writes only when a transition is needed", async () => {
  const match = { status: "scheduled" };
  const writes = [];
  const update = (status) => writes.push(status);
  const now = Date.now();
  match.startTime = new Date(now - 120_000);
  match.endTime = new Date(now - 60_000);
  await syncMatchStatus(match, update);
  await syncMatchStatus(match, update);
  assert.deepEqual(writes, ["finished"]);
  assert.equal(match.status, "finished");
});

test("matches need an ordered time window and nonnegative scores", () => {
  const match = { sport: "football", homeTeam: "A", awayTeam: "B", startTime: start, endTime: end };
  assert.ok(createMatchSchema.safeParse(match).success);
  for (const change of [{ endTime: start }, { startTime: "invalid" }, { awayScore: -1 }]) {
    assert.equal(createMatchSchema.safeParse({ ...match, ...change }).success, false);
  }
});

test("IDs and list limits accept numeric query strings within bounds", () => {
  assert.equal(matchIdParamSchema.parse({ id: "8" }).id, 8);
  assert.equal(matchIdParamSchema.safeParse({ id: "0" }).success, false);
  for (const schema of [listMatchesQuerySchema, listCommentaryQuerySchema]) {
    assert.equal(schema.parse({ limit: "100" }).limit, 100);
    for (const limit of ["0", "101", "1.5", "abc"]) {
      assert.equal(schema.safeParse({ limit }).success, false);
    }
  }
});

test("commentary requires all non-null event fields before insertion", () => {
  const event = { minute: 0, sequence: 1, eventType: "kickoff", period: "1H", message: "Kickoff" };
  assert.ok(createCommentarySchema.safeParse(event).success);
  for (const key of Object.keys(event)) {
    assert.equal(createCommentarySchema.safeParse({ ...event, [key]: undefined }).success, false, key);
  }
  assert.equal(createCommentarySchema.safeParse({ ...event, minute: -1 }).success, false);
});
