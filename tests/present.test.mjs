/** Pure, DOM-free tests for user-facing action tones. */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { toneFor } from '../dist/present.js';

describe('toneFor', () => {
  it('is bad for any rejected outcome', () => {
    assert.equal(toneFor({ status: 'rejected', effect: null }), 'bad');
  });

  it('is good for a real accepted outcome', () => {
    assert.equal(toneFor({ status: 'accepted', effect: 'base-laid' }), 'good');
    assert.equal(toneFor({ status: 'accepted', effect: 'answered' }), 'good');
    assert.equal(toneFor({ status: 'accepted', effect: 'hint-confirmed' }), 'good');
    assert.equal(toneFor({ status: 'accepted', effect: 'baked' }), 'good');
  });

  it('is warn, not good, for an accepted-but-empty-handed hint', () => {
    assert.equal(toneFor({ status: 'accepted', effect: 'hint-unavailable' }), 'warn');
  });

  it('is warn, not good, for a bake that failed and must be retried', () => {
    assert.equal(toneFor({ status: 'accepted', effect: 'bake-retry' }), 'warn');
  });
});
