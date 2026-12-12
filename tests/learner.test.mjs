/**
 * learner.test.mjs - my own regression, on a changed input.
 *
 * The contract fixtures use the four-question reference ticket. This file uses
 * a two-question ticket, which is where I got the rules wrong first: the
 * oven has to open up as soon as the *last* question is answered, whatever
 * that number happens to be, rather than after a hard-coded four.
 *
 * Expected values are read off SHORT_CONFIG by hand:
 *   base      sauce, mozzarella
 *   h1, h2    two questions, no answers shipped to the client
 *   so a finished pizza has 2 + 2 = 4 layers.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { checkInvariants, totalLayers } from '../dist/models.js';
import { evaluate, initialState } from '../dist/rules.js';
import { createSession, postBake, postHint } from '../dist/api.js';
import {
  BAKE,
  LAY_BASE,
  SHORT_CONFIG,
  deepFreeze,
  reply,
  run,
  sampleVerdict,
  verdictReceivedAction,
} from './fixtures.mjs';

const config = deepFreeze(structuredClone(SHORT_CONFIG));
const based = () => run(evaluate, config, initialState(config), LAY_BASE).state;

describe('a two-question ticket', () => {
  it('hands over to the oven on the second answer, not the fourth', () => {
    const afterFirst = evaluate(config, based(), reply(config, 0, 'pepperoni'));
    assert.equal(afterFirst.state.phase, 'quiz', 'still asking after one answer');
    assert.equal(afterFirst.effect, 'answered');

    const afterSecond = evaluate(config, afterFirst.state, reply(config, 1, 'chilli'));
    assert.equal(afterSecond.effect, 'ready');
    assert.equal(afterSecond.state.phase, 'ready');
    assert.equal(afterSecond.state.layers.length, 4);
    assert.equal(totalLayers(config), 4);
    assert.deepEqual(checkInvariants(config, afterSecond.state), []);
  });

  it('scales the pass mark the server sent back, whatever it is for 2 questions', () => {
    const ready = run(evaluate, config, based(), [
      reply(config, 0, 'pepperoni'),
      reply(config, 1, 'chilli'),
    ]).state;
    const baking = evaluate(config, ready, BAKE).state;
    const verdict = sampleVerdict({ total: 2, correctCount: 2, score: 10, passMark: 10 });
    const result = evaluate(config, baking, verdictReceivedAction(verdict));

    assert.equal(result.state.verdict.passed, true);
    assert.equal(result.state.verdict.score, 10);
    assert.equal(result.state.verdict.passMark, 10);
  });

  it('records whatever mistakes the server names, unchanged', () => {
    const ready = run(evaluate, config, based(), [
      reply(config, 0, 'mushroom'),
      reply(config, 1, 'chilli'),
    ]).state;
    const baking = evaluate(config, ready, BAKE).state;

    const verdict = sampleVerdict({
      total: 2,
      correctCount: 1,
      score: 5,
      passMark: 10,
      passed: false,
      mistakes: [
        {
          question: 'h1',
          prompt: 'The paprika sausage, sliced.',
          chosen: 'mushroom',
          wanted: 'pepperoni',
        },
      ],
    });

    const result = evaluate(config, baking, verdictReceivedAction(verdict));
    assert.deepEqual(result.state.verdict, verdict);
  });

  it('counts a wrong answer, with no way to dodge a question', () => {
    const halfway = run(evaluate, config, based(), [reply(config, 0, 'mushroom')]).state;

    const tooSoon = evaluate(config, halfway, BAKE);
    assert.equal(tooSoon.status, 'rejected');
    assert.equal(tooSoon.reason, 'order-not-finished');
    assert.equal(tooSoon.state, halfway);

    const ready = run(evaluate, config, halfway, [reply(config, 1, 'olive')]).state;
    assert.equal(ready.phase, 'ready');
    assert.equal(ready.answers.length, 2, 'both questions were answered, right or wrong');
  });

  it('refuses a third answer once the ticket is baked', () => {
    const ready = run(evaluate, config, based(), [
      reply(config, 0, 'pepperoni'),
      reply(config, 1, 'chilli'),
    ]).state;
    const baking = evaluate(config, ready, BAKE).state;
    const baked = evaluate(config, baking, verdictReceivedAction(sampleVerdict({ total: 2 }))).state;

    const result = evaluate(config, baked, reply(config, 0, 'olive'));

    assert.equal(result.status, 'rejected');
    assert.equal(result.reason, 'already-complete');
    assert.equal(result.state, baked);
  });
});

describe('session failure handling', () => {
  const stub = (handler) => async () => handler();
  const freshState = () => ({
    phase: 'base',
    layers: [],
    questionIndex: 0,
    answers: [],
    sequence: 0,
    verdict: null,
    hint: null,
    hintPending: null,
  });

  it('reports a network failure without throwing', async () => {
    const result = await createSession(
      '/api/sessions',
      null,
      stub(() => {
        throw new TypeError('Failed to fetch');
      }),
    );

    assert.equal(result.ok, false);
    assert.equal(result.failure.kind, 'network');
    assert.equal(result.failure.detail, 'Failed to fetch');
  });

  it('reports an HTTP failure with its status', async () => {
    const result = await createSession(
      '/api/sessions',
      null,
      stub(() => ({ ok: false, status: 503, json: async () => ({}) })),
    );

    assert.equal(result.ok, false);
    assert.equal(result.failure.kind, 'http');
    assert.equal(result.failure.status, 503);
  });

  it('reports malformed JSON separately from an unexpected definition', async () => {
    const malformed = await createSession(
      '/api/sessions',
      null,
      stub(() => ({
        ok: true,
        status: 200,
        json: async () => {
          throw new SyntaxError('Unexpected token o');
        },
      })),
    );

    const unexpected = await createSession(
      '/api/sessions',
      null,
      stub(() => ({
        ok: true,
        status: 200,
        json: async () => ({ requestId: 'r1', sessionId: 's1', config: { version: 1 }, state: freshState() }),
      })),
    );

    assert.equal(malformed.failure.kind, 'malformed-json');
    assert.equal(unexpected.failure.kind, 'unexpected-definition');
  });

  it('returns a validated session on success, with no answer anywhere in its config', async () => {
    const result = await createSession(
      '/api/sessions',
      null,
      stub(() => ({
        ok: true,
        status: 200,
        json: async () => ({
          requestId: 'r1',
          sessionId: 's1',
          config: structuredClone(SHORT_CONFIG),
          state: freshState(),
        }),
      })),
    );

    assert.equal(result.ok, true);
    assert.equal(result.value.sessionId, 's1');
    assert.equal(result.value.config.customer, 'Theo, table 7');
    assert.equal(result.value.config.questions.length, 2);
    assert.ok(!JSON.stringify(result.value.config).includes('answer'));
  });
});

describe('session hint requests', () => {
  const stub = (handler) => async () => handler();
  const pendingState = {
    phase: 'quiz',
    layers: [
      { ingredient: 'sauce', position: 0, source: 'base' },
      { ingredient: 'mozzarella', position: 1, source: 'base' },
    ],
    questionIndex: 0,
    answers: [],
    sequence: 2,
    verdict: null,
    hint: null,
    hintPending: null,
  };

  it('returns the state the server resolved the hint into, on a legal-shaped reply', async () => {
    const result = await postHint(
      '/api/sessions',
      's1',
      stub(() => ({
        ok: true,
        status: 200,
        json: async () => ({
          requestId: 'r1',
          sessionId: 's1',
          status: 'accepted',
          effect: 'hint-confirmed',
          reason: null,
          message: 'Hint confirmed: the customer means pepperoni.',
          state: { ...pendingState, hint: { question: 'h1', ingredient: 'pepperoni' } },
        }),
      })),
    );

    assert.equal(result.ok, true);
    assert.equal(result.value.effect, 'hint-confirmed');
    assert.deepEqual(result.value.state.hint, { question: 'h1', ingredient: 'pepperoni' });
  });

  it('reports a timeout distinctly from a network failure', async () => {
    const result = await postHint('/api/sessions', 's1', async () => {
      const error = new Error('aborted');
      error.name = 'AbortError';
      throw error;
    });

    assert.equal(result.ok, false);
    assert.equal(result.failure.kind, 'timeout');
  });

  it('reports an HTTP failure from the hint endpoint', async () => {
    const result = await postHint(
      '/api/sessions',
      's1',
      stub(() => ({ ok: false, status: 503, json: async () => ({}) })),
    );

    assert.equal(result.ok, false);
    assert.equal(result.failure.kind, 'http');
    assert.equal(result.failure.status, 503);
  });

  it('passes through a hint-unavailable fallback exactly as the server decided it, without re-validating', async () => {
    const result = await postHint(
      '/api/sessions',
      's1',
      stub(() => ({
        ok: true,
        status: 200,
        json: async () => ({
          requestId: 'r1',
          sessionId: 's1',
          status: 'accepted',
          effect: 'hint-unavailable',
          reason: null,
          message: 'No hint came through. Nothing was spent - ask again anytime.',
          state: pendingState,
        }),
      })),
    );

    assert.equal(result.ok, true);
    assert.equal(result.value.effect, 'hint-unavailable');
    assert.equal(result.value.state.hint, null);
  });
});

describe('session bake requests', () => {
  const stub = (handler) => async () => handler();
  const bakedState = (verdict) => ({
    phase: 'baked',
    layers: [
      { ingredient: 'sauce', position: 0, source: 'base' },
      { ingredient: 'mozzarella', position: 1, source: 'base' },
      { ingredient: 'pepperoni', position: 2, source: 'answer' },
      { ingredient: 'chilli', position: 3, source: 'answer' },
    ],
    questionIndex: 2,
    answers: [
      { question: 'h1', chosen: 'pepperoni' },
      { question: 'h2', chosen: 'chilli' },
    ],
    sequence: 6,
    verdict,
    hint: null,
    hintPending: null,
  });

  it('returns a validated verdict, nested in the state, on success', async () => {
    const verdict = sampleVerdict({ total: 2, correctCount: 2, score: 10, passMark: 10 });
    const result = await postBake(
      '/api/sessions',
      's1',
      stub(() => ({
        ok: true,
        status: 200,
        json: async () => ({
          requestId: 'r1',
          sessionId: 's1',
          status: 'accepted',
          effect: 'baked',
          reason: null,
          message: 'Out of the oven.',
          state: bakedState(verdict),
        }),
      })),
    );

    assert.equal(result.ok, true);
    assert.deepEqual(result.value.state.verdict, verdict);
  });

  it('reports a timeout distinctly from an HTTP failure', async () => {
    const timedOut = await postBake('/api/sessions', 's1', async () => {
      const error = new Error('aborted');
      error.name = 'AbortError';
      throw error;
    });
    const failed = await postBake(
      '/api/sessions',
      's1',
      stub(() => ({ ok: false, status: 500, json: async () => ({}) })),
    );

    assert.equal(timedOut.failure.kind, 'timeout');
    assert.equal(failed.failure.kind, 'http');
  });

  it('rejects a state body missing a required field', async () => {
    const result = await postBake(
      '/api/sessions',
      's1',
      stub(() => ({
        ok: true,
        status: 200,
        json: async () => ({
          requestId: 'r1',
          sessionId: 's1',
          status: 'accepted',
          effect: 'baked',
          reason: null,
          message: 'Out of the oven.',
          state: { phase: 'baked' },
        }),
      })),
    );

    assert.equal(result.ok, false);
    assert.equal(result.failure.kind, 'unexpected-definition');
  });
});
