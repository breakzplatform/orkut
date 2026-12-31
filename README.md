## Configuration

Run `npx @skyware/labeler setup` to convert an existing account into a labeler.

Create a `.env` file:

```Dotenv
DID = "did:plc:xxx"
SIGNING_KEY = "xxx"
```

Likes come from [Jetstream](https://github.com/bluesky-social/jetstream), filtered to `app.bsky.feed.like`. The app saves its position in `jetstream-cursor.txt` every 30 seconds and creates the file on the first run.

Create labels with `npx @skyware/labeler label add` and edit `src/constants.ts` with the related post rkeys and label IDs.

The server has to be reachable outside your local network using the URL you provided during the account setup (typically, using a reverse proxy such as [Caddy](https://caddyserver.com/)):

```Caddyfile
labeler.example.com {
	reverse_proxy 127.0.0.1:4001
}
```

## Installation & Usage

```sh
npm i
```

```sh
npm start
```
