// Athlete quiz server
// -------------------
// Serves the frontend (public/) and keeps ONE shared list of athletes that
// every connected browser sees live. Verification against Wikidata happens
// here (server-side) so two people adding the same name at the same moment
// can't both get accepted as duplicates, and so we don't need any API key.
//
// Requires Node.js 18+ (uses the built-in global `fetch`).

import express from 'express';
import { WebSocketServer } from 'ws';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { createStore } from './src/store.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_FILE = path.join(__dirname, 'data.json');
const PORT = process.env.PORT || 3000;

// ---------------------------------------------------------------------------
// Shared state: { target, entries: [{display, norm, desc, sport, countryCode, ts}], dupBlocked }
// Persisted in PostgreSQL on Railway. Without DATABASE_URL local development
// keeps using data.json so the app runs with no database setup.
// ---------------------------------------------------------------------------

const store = createStore({ dataFile: DATA_FILE });
let state = { target: 3000, entries: [], dupBlocked: 0 };

function normalize(s) {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // strip accents
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// ---------------------------------------------------------------------------
// Wikidata verification
// ---------------------------------------------------------------------------

// Fallback: if a candidate has no P641 (sport) claim, guess a sport from its
// English description (Wikidata descriptions read like "Czech footballer").
const SPORT_WORDS = {
  'ice hockey': 'Ice hockey', 'footballer': 'Football (soccer)', 'soccer': 'Football (soccer)',
  'basketball': 'Basketball', 'baseball': 'Baseball', 'sprinter': 'Athletics', 'runner': 'Athletics',
  'athletics': 'Athletics', 'swimmer': 'Swimming', 'swimming': 'Swimming', 'cyclist': 'Cycling',
  'cycling': 'Cycling', 'boxer': 'Boxing', 'boxing': 'Boxing', 'wrestler': 'Wrestling',
  'wrestling': 'Wrestling', 'gymnast': 'Gymnastics', 'skier': 'Skiing', 'skiing': 'Skiing',
  'skater': 'Skating', 'tennis': 'Tennis', 'golfer': 'Golf', 'golf': 'Golf', 'rower': 'Rowing',
  'rowing': 'Rowing', 'sailor': 'Sailing', 'sailing': 'Sailing', 'triathlete': 'Triathlon',
  'decathlete': 'Athletics', 'weightlifter': 'Weightlifting', 'judoka': 'Judo', 'judo': 'Judo',
  'fencer': 'Fencing', 'fencing': 'Fencing', 'archer': 'Archery', 'archery': 'Archery',
  'rugby': 'Rugby', 'cricketer': 'Cricket', 'cricket': 'Cricket', 'volleyball': 'Volleyball',
  'handball': 'Handball', 'water polo': 'Water polo', 'curler': 'Curling', 'curling': 'Curling',
  'bobsledder': 'Bobsleigh', 'biathlete': 'Biathlon', 'snowboarder': 'Snowboarding',
  'surfer': 'Surfing', 'climber': 'Climbing', 'racing driver': 'Motorsport',
  'formula one': 'Motorsport', 'motorcycle racer': 'Motorsport', 'equestrian': 'Equestrian',
  'canoeist': 'Canoeing', 'kayaker': 'Canoeing', 'netball': 'Netball', 'badminton': 'Badminton',
  'table tennis': 'Table tennis', 'mixed martial artist': 'MMA', 'karateka': 'Karate',
  'taekwondo': 'Taekwondo', 'sumo': 'Sumo', 'darts player': 'Darts', 'snooker player': 'Snooker',
  'pool player': 'Pool', 'esports': 'Esports', 'athlete': 'Other', 'sportsperson': 'Other',
  'sportsman': 'Other', 'sportswoman': 'Other', 'olympic competitor': 'Other',
  'shooter': 'Shooting', 'shooting': 'Shooting', 'pentathlete': 'Modern pentathlon',
  'modern pentathlon': 'Modern pentathlon', 'luger': 'Luge', 'luge': 'Luge',
  'skeleton racer': 'Skeleton', 'speed skater': 'Skating', 'figure skater': 'Skating',
  'beach volleyball': 'Volleyball', 'futsal': 'Football (soccer)', 'lacrosse': 'Lacrosse',
  'squash': 'Squash', 'powerlifter': 'Weightlifting', 'powerlifting': 'Weightlifting',
  'para-athlete': 'Other', 'paralympian': 'Other', 'chess player': 'Chess',
  'field hockey': 'Field hockey', 'hockey player': 'Ice hockey', 'diver': 'Diving',
  'diving': 'Diving', 'orienteer': 'Orienteering', 'darts': 'Darts',
};

function guessSportFromDescription(desc) {
  if (!desc) return null;
  const d = desc.toLowerCase();
  for (const [word, sport] of Object.entries(SPORT_WORDS)) {
    if (d.includes(word)) return sport;
  }
  return null;
}

const sportLabelCache = new Map(); // Wikidata Q-id -> readable sport name
const countryCodeCache = new Map(); // Wikidata Q-id (country) -> 3-letter code or null

// Wikimedia asks every API client to identify itself with a descriptive
// User-Agent (https://meta.wikimedia.org/wiki/User-Agent_policy) and is
// much quicker to rate-limit (429) traffic that doesn't. Cloud hosts like
// Railway share outbound IPs with lots of other traffic, so this matters
// more here than it would running locally.
const WIKIDATA_USER_AGENT = 'AthleteQuizServer/1.0 (https://github.com/tomasmarekcz/athletes-quiz-3000)';

// Multiple people submitting names at once each fan out into several
// sequential Wikidata calls (search, entities, sport label, country code).
// Running all of those fully in parallel is what was tripping Wikidata's
// rate limiter under load, so outbound requests are serialized through a
// small queue instead of firing however many arrive at once.
const WIKIDATA_MAX_CONCURRENT = 3;
let wikidataActive = 0;
const wikidataQueue = [];

function runWikidataQueue() {
  if (wikidataActive >= WIKIDATA_MAX_CONCURRENT || !wikidataQueue.length) return;
  const { task, resolve, reject } = wikidataQueue.shift();
  wikidataActive++;
  task().then(resolve, reject).finally(() => {
    wikidataActive--;
    runWikidataQueue();
  });
}

function queueWikidata(task) {
  return new Promise((resolve, reject) => {
    wikidataQueue.push({ task, resolve, reject });
    runWikidataQueue();
  });
}

async function fetchJSON(url, retries = 2) {
  return queueWikidata(() => fetchJSONAttempt(url, retries));
}

async function fetchJSONAttempt(url, retries) {
  try {
    const res = await fetch(url, { headers: { 'User-Agent': WIKIDATA_USER_AGENT } });
    if (res.status === 429 || res.status === 503) {
      const retryAfter = Number(res.headers.get('retry-after')) || 1;
      if (retries <= 0) throw new Error('Wikidata request failed: ' + res.status);
      await new Promise((r) => setTimeout(r, retryAfter * 1000));
      return fetchJSONAttempt(url, retries - 1);
    }
    if (!res.ok) throw new Error('Wikidata request failed: ' + res.status);
    return await res.json();
  } catch (err) {
    if (retries <= 0) throw err;
    await new Promise((r) => setTimeout(r, 300));
    return fetchJSONAttempt(url, retries - 1);
  }
}

async function wikidataSearch(name) {
  const url = `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(name)}&language=en&format=json&origin=*&type=item&limit=10`;
  const data = await fetchJSON(url);
  return data.search || [];
}

async function wikidataGetEntities(ids) {
  if (!ids.length) return {};
  const url = `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${ids.join('|')}&props=claims|descriptions&languages=en&format=json&origin=*`;
  const data = await fetchJSON(url);
  return data.entities || {};
}

async function resolveSportLabel(qid) {
  if (sportLabelCache.has(qid)) return sportLabelCache.get(qid);
  const url = `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${qid}&props=labels&languages=en&format=json&origin=*`;
  const data = await fetchJSON(url);
  const label = data.entities?.[qid]?.labels?.en?.value || qid;
  sportLabelCache.set(qid, label);
  return label;
}

// Resolve a country Wikidata item to a short code, preferring the IOC
// country code (P984 — the "CZE" / "USA" / "GER" style used in sport) and
// falling back to the ISO 3166-1 alpha-3 code (P298) if IOC isn't set.
async function resolveCountryCode(countryQid) {
  if (countryCodeCache.has(countryQid)) return countryCodeCache.get(countryQid);
  const url = `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${countryQid}&props=claims&format=json&origin=*`;
  const data = await fetchJSON(url);
  const claims = data.entities?.[countryQid]?.claims || {};
  const ioc = claims['P984']?.[0]?.mainsnak?.datavalue?.value;
  const iso3 = claims['P298']?.[0]?.mainsnak?.datavalue?.value;
  const raw = (typeof ioc === 'string' && ioc) || (typeof iso3 === 'string' && iso3) || null;
  const code = raw ? raw.toUpperCase() : null;
  countryCodeCache.set(countryQid, code);
  return code;
}

// Try to verify `name` as an athlete. Returns either
//   { verified: true, qid, label, desc, sport, countryCode }
// or
//   { verified: false, candidates: [{label, description}] }
//
// Only ONE candidate is ever matched per call (the first Wikidata result
// that looks like an athlete) — a single submission always resolves to at
// most one real person, never a whole list of same-named entities.
async function verifyAthlete(name) {
  const results = await wikidataSearch(name);
  if (!results.length) return { verified: false, candidates: [] };

  const entities = await wikidataGetEntities(results.map((r) => r.id));

  for (const r of results) {
    const ent = entities[r.id];
    const claims = ent?.claims || {};
    const desc = r.description || ent?.descriptions?.en?.value || '';

    let sport = null;

    const sportClaim = claims['P641']; // "sport" property
    if (sportClaim && sportClaim.length) {
      const sportQid = sportClaim[0]?.mainsnak?.datavalue?.value?.id;
      sport = (sportQid ? await resolveSportLabel(sportQid) : null) || guessSportFromDescription(desc);
    }

    if (!sport) sport = guessSportFromDescription(desc);

    if (!sport) {
      // Fallback for retired / historical athletes: P641 ("sport") is mostly
      // populated for modern professional athletes. Older or long-retired
      // figures are more often tagged only through occupation (P106) —
      // e.g. "footballer", "ice hockey player", "athlete" — which stays true
      // regardless of whether the person still competes. Being retired,
      // by itself, never disqualifies an entry.
      const occupationClaims = claims['P106'] || [];
      for (const oc of occupationClaims) {
        const occQid = oc?.mainsnak?.datavalue?.value?.id;
        if (!occQid) continue;
        const occLabel = await resolveSportLabel(occQid); // generic Q-id -> English label lookup
        const guess = guessSportFromDescription(occLabel);
        if (guess) { sport = guess; break; }
      }
    }

    if (!sport) continue;

    // P27 = "country of citizenship" — take the first if there are several.
    let countryCode = null;
    const citizenship = claims['P27'];
    if (citizenship && citizenship.length) {
      const countryQid = citizenship[0]?.mainsnak?.datavalue?.value?.id;
      if (countryQid) {
        try { countryCode = await resolveCountryCode(countryQid); } catch { countryCode = null; }
      }
    }

    return { verified: true, qid: r.id, label: r.label || name, desc, sport, countryCode };
  }

  return { verified: false, candidates: results.map((r) => ({ label: r.label, description: r.description })) };
}

// ---------------------------------------------------------------------------
// HTTP + WebSocket server
// ---------------------------------------------------------------------------

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

function broadcast() {
  const msg = JSON.stringify({ type: 'state', payload: state });
  wss.clients.forEach((client) => {
    if (client.readyState === 1) client.send(msg);
  });
}

wss.on('connection', (ws) => {
  ws.send(JSON.stringify({ type: 'state', payload: state }));
});

// --- REST API ---

app.get('/api/state', (req, res) => res.json(state));
app.get('/api/health', (req, res) => res.json({ ok: true }));

app.post('/api/target', async (req, res) => {
  const n = parseInt(req.body.target, 10);
  if (!n || n <= 0) return res.status(400).json({ error: 'bad target' });
  state.target = n;
  await store.saveState(state);
  broadcast();
  res.json(state);
});

app.post('/api/add', async (req, res) => {
  const raw = (req.body.name || '').trim();
  if (!raw) return res.status(400).json({ error: 'empty name' });

  const norm = normalize(raw);
  const dup = state.entries.find((e) => e.norm === norm);
  if (dup) {
    state.dupBlocked++;
    await store.saveState(state);
    broadcast();
    return res.json({ status: 'duplicate', existing: dup.display });
  }

  try {
    const result = await verifyAthlete(raw);
    if (result.verified) {
      // Same real person, different spelling (e.g. "Pastrnak" vs "Pastrňák")
      // resolves to the same Wikidata ID — block it as a duplicate too, not
      // just an exact-text match, so one athlete is never listed twice.
      const existingById = state.entries.find((e) => e.qid && e.qid === result.qid);
      if (existingById) {
        state.dupBlocked++;
        await store.saveState(state);
        broadcast();
        return res.json({ status: 'duplicate', existing: existingById.display });
      }

      const entry = {
        display: raw,
        norm,
        qid: result.qid,
        desc: result.desc,
        sport: result.sport,
        countryCode: result.countryCode || null,
        ts: Date.now(),
      };
      state.entries.push(entry);
      await store.saveState(state);
      broadcast();
      return res.json({ status: 'verified', entry });
    }
    return res.json({ status: 'unverified', candidates: result.candidates });
  } catch (err) {
    return res.status(502).json({ status: 'error', message: 'Wikidata lookup failed' });
  }
});

app.post('/api/reset', async (req, res) => {
  state = { target: state.target, entries: [], dupBlocked: 0 };
  await store.saveState(state);
  broadcast();
  res.json(state);
});

app.get('/api/export.csv', (req, res) => {
  let csv = 'rank,name,country,sport,status,description\n';
  state.entries.forEach((e, i) => {
    const row = [i + 1, e.display, e.countryCode || '', e.sport || '', 'verified', (e.desc || '').replace(/"/g, '""')];
    csv += row.map((v) => `"${v}"`).join(',') + '\n';
  });
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename="athletes.csv"');
  res.send(csv);
});

async function start() {
  await store.init();
  state = await store.getState();
  server.listen(PORT, () => {
    console.log(`Athlete quiz server running at http://localhost:${PORT}`);
  });
}

start().catch((err) => {
  console.error('Unable to start athlete quiz server:', err);
  process.exit(1);
});
