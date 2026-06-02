# Mendikot Multiplayer

A four-player Mendikot room app for Vercel.

## Local

```sh
npm run dev
```

Local rooms use in-memory storage, so they reset when the dev server stops.

## Vercel

Deploy this repo to Vercel and connect a Redis/KV store before creating rooms in production.

1. Open the project in Vercel.
2. Go to Storage or Marketplace and add a Redis/KV database that provides REST credentials, such as Upstash Redis.
3. Make sure these environment variables are added to the Vercel project for Production, Preview, and Development:

- `KV_REST_API_URL`
- `KV_REST_API_TOKEN`

4. Redeploy the project after adding the variables. Vercel only applies new environment variables to new deployments.

The app uses `/api/room` for room creation, join codes, hidden hands, server-side shuffle/deal, turn validation, and scoring.
