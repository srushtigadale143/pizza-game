/**
 * ticket.test.mjs - independent tests for ticket.ts's rowOutcomeFor.
 *
 * This is the one bounded refactor: a presentation decision pulled out of
 * view.ts's DOM-painting code into its own pure function. These tests call
 * it directly, with plain inputs, and never touch a DOM.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { rowOutcomeFor } from '../dist/ticket.js';
import { REFERENCE_CONFIG, sampleVerdict } from './fixtures.mjs';

const config = REFERENCE_CONFIG;
const question = config.questions[0]; // q1, prompt about the one that grows in the dark

describe('rowOutcomeFor - normal cases', () => {
  it('is todo before the question has been answered and before any bake', () => {
    const outcome = rowOutcomeFor(config, question, undefined, null);

    assert.deepEqual(outcome, { status: 'todo', note: '' });
  });

  it('is answered once a choice is made, and says nothing about correctness', () => {
    const given = { question: question.id, chosen: 'basil' };
    const outcome = rowOutcomeFor(config, question, given, null);

    assert.equal(outcome.status, 'answered');
    assert.equal(outcome.note, 'Basil');
  });

  it('is done once the verdict confirms it was right', () => {
    const given = { question: question.id, chosen: 'mushroom' };
    const verdict = sampleVerdict({ mistakes: [] });
    const outcome = rowOutcomeFor(config, question, given, verdict);

    assert.equal(outcome.status, 'done');
    assert.equal(outcome.note, 'Mushroom');
  });

  it('is missed, naming what was wanted, once the verdict names it a mistake', () => {
    const given = { question: question.id, chosen: 'basil' };
    const verdict = sampleVerdict({
      mistakes: [
        { question: question.id, prompt: question.prompt, chosen: 'basil', wanted: 'mushroom' },
      ],
    });
    const outcome = rowOutcomeFor(config, question, given, verdict);

    assert.equal(outcome.status, 'missed');
    assert.equal(outcome.note, 'Basil → wanted Mushroom');
  });
});

describe('rowOutcomeFor - boundary cases', () => {
  it('is missed as "never asked" when the pizza baked without this question ever being answered', () => {
    const verdict = sampleVerdict();
    const outcome = rowOutcomeFor(config, question, undefined, verdict);

    assert.deepEqual(outcome, { status: 'missed', note: 'never asked' });
  });

  it('never reveals correctness while verdict is null, no matter what was chosen', () => {
    const given = { question: question.id, chosen: 'olive' }; // not even an option of q1
    const outcome = rowOutcomeFor(config, question, given, null);

    assert.equal(outcome.status, 'answered');
    assert.ok(!outcome.note.includes('wanted'), 'no verdict means no "wanted" text yet');
  });

  it('only matches a mistake by question id, not by position', () => {
    const given = { question: question.id, chosen: 'basil' };
    // A mistake naming a different question entirely must not match this row.
    const verdict = sampleVerdict({
      mistakes: [{ question: 'q2', prompt: 'unrelated', chosen: 'olive', wanted: 'pepperoni' }],
    });
    const outcome = rowOutcomeFor(config, question, given, verdict);

    assert.equal(outcome.status, 'done', 'a mistake on a different question does not apply here');
    assert.equal(outcome.note, 'Basil');
  });
});
