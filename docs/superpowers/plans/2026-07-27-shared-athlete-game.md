# Shared Athlete Game Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Persist a shared, verified athlete game in Railway PostgreSQL and show live country and sport summaries.

**Architecture:** Extract summary derivation into a small pure module for testability. Keep Express and WebSocket behavior in the server, swapping its persistence layer from direct file writes to a store that uses PostgreSQL when DATABASE_URL is supplied and JSON locally.

**Tech Stack:** Node.js 18+, Express, ws, pg, node:test.

## Global Constraints

- Only Wikidata-verified athletes are accepted.
- Railway production persistence uses DATABASE_URL.
- All connected clients receive the same current state.

---

### Task 1: Testable shared summaries

**Files:**
- Create: src/summaries.js
- Create: test/summaries.test.js
- Modify: public/index.html

- [ ] Write tests for sport/country count aggregation and descending order.
- [ ] Run node --test test/summaries.test.js and verify RED.
- [ ] Implement buildSummary(entries, field, fallback).
- [ ] Run the test again and verify GREEN.
- [ ] Render the two summaries from the received shared state.

### Task 2: PostgreSQL persistence and strict verification

**Files:**
- Create: src/store.js
- Create: test/store.test.js
- Modify: server.js, package.json, README.md

- [ ] Write failing store tests against a temporary JSON backend.
- [ ] Implement JSON and PostgreSQL store backends, selected by DATABASE_URL.
- [ ] Replace direct JSON reads/writes in the server with the store.
- [ ] Remove the manual-add endpoint and the client override UI.
- [ ] Run all tests, then start the app and check /api/state.

### Task 3: Railway readiness

**Files:**
- Modify: README.md, package.json

- [ ] Add a health endpoint and Railway deployment instructions.
- [ ] Verify startup without DATABASE_URL and run the automated test suite.
