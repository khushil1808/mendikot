# Mendikot Multiplayer

A four-player Mendikot room app for Vercel.

## Local

```sh
npm run dev
```

Local rooms use in-memory storage, so they reset when the dev server stops.

## Vercel

Deploy this repo to Vercel and add Vercel KV/Redis environment variables:

- `KV_REST_API_URL`
- `KV_REST_API_TOKEN`

The app uses `/api/room` for room creation, join codes, hidden hands, server-side shuffle/deal, turn validation, and scoring.
