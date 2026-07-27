# Shared athlete game design

## Goal

Create a shared, real-time athlete-naming game that accepts only athletes
verified by Wikidata, categorizes every accepted entry by sport and
nationality, and remains durable when deployed to Railway.

## Decisions

- The server is authoritative: clients never add an entry directly.
- An unverified person is rejected; there is no manual override.
- Wikidata provides the person, sport (P641 or a supported fallback), and
  citizenship (P27). Country display uses IOC/ISO three-letter codes.
- The client derives count summaries from the shared state and renders the
  leading sport and country totals above the input.
- Production persistence uses PostgreSQL through DATABASE_URL; local
  development keeps the existing JSON-file fallback when no database URL is
  configured.
- WebSockets broadcast a fresh shared state after each accepted entry, target
  change, duplicate count update, or reset.

## Error handling

If Wikidata cannot be reached, the entry is not stored and the client receives
a clear retry message. If a person is not verified as an athlete, the client
shows a rejection message. Duplicate detection is performed on the server.

## Deployment

Railway runs npm start, injects PORT and connects a PostgreSQL service via
DATABASE_URL. The app initializes its tables when it starts.
