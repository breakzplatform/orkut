// Applies likes the firehose missed, read from the public AppView. Dry run
// unless --apply. Run with the service stopped, in the data directory:
//   tsx scripts/recover-likes.ts --since 2026-11-28T18:00:00Z [--apply]
// getLikes only lists likes that still exist, so an undone like is never applied.
import { pathToFileURL } from "node:url";

export interface Like {
  did: string;
  at: string;
}

/** The last request of each person in the window; removal wins a tie. */
export const planRecovery = (run: Like[], remove: Like[], since: string) => {
  const last = new Map<string, { did: string; at: string; action: "run" | "remove" }>();
  for (const [likes, action] of [[remove, "remove"], [run, "run"]] as const) {
    for (const { did, at } of likes) {
      if (Date.parse(at) < Date.parse(since)) continue;
      const known = last.get(did);
      if (!known || Date.parse(at) > Date.parse(known.at)) last.set(did, { did, at, action });
    }
  }
  return [...last.values()].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
};

const fetchLikes = async (uri: string, since: string): Promise<Like[]> => {
  const likes: Like[] = [];
  let cursor = "";
  do {
    const query = new URLSearchParams({ uri, limit: "100", ...(cursor ? { cursor } : {}) });
    const response = await fetch(`https://public.api.bsky.app/xrpc/app.bsky.feed.getLikes?${query}`);
    if (!response.ok) throw new Error(`getLikes answered ${response.status}`);
    const page = (await response.json()) as {
      cursor?: string;
      likes: Array<{ actor: { did: string }; indexedAt: string }>;
    };
    likes.push(...page.likes.map((like) => ({ did: like.actor.did, at: like.indexedAt })));
    cursor = page.cursor ?? "";
    if (page.likes.length && page.likes.every((like) => Date.parse(like.indexedAt) < Date.parse(since))) break;
  } while (cursor);
  return likes;
};

const main = async () => {
  const since = process.argv[process.argv.indexOf("--since") + 1];
  if (!process.argv.includes("--since") || Number.isNaN(Date.parse(since))) throw new Error("--since is required");
  const apply = process.argv.includes("--apply");
  const { DID, RUN, DELETE } = await import("../src/constants.js");
  const post = (rkey: string) => `at://${DID}/app.bsky.feed.post/${rkey}`;
  const [run, remove] = await Promise.all([fetchLikes(post(RUN), since), fetchLikes(post(DELETE), since)]);
  const plan = planRecovery(run, remove, since);
  console.log(`${plan.filter((p) => p.action === "run").length} to label, ${plan.filter((p) => p.action === "remove").length} to clear${apply ? "" : " (dry run)"}`);
  if (!apply) return;
  const { label } = await import("../src/label.js");
  for (const { did, action } of plan) await label(did, action === "run" ? RUN : DELETE);
  process.exit(0);
};

if (import.meta.url === pathToFileURL(process.argv[1]).href) await main();
