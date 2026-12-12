/**
 * check-browser.mjs - checks an already running game, local or release.
 *
 *   P2_URL=http://127.0.0.1:4182 npm run check:browser
 *
 * This starts no server. It points at one that is already up. Talks to the
 * server-authoritative session API (POST /api/sessions, then actions/hint/
 * bake under /api/sessions/:id/...): GameEngine.Evaluate runs on the
 * server now, never in this script or in the browser.
 */

const base = (process.env.P2_URL ?? 'http://127.0.0.1:4182').replace(/\/$/, '');

let failures = 0;

function check(name, ok, detail = '') {
  const mark = ok ? 'ok  ' : 'FAIL';
  console.log(`${mark} ${name}${detail === '' ? '' : ` - ${detail}`}`);
  if (!ok) failures += 1;
}

async function main() {
  console.log(`checking ${base}\n`);

  let page;
  try {
    page = await fetch(`${base}/`);
  } catch (error) {
    console.error(`could not reach ${base}: ${error.message}`);
    console.error('start the game first, or set P2_URL to a running host.');
    process.exit(1);
  }

  const html = await page.text();
  check('the page is served', page.ok, `status ${page.status}`);
  check('the page mounts the app', html.includes('id="app"'));
  check('the page loads the module', html.includes('/dist/app.js'));

  const script = await fetch(`${base}/dist/app.js`);
  check('the compiled entry point is served', script.ok, `status ${script.status}`);

  const created = await fetch(`${base}/api/sessions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ticket: 0 }),
  });
  check('the session API answers', created.ok, `status ${created.status}`);

  const session = await created.json();
  const sessionId = session.sessionId;
  const body = session.config;
  check('the session names a session id', typeof sessionId === 'string' && sessionId.length > 0);
  check('the config names a pizzeria', typeof body.pizzeria === 'string');
  check('the config names a customer', typeof body.customer === 'string');
  check('the config offers a pantry', Array.isArray(body.pantry) && body.pantry.length > 0);

  const baseStack = Array.isArray(body.base) ? body.base : [];
  check(
    'the base is sauce then cheese',
    baseStack.length >= 2 &&
      body.pantry.find((i) => i.id === baseStack[0])?.kind === 'sauce' &&
      body.pantry.find((i) => i.id === baseStack[1])?.kind === 'cheese',
  );

  const questions = Array.isArray(body.questions) ? body.questions : [];
  check('the customer asks four questions', questions.length === 4, `${questions.length} asked`);
  check(
    'every question offers four distinct toppings',
    questions.every(
      (question) =>
        Array.isArray(question.options) &&
        question.options.length === 4 &&
        new Set(question.options).size === 4 &&
        question.options.every(
          (option) => body.pantry.find((i) => i.id === option)?.kind === 'topping',
        ),
    ),
  );
  check(
    'no question exposes an answer: the server is the only place that knows one',
    questions.every((question) => !('answer' in question)),
  );
  check('the config names a ticketIndex', typeof body.ticketIndex === 'number');

  async function act(action) {
    const response = await fetch(`${base}/api/sessions/${sessionId}/actions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(action),
    });
    return { response, body: await response.json() };
  }

  const sauce = await act({ type: 'place', ingredient: baseStack[0] });
  check('placing the sauce is accepted', sauce.body.status === 'accepted', sauce.body.message);
  const cheese = await act({ type: 'place', ingredient: baseStack[1] });
  check('placing the cheese opens the quiz', cheese.body.state.phase === 'quiz');

  if (questions.length > 0) {
    const firstQuestion = questions[0];
    const hint = await fetch(`${base}/api/sessions/${sessionId}/hint`, { method: 'POST' });
    check('the hint endpoint answers', hint.ok, `status ${hint.status}`);
    const hintBody = await hint.json();
    check(
      'the hint names one of the question\'s own options, or declines to guess',
      hintBody.state.hint === null || firstQuestion.options.includes(hintBody.state.hint.ingredient),
    );

    let last;
    for (const question of questions) {
      last = await act({ type: 'answer', question: question.id, option: question.options[0] });
    }
    check('the last answer hands over to the oven', last.body.state.phase === 'ready');

    const bake = await fetch(`${base}/api/sessions/${sessionId}/bake`, { method: 'POST' });
    check('the bake endpoint answers', bake.ok, `status ${bake.status}`);
    const bakeBody = await bake.json();
    check(
      'the bake endpoint returns a scored verdict',
      typeof bakeBody.state.verdict?.passed === 'boolean' && typeof bakeBody.state.verdict?.score === 'number',
    );

    const malformed = await fetch(`${base}/api/sessions/${sessionId}/actions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: 'not json',
    });
    check('malformed JSON is rejected, not crashed on', malformed.status === 400);

    const afterComplete = await act({ type: 'place', ingredient: baseStack[0] });
    check(
      'an action after completion is rejected and the state is unchanged',
      afterComplete.body.status === 'rejected' && afterComplete.body.state.phase === 'baked',
    );

    const reget = await (await fetch(`${base}/api/sessions/${sessionId}`)).json();
    check(
      'an independent GET agrees with the last response',
      reget.state.phase === 'baked' && reget.state.verdict.score === bakeBody.state.verdict.score,
    );
  }

  const runId = `check-${Date.now()}`;
  const posted = await fetch(`${base}/api/events`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: 'pizza.action',
      runId,
      sequence: 1,
      action: { type: 'answer', question: 'q1', option: 'olive' },
      acceptance: 'accepted',
      outcome: 'answered',
      before: { phase: 'quiz', layers: 2, answered: 0, sequence: 1 },
      after: { phase: 'quiz', layers: 3, answered: 1, sequence: 2 },
      at: new Date().toISOString(),
    }),
  });
  check('the collector accepts an event', posted.ok, `status ${posted.status}`);

  const rows = await (await fetch(`${base}/api/events?run=${runId}`)).json();
  check('the event can be read back by run id', rows.count === 1, `${rows.count} row(s)`);

  console.log(`\n${failures === 0 ? 'all checks passed' : `${failures} check(s) failed`}`);
  process.exit(failures === 0 ? 0 : 1);
}

main();
