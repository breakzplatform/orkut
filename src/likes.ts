import fs from "node:fs";

// Consumes only the network's likes, from Jetstream (JSON over WebSocket, no
// auth), instead of decoding every commit of the full firehose.

export const JETSTREAM_HOSTS = [
  "wss://jetstream2.us-east.bsky.network",
  "wss://jetstream1.us-east.bsky.network",
];

const LIKE_COLLECTION = "app.bsky.feed.like";
const PERSIST_MS = 30_000;
const STALL_MS = 45_000;
const STALL_CHECK_MS = 15_000;
const BACKOFF_BASE_MS = 1_000;
const BACKOFF_MAX_MS = 30_000;
// Each Jetstream host stamps its own time_us, so a reconnect (maybe to another
// host) goes back a little. `handled` keeps the replay from labeling twice.
const REWIND_US = 10_000_000;
const HANDLED_LIMIT = 1_000;

export type Like = { repo: string; rkey: string; postRkey: string };

type Socket = Pick<WebSocket, "addEventListener" | "close">;

export type LikeStreamOptions = {
  did: string;
  onLike: (like: Like) => void;
  cursorFile: string;
  hosts?: string[];
  createSocket?: (url: string) => Socket;
  log?: (message: string) => void;
};

/** time_us sits at the head of the frame, so the rest needs no parsing. */
export const readTimeUs = (frame: string): number | undefined => {
  const match = /"time_us":(\d+)/.exec(frame.slice(0, 200));
  return match ? Number(match[1]) : undefined;
};

/** The like in a frame when it targets a post by `did`, or undefined. */
export const parseLike = (frame: string, did: string): Like | undefined => {
  // Hundreds of likes per second and almost none are ours: skip JSON.parse.
  if (!did || !frame.includes(did)) return;
  try {
    const { did: repo, commit } = JSON.parse(frame);
    if (commit?.collection !== LIKE_COLLECTION) return;
    if (commit.operation === "delete") return;
    const uri = commit.record?.subject?.uri;
    if (typeof repo !== "string" || typeof uri !== "string") return;
    if (!uri.startsWith(`at://${did}/app.bsky.feed.post/`)) return;
    return { repo, rkey: commit.rkey, postRkey: uri.split("/").pop()! };
  } catch {
    return;
  }
};

export class LikeStream {
  cursor: number | undefined;
  #options: LikeStreamOptions;
  #hosts: string[];
  #handled = new Set<string>();
  #saved: number | undefined;
  #attempts = 0;
  #connections = 0;
  #stopped = false;
  #disconnect = () => {};
  #retry: NodeJS.Timeout | undefined;
  #persist: NodeJS.Timeout | undefined;

  constructor(options: LikeStreamOptions) {
    this.#options = options;
    this.#hosts = options.hosts ?? JETSTREAM_HOSTS;
    try {
      const saved = Number(fs.readFileSync(options.cursorFile, "utf8").trim());
      if (Number.isSafeInteger(saved) && saved > 0) this.cursor = saved;
    } catch {
      /* no cursor yet: start live */
    }
  }

  start() {
    this.#persist = setInterval(() => this.saveCursor(), PERSIST_MS);
    this.#connect();
  }

  stop() {
    this.#stopped = true;
    clearInterval(this.#persist);
    clearTimeout(this.#retry);
    this.#disconnect();
    this.saveCursor();
  }

  // Written only when it moves: healthcheck.mjs reads the file's mtime as the
  // stream's sign of life. Renamed into place so a crash can't leave it empty.
  saveCursor() {
    if (!this.cursor || this.cursor === this.#saved) return;
    const { cursorFile } = this.#options;
    try {
      fs.writeFileSync(`${cursorFile}.tmp`, String(this.cursor));
      fs.renameSync(`${cursorFile}.tmp`, cursorFile);
      this.#saved = this.cursor;
    } catch (error) {
      console.error(error);
    }
  }

  #connect() {
    const host = this.#hosts[this.#connections++ % this.#hosts.length];
    const url = new URL("/subscribe", host);
    url.searchParams.set("wantedCollections", LIKE_COLLECTION);
    if (this.cursor) url.searchParams.set("cursor", String(this.cursor - REWIND_US));

    const log = this.#options.log ?? console.log;
    const socket = (this.#options.createSocket ?? ((href) => new WebSocket(href)))(url.href);
    let lastFrameAt = Date.now();
    let live = true;

    const disconnect = () => {
      live = false;
      clearInterval(stallCheck);
      socket.close();
    };
    this.#disconnect = disconnect;

    const reconnect = (why: string) => {
      if (!live || this.#stopped) return;
      disconnect();
      this.saveCursor();
      const delay = Math.min(BACKOFF_BASE_MS * 2 ** this.#attempts++, BACKOFF_MAX_MS);
      log(`Jetstream ${why}; reconnecting in ${delay}ms`);
      this.#retry = setTimeout(() => this.#connect(), delay);
    };

    const stallCheck = setInterval(() => {
      if (Date.now() - lastFrameAt > STALL_MS) reconnect("stalled (no events)");
    }, STALL_CHECK_MS);

    socket.addEventListener("open", () => log(`Jetstream connected to ${host}`));
    socket.addEventListener("close", () => reconnect("closed"));
    socket.addEventListener("error", () => reconnect("websocket error"));
    socket.addEventListener("message", ({ data }) => {
      if (!live || typeof data !== "string") return;
      lastFrameAt = Date.now();
      this.#attempts = 0;
      this.#handle(data);
    });
  }

  #handle(frame: string) {
    const timeUs = readTimeUs(frame);
    if (timeUs) this.cursor = Math.max(timeUs, this.cursor ?? 0);

    const like = parseLike(frame, this.#options.did);
    if (!like) return;
    const key = `${like.repo}/${like.rkey}`;
    if (this.#handled.has(key)) return;
    this.#handled.add(key);
    if (this.#handled.size > HANDLED_LIMIT)
      this.#handled.delete(this.#handled.values().next().value!);
    this.#options.onLike(like);
  }
}
