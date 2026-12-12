/** Local daily-order identity and story eligibility; separate from game scoring. */

export const CAMPAIGN_CHAPTERS = 5;

export const CHARACTERS = [
  { id: 'nico', name: 'Nico', gender: 'boy', accent: '#e65f3a', hair: '#38241c' },
  { id: 'leo', name: 'Leo', gender: 'boy', accent: '#398c88', hair: '#30231d' },
  { id: 'mia', name: 'Mia', gender: 'girl', accent: '#df9b32', hair: '#573427' },
  { id: 'sofia', name: 'Sofia', gender: 'girl', accent: '#bd5d54', hair: '#30221e' },
] as const;

export type CharacterId = (typeof CHARACTERS)[number]['id'];

export interface PerfectOrder {
  readonly date: string;
  readonly ticketIndex: number;
  readonly score: number;
}

export interface CampaignProgress {
  readonly characterId: CharacterId;
  readonly perfectOrder: PerfectOrder | null;
}

export const EMPTY_CAMPAIGN: CampaignProgress = {
  characterId: 'nico',
  perfectOrder: null,
};

export const DAILY_STORIES = [
  {
    customer: 'Maya, table 3',
    companion: { name: 'Eli', outfit: '#e8d2ad', hair: '#533a30', skin: '#d8a57e' },
    narration: 'Maya nearly turned around twice before stepping inside. It was her first date in a long while, and Eli was already waiting beneath the warm window light. The first slice gave them something easy to talk about. By the time the last one was gone, Maya had stopped checking the door and started planning where they might go next.',
    sky: '#7c91a1',
    accent: '#e7aa56',
    outfit: '#55756c',
    hair: '#38241c',
    skin: '#bd805e',
  },
  {
    customer: 'Theo, table 7',
    companion: { name: 'Friend', outfit: '#dfd2b7', hair: '#3b302b', skin: '#b67c5f' },
    narration: 'Theo arrived sure he could handle the kitchen’s hottest order. His friend knew better and kept a glass of water close. One fiery bite later, Theo was laughing at himself, reaching for another slice, and insisting the next one should be even hotter.',
    sky: '#b6764d',
    accent: '#f0cb78',
    outfit: '#486a7c',
    hair: '#30231d',
    skin: '#d59b72',
  },
  {
    customer: 'Priya, table 1',
    companion: { name: 'Friend', outfit: '#e4d3ad', hair: '#41312c', skin: '#d29a76' },
    narration: 'Priya brought a friend to the little restaurant she had heard about. The cook remembered the details that mattered and set their table near the garden window. Outside, the evening softened. Inside, two old friends caught up over a pizza made just for them.',
    sky: '#758e70',
    accent: '#e8b65f',
    outfit: '#9e6257',
    hair: '#2d2521',
    skin: '#aa704f',
  },
  {
    customer: 'Jonah, table 9',
    companion: { name: 'Cook', outfit: '#e8d2ad', hair: '#44352e', skin: '#d19a76' },
    narration: 'Jonah came in with a new pizza joke and the same familiar grin. The cook answered with one of his own, and soon the whole counter was laughing. For once, Jonah stayed long after the last slice, trading stories with the people who had become part of his evening routine.',
    sky: '#71849c',
    accent: '#d9a25f',
    outfit: '#6f6482',
    hair: '#44352e',
    skin: '#d19a76',
  },
  {
    customer: 'Ada, table 4',
    companion: { name: 'Cook', outfit: '#e6d3ad', hair: '#30231d', skin: '#d59b72' },
    narration: 'Ada returned to the restaurant where her family used to gather. The old cook still remembered their favorite table. This time Ada brought a new generation with her, and as the house pizza arrived, their stories filled the room just as warmly as before.',
    sky: '#8b7669',
    accent: '#e5b35e',
    outfit: '#557d78',
    hair: '#38251d',
    skin: '#c98866',
  },
] as const;

const MS_PER_DAY = 86_400_000;

export function dailyTicketIndex(date: string): number {
  if (!isDayKey(date)) return 0;
  const [year, month, day] = date.split('-').map(Number);
  const dayNumber = Math.floor(Date.UTC(year!, month! - 1, day!) / MS_PER_DAY);
  return ((dayNumber % CAMPAIGN_CHAPTERS) + CAMPAIGN_CHAPTERS) % CAMPAIGN_CHAPTERS;
}

export function recordPerfectOrder(
  progress: CampaignProgress,
  date: string,
  ticketIndex: number,
  correctCount: number,
  score: number,
): CampaignProgress {
  if (!isDayKey(date) || !Number.isInteger(ticketIndex) || ticketIndex < 0 || ticketIndex >= CAMPAIGN_CHAPTERS) return progress;
  if (correctCount !== 4 || score !== 20) return progress;
  return { ...progress, perfectOrder: { date, ticketIndex, score } };
}

export function completedOrderForDay(
  progress: CampaignProgress,
  date: string,
  ticketIndex: number,
): PerfectOrder | null {
  const completion = progress.perfectOrder;
  return completion !== null && completion.date === date && completion.ticketIndex === ticketIndex
    ? completion
    : null;
}

function isDayKey(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const timestamp = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value;
}

export function withCharacter(progress: CampaignProgress, characterId: string): CampaignProgress {
  if (!CHARACTERS.some((character) => character.id === characterId)) return progress;
  return { ...progress, characterId: characterId as CharacterId };
}

export function campaignFromStorage(raw: string | null): CampaignProgress {
  if (raw === null) return EMPTY_CAMPAIGN;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || !('characterId' in parsed)) {
      return EMPTY_CAMPAIGN;
    }
    const characterId = parsed.characterId;
    if (typeof characterId !== 'string' || !CHARACTERS.some((character) => character.id === characterId)) {
      return EMPTY_CAMPAIGN;
    }

    const storedOrder = 'perfectOrder' in parsed ? parsed.perfectOrder : null;
    if (storedOrder === null) return { characterId: characterId as CharacterId, perfectOrder: null };
    if (typeof storedOrder !== 'object' || storedOrder === null || Array.isArray(storedOrder)) return EMPTY_CAMPAIGN;

    const { date, ticketIndex, score } = storedOrder as Record<string, unknown>;
    if (
      typeof date !== 'string' ||
      !isDayKey(date) ||
      !Number.isInteger(ticketIndex) ||
      (ticketIndex as number) < 0 ||
      (ticketIndex as number) >= CAMPAIGN_CHAPTERS ||
      !Number.isInteger(score) ||
      (score as number) !== 20
    ) {
      return EMPTY_CAMPAIGN;
    }

    return {
      characterId: characterId as CharacterId,
      perfectOrder: { date, ticketIndex: ticketIndex as number, score: score as number },
    };
  } catch {
    return EMPTY_CAMPAIGN;
  }
}
