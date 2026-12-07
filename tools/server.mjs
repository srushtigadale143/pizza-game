/**
 * server.mjs - development host and game-data API.
 *
 * Routes
 *   GET  /                      the game
 *   GET  /dist/*, /*            static assets
 *   GET  /api/orders/reference  the shift configuration (rotates per request)
 *                               ?ticket=N pins a specific ticket. Answers are
 *                               never included: the server is the only place
 *                               that ever sees one.
 *   GET  /api/hint              ?ticket=N&question=ID -> { ingredient }
 *                               The one legal way to learn an answer early.
 *   POST /api/orders/bake       { ticket, answers } -> the computed verdict.
 *                               The only place a pizza is actually scored.
 *   POST /api/events            the event collector
 *   GET  /api/events            recorded rows, ?run=<runId> to filter
 *
 * Fault injection, for evidencing the failure paths:
 *   P2_FAULT=http | malformed | definition | collector |
 *            hint-down | hint-invalid | hint-timeout | bake-down
 *     env var at startup, or GET /api/fault/<mode|clear> at runtime.
 */

import { createServer } from 'node:http';
import { readFile, appendFile } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PUBLIC_DIR = join(ROOT, 'public');
const DIST_DIR = join(ROOT, 'dist');
const EVENT_LOG = join(ROOT, 'events.log.jsonl');

const PORT = Number(process.env.PORT ?? 4182);
const HOST = process.env.HOST ?? '127.0.0.1';

const VALID_FAULTS = new Set([
  'http',
  'malformed',
  'definition',
  'collector',
  'hint-down',
  'hint-invalid',
  'hint-timeout',
  'bake-down',
]);
let fault = VALID_FAULTS.has(process.env.P2_FAULT ?? '') ? process.env.P2_FAULT : null;

/** How long the hint-timeout fault waits before answering: long enough that
 *  the client's own timeout always fires first. */
const HINT_TIMEOUT_DELAY_MS = 6000;

function delay(ms) {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, ms));
}


/* ------------------------------------------------------------------ */
/* Game data                                                           */
/* ------------------------------------------------------------------ */

const PANTRY = [
  { id: 'sauce', label: 'Tomato sauce', kind: 'sauce', colour: '#c1341f' },
  { id: 'mozzarella', label: 'Mozzarella', kind: 'cheese', colour: '#f6e3b4' },
  { id: 'pepperoni', label: 'Pepperoni', kind: 'topping', colour: '#b63a2e' },
  { id: 'mushroom', label: 'Mushroom', kind: 'topping', colour: '#cbb094' },
  { id: 'olive', label: 'Black olive', kind: 'topping', colour: '#3b3a42' },
  { id: 'pepper', label: 'Green pepper', kind: 'topping', colour: '#5fa052' },
  { id: 'onion', label: 'Red onion', kind: 'topping', colour: '#b98fc0' },
  { id: 'ham', label: 'Ham', kind: 'topping', colour: '#e8958c' },
  { id: 'pineapple', label: 'Pineapple', kind: 'topping', colour: '#f0a500' },
  { id: 'basil', label: 'Basil', kind: 'topping', colour: '#4e8c3f' },
  { id: 'chilli', label: 'Chilli', kind: 'topping', colour: '#d6422b' },
  { id: 'sweetcorn', label: 'Sweetcorn', kind: 'topping', colour: '#ffd34d' },
];

const TICKETS = [
  {
    customer: 'Maya, table 3',
    note: 'I will describe them. You work out what I mean.',
    questions: [
      {
        id: 'q1',
        prompt: 'First, the one that grows in the dark. It has a cap and a stem, and it is not a plant at all.',
        options: ['mushroom', 'basil', 'olive', 'onion'],
        answer: 'mushroom',
      },
      {
        id: 'q2',
        prompt: 'Then the little black rings that come out of a jar of brine.',
        options: ['olive', 'pepperoni', 'chilli', 'sweetcorn'],
        answer: 'olive',
      },
      {
        id: 'q3',
        prompt: 'Now the leaf that goes on last so it does not burn. You would find it in pesto.',
        options: ['basil', 'pepper', 'onion', 'ham'],
        answer: 'basil',
      },
      {
        id: 'q4',
        prompt: 'Finish with the sweet yellow kernels. Not the tropical fruit, the other one.',
        options: ['sweetcorn', 'pineapple', 'pepper', 'chilli'],
        answer: 'sweetcorn',
      },
    ],
  },
  {
    customer: 'Theo, table 7',
    note: 'As hot as the kitchen will allow.',
    questions: [
      {
        id: 'q1',
        prompt: 'Start with the cured sausage seasoned with paprika, sliced into discs.',
        options: ['pepperoni', 'ham', 'mushroom', 'olive'],
        answer: 'pepperoni',
      },
      {
        id: 'q2',
        prompt: 'Now the small red one that makes people reach for a glass of water.',
        options: ['chilli', 'pepper', 'onion', 'olive'],
        answer: 'chilli',
      },
      {
        id: 'q3',
        prompt: 'Add the purple rings that make you cry when you slice them.',
        options: ['onion', 'olive', 'mushroom', 'basil'],
        answer: 'onion',
      },
      {
        id: 'q4',
        prompt: 'And the green one shaped like a bell. Sweet, not hot.',
        options: ['pepper', 'chilli', 'basil', 'sweetcorn'],
        answer: 'pepper',
      },
    ],
  },
  {
    customer: 'Priya, table 1',
    note: 'Nothing from an animal, and nothing sweet.',
    questions: [
      {
        id: 'q1',
        prompt: 'The one that is neither plant nor animal. It grows in the dark.',
        options: ['mushroom', 'ham', 'pepperoni', 'sweetcorn'],
        answer: 'mushroom',
      },
      {
        id: 'q2',
        prompt: 'The bell-shaped green one. It has no heat in it at all.',
        options: ['pepper', 'chilli', 'olive', 'basil'],
        answer: 'pepper',
      },
      {
        id: 'q3',
        prompt: 'The rings that sting your eyes on the chopping board.',
        options: ['onion', 'mushroom', 'pineapple', 'pepperoni'],
        answer: 'onion',
      },
      {
        id: 'q4',
        prompt: 'The herb you would blend with pine nuts to make pesto.',
        options: ['basil', 'olive', 'sweetcorn', 'chilli'],
        answer: 'basil',
      },
    ],
  },
  {
    customer: 'Jonah, table 9',
    note: 'Yes, that one. He has heard every joke already.',
    questions: [
      {
        id: 'q1',
        prompt: 'The pink one that comes from a pig, but is not the spicy sausage.',
        options: ['ham', 'pepperoni', 'mushroom', 'onion'],
        answer: 'ham',
      },
      {
        id: 'q2',
        prompt: 'The tropical one that starts an argument in every kitchen.',
        options: ['pineapple', 'sweetcorn', 'pepper', 'chilli'],
        answer: 'pineapple',
      },
      {
        id: 'q3',
        prompt: 'The black rings out of the brine jar, to cut the sweetness.',
        options: ['olive', 'mushroom', 'basil', 'ham'],
        answer: 'olive',
      },
      {
        id: 'q4',
        prompt: 'And a little heat. The small red one, not the big green one.',
        options: ['chilli', 'pepper', 'onion', 'sweetcorn'],
        answer: 'chilli',
      },
    ],
  },
  {
    customer: 'Ada, table 4',
    note: 'The works. Just keep the heat off it.',
    questions: [
      {
        id: 'q1',
        prompt: 'The paprika sausage first, in thin discs.',
        options: ['pepperoni', 'ham', 'olive', 'basil'],
        answer: 'pepperoni',
      },
      {
        id: 'q2',
        prompt: 'Then the one with a cap and a stem that grows without light.',
        options: ['mushroom', 'onion', 'pepper', 'pineapple'],
        answer: 'mushroom',
      },
      {
        id: 'q3',
        prompt: 'The purple rings next. Raw, so they keep their bite.',
        options: ['onion', 'olive', 'ham', 'sweetcorn'],
        answer: 'onion',
      },
      {
        id: 'q4',
        prompt: 'Finish with the pesto leaf. Nothing with any heat in it.',
        options: ['basil', 'chilli', 'pepper', 'pepperoni'],
        answer: 'basil',
      },
    ],
  },
];

let rotation = 0;

/**
 * Deterministic option order.
 *
 * The tickets are authored with the answer first so they stay readable, which
 * would make the game trivial. Seeding a shuffle on the customer and question
 * id scatters them without introducing randomness: the same ticket always
 * comes back in the same order.
 */
function shuffleOptions(options, seed) {
  let hash = 2166136261;
  for (const character of seed) {
    hash ^= character.charCodeAt(0);
    hash = Math.imul(hash, 16777619) >>> 0;
  }

  const next = () => {
    hash ^= hash << 13;
    hash >>>= 0;
    hash ^= hash >> 17;
    hash ^= hash << 5;
    hash >>>= 0;
    return hash / 4294967296;
  };

  const shuffled = [...options];
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = Math.floor(next() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

function configFor(index) {
  const ticket = TICKETS[index % TICKETS.length];
  return {
    version: 1,
    pizzeria: 'Forno Piccolo',
    customer: ticket.customer,
    note: ticket.note,
    base: ['sauce', 'mozzarella'],
    pantry: PANTRY,
    questions: ticket.questions.map((question) => ({
      ...question,
      options: shuffleOptions(question.options, `${ticket.customer}:${question.id}`),
    })),
  };
}

/**
 * The config as the player is allowed to see it: no answers, plus the ticket
 * index so later hint and bake requests can be matched back to this ticket.
 */
function publicConfigFor(index) {
  const full = configFor(index);
  return {
    ...full,
    ticketIndex: index,
    questions: full.questions.map(({ answer, ...rest }) => rest),
  };
}

const POINTS_PER_CORRECT = 5;

/**
 * Scores a finished order. Mirrors rules.ts's verdictFor: the server is now
 * the only place that ever sees an answer, so it is the only place this can
 * be computed.
 */
function verdictFor(index, answers) {
  const full = configFor(index);
  const mistakes = [];

  for (const given of answers) {
    const question = full.questions.find((candidate) => candidate.id === given.question);
    if (question === undefined || question.answer === given.chosen) continue;
    mistakes.push({
      question: question.id,
      prompt: question.prompt,
      chosen: given.chosen,
      wanted: question.answer,
    });
  }

  const total = full.questions.length;
  const correctCount = answers.length - mistakes.length;
  const score = correctCount * POINTS_PER_CORRECT;
  const passMark = total * POINTS_PER_CORRECT;
  const passed = score === passMark;

  const headline = passed
    ? `${score} out of ${passMark}. ${full.customer} says you listened to every single word.`
    : score === 0
      ? `${score} out of ${passMark}. ${full.customer} does not recognise this pizza at all.`
      : `${score} out of ${passMark}. ${full.customer} needed all ${passMark} for this to leave the kitchen.`;

  return { passed, correctCount, total, score, passMark, mistakes, headline };
}

/* ------------------------------------------------------------------ */
/* Event collector                                                     */
/* ------------------------------------------------------------------ */

const events = [];

/* ------------------------------------------------------------------ */
/* Server                                                              */
/* ------------------------------------------------------------------ */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? HOST}`);

  try {
    if (url.pathname === '/api/orders/reference' && req.method === 'GET') {
      return sendReference(url, res);
    }

    if (url.pathname === '/api/hint' && req.method === 'GET') {
      return await sendHint(url, res);
    }

    if (url.pathname === '/api/orders/bake' && req.method === 'POST') {
      return await bakeOrder(req, res);
    }

    if (url.pathname === '/api/events') {
      if (req.method === 'POST') return await collectEvent(req, res);
      if (req.method === 'GET') return sendEvents(url, res);
    }

    if (url.pathname.startsWith('/api/fault/') && req.method === 'GET') {
      return setFault(url, res);
    }

    if (url.pathname.startsWith('/api/')) {
      return json(res, 404, { error: 'no such endpoint' });
    }

    return await sendStatic(url, res);
  } catch (error) {
    console.error(error);
    return json(res, 500, { error: 'server error' });
  }
});

function sendReference(url, res) {
  const pinned = url.searchParams.get('ticket');

  if (fault === 'http') {
    return json(res, 503, { error: 'the kitchen is on fire' });
  }

  if (fault === 'malformed') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end('{"version": 1, "pantry": [oops');
  }

  if (fault === 'definition') {
    return json(res, 200, {
      version: 1,
      pizzeria: 'Forno Piccolo',
      customer: 'Nobody',
      note: '',
      base: ['sauce', 'mozzarella'],
      pantry: PANTRY,
      ticketIndex: 0,
      questions: [
        { id: 'q1', prompt: 'Only three options here.', options: ['olive', 'basil', 'ham'] },
      ],
    });
  }

  const index = pinned === null ? rotation++ : Number(pinned);
  if (!Number.isFinite(index)) {
    return json(res, 400, { error: 'ticket must be a number' });
  }

  return json(res, 200, publicConfigFor(Math.abs(index)));
}

/** The one legal way to learn an answer before the oven: one question, once. */
async function sendHint(url, res) {
  const ticket = Number(url.searchParams.get('ticket'));
  const questionId = url.searchParams.get('question');

  if (!Number.isFinite(ticket) || questionId === null) {
    return json(res, 400, { error: 'ticket and question are required' });
  }

  if (fault === 'hint-down') {
    return json(res, 503, { error: 'the kitchen cannot take a hint request right now' });
  }

  if (fault === 'hint-timeout') {
    // Deliberately slower than any sane client timeout, to exercise that path
    // distinctly from an immediate error.
    await delay(HINT_TIMEOUT_DELAY_MS);
    return json(res, 200, { ingredient: 'sauce' });
  }

  const full = configFor(Math.abs(ticket));
  const question = full.questions.find((candidate) => candidate.id === questionId);
  if (question === undefined) {
    return json(res, 404, { error: `no such question "${questionId}" on this ticket` });
  }

  if (fault === 'hint-invalid') {
    // Advice naming something that was never one of the four options. The
    // browser must treat this exactly like no hint at all, never place it.
    return json(res, 200, { ingredient: 'anchovy' });
  }

  return json(res, 200, { ingredient: question.answer });
}

/** The only place a pizza is ever actually scored. */
async function bakeOrder(req, res) {
  const body = await readBody(req);

  if (fault === 'bake-down') {
    return json(res, 503, { error: 'the oven is down' });
  }

  let payload;
  try {
    payload = JSON.parse(body);
  } catch {
    return json(res, 400, { error: 'bake body was not JSON' });
  }

  const ticket = Number(payload?.ticket);
  const answers = payload?.answers;

  if (!Number.isFinite(ticket) || !Array.isArray(answers)) {
    return json(res, 400, { error: 'bake needs a numeric ticket and an answers array' });
  }

  return json(res, 200, { verdict: verdictFor(Math.abs(ticket), answers) });
}

async function collectEvent(req, res) {
  const body = await readBody(req);

  if (fault === 'collector') {
    return json(res, 500, { error: 'the collector is down' });
  }

  let event;
  try {
    event = JSON.parse(body);
  } catch {
    return json(res, 400, { error: 'event body was not JSON' });
  }

  const row = { ...event, receivedAt: new Date().toISOString() };
  events.push(row);
  if (events.length > 500) events.shift();

  await appendFile(EVENT_LOG, `${JSON.stringify(row)}\n`, 'utf8').catch(() => {});

  console.log(
    `event ${row.name} run=${row.runId} seq=${row.sequence} ` +
      `${row.acceptance}/${row.outcome} ` +
      `${row.before?.layers}->${row.after?.layers} layers`,
  );

  return json(res, 202, { recorded: true, sequence: row.sequence });
}

function sendEvents(url, res) {
  const run = url.searchParams.get('run');
  const rows = run === null ? events : events.filter((row) => row.runId === run);
  return json(res, 200, { count: rows.length, rows });
}

function setFault(url, res) {
  const mode = url.pathname.slice('/api/fault/'.length);

  if (mode === 'clear' || mode === 'none') {
    fault = null;
    return json(res, 200, { fault });
  }

  if (!VALID_FAULTS.has(mode)) {
    return json(res, 400, { error: `unknown fault "${mode}"`, valid: [...VALID_FAULTS, 'clear'] });
  }

  fault = mode;
  return json(res, 200, { fault });
}

async function sendStatic(url, res) {
  const pathname = url.pathname === '/' ? '/index.html' : url.pathname;
  const safe = normalize(pathname).replace(/^(\.\.[/\\])+/, '');

  const base = safe.startsWith('/dist/') ? DIST_DIR : PUBLIC_DIR;
  const relative = safe.startsWith('/dist/') ? safe.slice('/dist'.length) : safe;
  const file = join(base, relative);

  if (!file.startsWith(base)) {
    return json(res, 403, { error: 'forbidden' });
  }

  try {
    const content = await readFile(file);
    res.writeHead(200, {
      'content-type': MIME[extname(file)] ?? 'application/octet-stream',
      'cache-control': 'no-store',
    });
    return res.end(content);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    return res.end('not found');
  }
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function json(res, status, payload) {
  const body = JSON.stringify(payload, null, 2);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolveBody, rejectBody) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolveBody(Buffer.concat(chunks).toString('utf8')));
    req.on('error', rejectBody);
  });
}

server.listen(PORT, HOST, () => {
  console.log(`Pizza Maker running on http://${HOST}:${PORT}`);
  if (fault !== null) console.log(`fault injection active: ${fault}`);
  console.log('Stop with Ctrl+C');
});
