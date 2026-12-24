# Moving the hotlinked photos into R2

**State today: R2 is not enabled on the account.** The API answers `403` with
`code 10042 "Please enable R2 through the Cloudflare Dashboard."` Until someone
flips that switch in the dashboard, nothing here can run, and nothing here needs
to: the site serves every photo from its current host.

What is already in place, so that the move is one dispatch when the switch is
flipped:

| Piece | Where | What it does |
| --- | --- | --- |
| The switch | `apps/sierra-estates-realty/lib/media/media-source.ts` | A photo whose URL is in `uploaded.json` is served from the bucket; every other photo is served from where it is today. An empty map changes nothing. |
| The map | `apps/sierra-estates-realty/lib/media/uploaded.json` | Source URL to object key. Written by the upload run, imported at build time. |
| The plan | `ops/r2/plan.mjs` | Prints one JSON line per unique photo: source URL, object key, listing id. Reads only. |
| The upload | `.github/workflows/r2-migrate.yml` | Dispatch only. Checks R2 first, optionally creates the bucket, uploads, and emits the map. |

## Bucket and layout

- Bucket: `sierra-estates-media`
- Public base: `https://media.sierra-estates.net` (set `NEXT_PUBLIC_MEDIA_BASE_URL`
  when that hostname exists; the code defaults to it)
- Key: `images/<first two of sha256(source URL)>/<sha256(source URL)>.<ext>`

The key is derived from the source URL rather than from a counter or from the
file's bytes. The uploader and the resolver therefore compute the same key with
no shared state, and a re-run overwrites the same object instead of adding a
second copy of the same photo.

## The order of operations when R2 is enabled

1. Dashboard: enable R2, and mint a token with R2 read/write, or confirm the
   deploy token has it.
2. Dispatch `R2 migrate` with `dry_run: true` and read the count. It lists what
   would move and touches nothing.
3. Dispatch it with `create_bucket: true` and `dry_run: false`. It uploads and
   prints the map.
4. Commit the printed map as `uploaded.json`. The site starts serving those
   photos from the bucket on the next deploy. Photos that failed to upload are
   simply absent from the map, so they keep their current host: a partial run
   degrades to today's behaviour, never to a broken image.
5. Read a listing page and confirm the image `src` is the media host.

## What it costs

R2 storage for roughly 335 photos at about 200 KB each is around 70 MB, which is
inside the free tier's storage. Egress from R2 to the public internet is free;
that is the reason this is worth doing at all, since the current hosts are metered
and one of them already answers 402.
