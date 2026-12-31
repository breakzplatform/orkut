import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { LikeStream, parseLike, readTimeUs, type Like } from "../src/likes.js";

const DID = "did:plc:labeler";
const frame = ({ repo = "did:plc:fan", rkey = "like1", owner = DID, operation = "create", timeUs = 1_800_000_000_000_000, collection = "app.bsky.feed.post" } = {}) =>
  JSON.stringify({
    did: repo,
    time_us: timeUs,
    kind: "commit",
    commit: {
      operation, collection: "app.bsky.feed.like", rkey,
      ...(operation === "delete" ? {} : { record: { subject: { uri: `at://${owner}/${collection}/post1` } } }),
    },
  });

class FakeSocket extends EventTarget {
  closed = false;
  constructor(readonly url: string) { super(); }
  close() { this.closed = true; }
  send(data: string) { this.dispatchEvent(new MessageEvent("message", { data })); }
}

const setup = (cursor?: string) => {
  const cursorFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "likes-")), "cursor.txt");
  if (cursor) fs.writeFileSync(cursorFile, cursor);
  const sockets: FakeSocket[] = [];
  const likes: Like[] = [];
  const stream = new LikeStream({
    did: DID, cursorFile, hosts: ["wss://one.test", "wss://two.test"], log: () => {},
    onLike: (like) => likes.push(like),
    createSocket: (url) => { const socket = new FakeSocket(url); sockets.push(socket); return socket as never; },
  });
  return { stream, sockets, likes, cursorFile };
};

test("parses a like on one of the labeler's posts", () => {
  assert.deepEqual(parseLike(frame(), DID), { repo: "did:plc:fan", rkey: "like1", postRkey: "post1" });
  assert.equal(readTimeUs(frame()), 1_800_000_000_000_000);
});

test("ignores other likes, unlikes, other records and broken frames", () => {
  assert.equal(parseLike(frame({ owner: "did:plc:other" }), DID), undefined);
  assert.equal(parseLike(frame({ repo: DID, owner: "did:plc:other" }), DID), undefined);
  assert.equal(parseLike(frame({ repo: DID, operation: "delete" }), DID), undefined);
  assert.equal(parseLike(frame({ collection: "app.bsky.feed.generator" }), DID), undefined);
  assert.equal(parseLike(`{"did":"${DID}`, DID), undefined);
  assert.equal(parseLike(frame(), ""), undefined);
});

test("asks only for likes and resumes from the saved cursor", () => {
  const { stream, sockets, cursorFile } = setup("1700000000000000");
  stream.start();
  const url = new URL(sockets[0].url);
  assert.deepEqual(url.searchParams.getAll("wantedCollections"), ["app.bsky.feed.like"]);
  assert.equal(url.searchParams.get("cursor"), "1699999990000000");
  sockets[0].send(frame());
  stream.stop();
  assert.equal(fs.readFileSync(cursorFile, "utf8"), "1800000000000000");
  assert.equal(sockets[0].closed, true);
});

test("reconnects to the other host without handling a replayed like twice", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  const { stream, sockets, likes } = setup();
  stream.start();
  sockets[0].send(frame());
  sockets[0].dispatchEvent(new Event("close"));
  t.mock.timers.tick(1_000);
  assert.equal(sockets.length, 2);
  assert.match(sockets[1].url, /two\.test/);
  sockets[1].send(frame());
  sockets[1].send(frame({ rkey: "like2" }));
  assert.deepEqual(likes.map(({ rkey }) => rkey), ["like1", "like2"]);
  stream.stop();
});

test("reconnects when the stream goes quiet", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  const { stream, sockets } = setup();
  stream.start();
  t.mock.timers.tick(60_000);
  assert.equal(sockets[0].closed, true);
  t.mock.timers.tick(1_000);
  assert.equal(sockets.length, 2);
  stream.stop();
});
