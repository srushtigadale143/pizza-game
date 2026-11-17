/**
 * learner.test.mjs - my own regression, on a changed input.
 *
 * The contract fixtures use the four-question reference ticket. This file uses
 * a two-question ticket, which is where I got the rules wrong first: the pizza
 * has to bake itself when the *last* question is answered, whatever that
 * number happens to be, rather than after a hard-coded four.
 *
 * Expected values are read off SHORT_CONFIG by hand:
 *   base      sauce, mozzarella
 *   h1        answer pepperoni
 *   h2        answer chilli
 *   so a finished pizza has 2 + 2 = 4 layers.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { checkInvariants, totalLayers } from '../dist/models.js';
import { evaluate, initialState } from '../dist/rules.js';
import { requestConfig } from '../dist/api.js';
import {
  BAKE,
  LAY_BASE,
  SHORT_CONFIG,
  deepFreeze,
  reply,
  run,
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

  it('scales the pass mark to the ticket: 2 questions is 10, not 20', () => {
    const { result } = run(evaluate, config, based(), [
      reply(config, 0, 'pepperoni'),
      reply(config, 1, 'chilli'),
      BAKE,
    ]);

    assert.equal(result.state.verdict.passed, true);
    assert.equal(result.state.verdict.score, 10);
    assert.equal(result.state.verdict.passMark, 10);
    assert.equal(result.state.verdict.correctCount, 2);
  });

  it('fails on a single wrong answer, and names what was wanted', () => {
    const { result } = run(evaluate, config, based(), [
      reply(config, 0, 'mushroom'),
      reply(config, 1, 'chilli'),
      BAKE,
    ]);

    assert.equal(result.state.verdict.passed, false);
    assert.equal(result.state.verdict.score, 5);
    assert.equal(result.state.verdict.correctCount, 1);
    assert.deepEqual(result.state.verdict.mistakes, [
      {
        question: 'h1',
        prompt: 'The paprika sausage, sliced.',
        chosen: 'mushroom',
        wanted: 'pepperoni',
      },
    ]);
  });

  it('counts a wrong answer, with no way to dodge a question', () => {
    const halfway = run(evaluate, config, based(), [reply(config, 0, 'mushroom')]).state;

    const tooSoon = evaluate(config, halfway, BAKE);
    assert.equal(tooSoon.status, 'rejected');
    assert.equal(tooSoon.reason, 'order-not-finished');
    assert.equal(tooSoon.state, halfway);

    const { result } = run(evaluate, config, halfway, [
      reply(config, 1, 'olive'),
      BAKE,
    ]);

    assert.equal(result.state.verdict.passed, false);
    assert.equal(result.state.verdict.score, 0);
    assert.equal(result.state.verdict.mistakes.length, 2);
  });

  it('refuses a third answer once the ticket is done', () => {
    const baked = run(evaluate, config, based(), [
      reply(config, 0, 'pepperoni'),
      reply(config, 1, 'chilli'),
      BAKE,
    ]).state;

    const result = evaluate(config, baked, reply(config, 0, 'olive'));

    assert.equal(result.status, 'rejected');
    assert.equal(result.reason, 'already-complete');
    assert.equal(result.state, baked);
  });
});

describe('api failure handling', () => {
  const stub = (handler) => async () => handler();

  it('reports a network failure without throwing', async () => {
    const result = await requestConfig(
      '/api/orders/reference',
      stub(() => {
        throw new TypeError('Failed to fetch');
      }),
    );

    assert.equal(result.ok, false);
    assert.equal(result.failure.kind, 'network');
    assert.equal(result.failure.detail, 'Failed to fetch');
  });

  it('reports an HTTP failure with its status', async () => {
    const result = await requestConfig(
      '/api/orders/reference',
      stub(() => ({ ok: false, status: 503, json: async () => ({}) })),
    );

    assert.equal(result.ok, false);
    assert.equal(result.failure.kind, 'http');
    assert.equal(result.failure.status, 503);
  });

  it('reports malformed JSON separately from an unexpected definition', async () => {
    const malformed = await requestConfig(
      '/api/orders/reference',
      stub(() => ({
        ok: true,
        status: 200,
        json: async () => {
          throw new SyntaxError('Unexpected token o');
        },
      })),
    );

    const unexpected = await requestConfig(
      '/api/orders/reference',
      stub(() => ({ ok: true, status: 200, json: async () => ({ version: 1 }) })),
    );

    assert.equal(malformed.failure.kind, 'malformed-json');
    assert.equal(unexpected.failure.kind, 'unexpected-definition');
  });

  it('returns a validated config on success', async () => {
    const result = await requestConfig(
      '/api/orders/reference',
      stub(() => ({
        ok: true,
        status: 200,
        json: async () => structuredClone(SHORT_CONFIG),
      })),
    );

    assert.equal(result.ok, true);
    assert.equal(result.value.customer, 'Theo, table 7');
    assert.equal(result.value.questions.length, 2);
  });
});
