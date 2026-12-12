/** Pure tests for the one-order-per-day schedule and perfect-story gate. */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  CAMPAIGN_CHAPTERS,
  DAILY_STORIES,
  EMPTY_CAMPAIGN,
  campaignFromStorage,
  completedOrderForDay,
  dailyTicketIndex,
  recordPerfectOrder,
  withCharacter,
} from '../dist/stats.js';

const TODAY = '2026-12-11';

describe('daily order', () => {
  it('keeps the same customer for a date and changes customer each following day', () => {
    const tickets = Array.from({ length: CAMPAIGN_CHAPTERS }, (_, offset) => {
      const timestamp = Date.parse(`${TODAY}T00:00:00Z`) + offset * 86_400_000;
      const day = new Date(timestamp).toISOString().slice(0, 10);
      return dailyTicketIndex(day);
    });

    assert.equal(dailyTicketIndex(TODAY), dailyTicketIndex(TODAY));
    assert.equal(new Set(tickets).size, CAMPAIGN_CHAPTERS);
  });

  it('does not unlock a story or daily lockout for a 3/4 result', () => {
    const unchanged = recordPerfectOrder(EMPTY_CAMPAIGN, TODAY, dailyTicketIndex(TODAY), 3, 15);

    assert.equal(unchanged, EMPTY_CAMPAIGN);
    assert.equal(completedOrderForDay(unchanged, TODAY, dailyTicketIndex(TODAY)), null);
  });

  it('does not lock the day if a 4/4 result has an inconsistent score', () => {
    const unchanged = recordPerfectOrder(EMPTY_CAMPAIGN, TODAY, dailyTicketIndex(TODAY), 4, 15);

    assert.equal(unchanged, EMPTY_CAMPAIGN);
  });

  it('unlocks only the perfect order story and locks the rest of that date', () => {
    const ticketIndex = dailyTicketIndex(TODAY);
    const completed = recordPerfectOrder(EMPTY_CAMPAIGN, TODAY, ticketIndex, 4, 20);

    assert.deepEqual(completed.perfectOrder, { date: TODAY, ticketIndex, score: 20 });
    assert.deepEqual(completedOrderForDay(completed, TODAY, ticketIndex), completed.perfectOrder);
    assert.equal(completedOrderForDay(completed, '2026-12-12', dailyTicketIndex('2026-12-12')), null);
    assert.equal(completedOrderForDay(completed, TODAY, (ticketIndex + 1) % CAMPAIGN_CHAPTERS), null);
  });

  it('keeps the selected character when the daily order is completed', () => {
    const withChef = withCharacter(EMPTY_CAMPAIGN, 'mia');
    const completed = recordPerfectOrder(withChef, TODAY, dailyTicketIndex(TODAY), 4, 20);

    assert.equal(completed.characterId, 'mia');
    assert.equal(completed.perfectOrder?.date, TODAY);
  });

  it('provides one original visual palette and narrator script per customer', () => {
    assert.equal(DAILY_STORIES.length, CAMPAIGN_CHAPTERS);
    assert.equal(DAILY_STORIES.every((story) => story.customer.length > 0 && story.companion.name.length > 0 && story.accent.length > 0), true);
    assert.equal(DAILY_STORIES.every((story) => !('title' in story) && !('body' in story)), true);
    assert.equal(DAILY_STORIES.every((story) => story.narration.length > 0), true);
    assert.equal(DAILY_STORIES.every((story) => !('dialogue' in story)), true);
  });

  it('narrates Maya meeting Eli on their first date without dialogue turns', () => {
    const narration = DAILY_STORIES[0].narration;

    assert.match(narration, /Maya/);
    assert.match(narration, /first date/i);
    assert.match(narration, /Eli/);
    assert.match(narration, /last one was gone/i);
    assert.equal(Array.isArray(DAILY_STORIES[0].dialogue), false);
  });

  it('loads the daily lock safely and ignores old rank-only progress', () => {
    const locked = { date: TODAY, ticketIndex: 2, score: 20 };
    assert.deepEqual(
      campaignFromStorage(JSON.stringify({ characterId: 'mia', perfectOrder: locked })),
      { characterId: 'mia', perfectOrder: locked },
    );
    assert.deepEqual(
      campaignFromStorage(JSON.stringify({ characterId: 'leo', chapterStars: { '0': 4 } })),
      { characterId: 'leo', perfectOrder: null },
    );
    assert.deepEqual(campaignFromStorage('{'), EMPTY_CAMPAIGN);
  });
});