import { label } from "./label.js";
import { DID } from "./constants.js";
import { LikeStream } from "./likes.js";

// One at a time, in order: "give me labels" and "remove my labels" from the same
// person can arrive together while catching up.
let queue = Promise.resolve();

const likes = new LikeStream({
  did: DID,
  cursorFile: "jetstream-cursor.txt",
  onLike: ({ repo, postRkey }) => {
    queue = queue
      .then(() => label(repo, postRkey))
      .catch((error) => console.error(error));
  },
});

const shutdown = () => {
  likes.stop();
  process.exit(0);
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

likes.start();
