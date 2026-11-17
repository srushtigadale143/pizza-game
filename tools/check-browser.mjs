/**
 * check-browser.mjs - checks an already running game, local or release.
 *
 *   P2_URL=http://127.0.0.1:4182 npm run check:browser
 *
 * This starts no server. It points at one that is already up.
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

  const config = await fetch(`${base}/api/orders/reference`);
  check('the game-data API answers', config.ok, `status ${config.status}`);

  const body = await config.json();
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
    'every answer is one of its own options',
    questions.every((question) => question.options?.includes(question.answer)),
  );
  check(
    'the answer is not always in the same position',
    new Set(questions.map((question) => question.options?.indexOf(question.answer))).size > 1,
  );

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
