let audioContext: AudioContext | null = null;
let kitchenGain: GainNode | null = null;
let kitchenTimer: number | null = null;
let closeTimer: number | null = null;
let musicBeat = 0;

const CHORDS = [
  { bass: 73.42, notes: [293.66, 369.99, 440] },
  { bass: 98, notes: [392, 493.88, 587.33] },
  { bass: 110, notes: [440, 554.37, 659.25] },
  { bass: 73.42, notes: [293.66, 369.99, 440] },
] as const;

const MELODY = [587.33, 659.25, 739.99, 659.25, 587.33, 493.88, 440, 493.88, 554.37, 659.25, 587.33, 554.37];
const ARPEGGIO = [0, 1, 2, 1, 2, 1] as const;
const BEAT_MS = 360;

function contextOrNull(): AudioContext | null {
  if (typeof window === 'undefined' || typeof AudioContext === 'undefined') return null;
  if (audioContext === null || audioContext.state === 'closed') {
    audioContext = new AudioContext();
  }
  return audioContext;
}

export function startKitchenMusic(): void {
  const context = contextOrNull();
  if (context === null || kitchenTimer !== null) return;
  if (closeTimer !== null) {
    window.clearTimeout(closeTimer);
    closeTimer = null;
  }

  kitchenGain = context.createGain();
  kitchenGain.gain.setValueAtTime(0.0001, context.currentTime);
  kitchenGain.gain.exponentialRampToValueAtTime(0.09, context.currentTime + 1.2);
  kitchenGain.connect(context.destination);
  musicBeat = 0;
  void context.resume();
  playKitchenBeat(context);
  kitchenTimer = window.setInterval(() => playKitchenBeat(context), BEAT_MS);
}

export function stopKitchenMusic(): void {
  if (kitchenTimer !== null) {
    window.clearInterval(kitchenTimer);
    kitchenTimer = null;
  }
  if (kitchenGain === null || audioContext === null || audioContext.state === 'closed') return;

  const context = audioContext;
  const gain = kitchenGain;
  kitchenGain = null;
  gain.gain.cancelScheduledValues(context.currentTime);
  gain.gain.setTargetAtTime(0.0001, context.currentTime, 0.18);
  closeTimer = window.setTimeout(() => {
    if (kitchenTimer === null && audioContext === context) {
      void context.close();
      audioContext = null;
    }
    closeTimer = null;
  }, 900);
}

export function playUiPop(): void {
  const context = contextOrNull();
  if (context === null) return;
  void context.resume();

  const oscillator = context.createOscillator();
  const envelope = context.createGain();
  const now = context.currentTime;
  oscillator.type = 'sine';
  oscillator.frequency.setValueAtTime(720, now);
  oscillator.frequency.exponentialRampToValueAtTime(390, now + 0.09);
  envelope.gain.setValueAtTime(0.0001, now);
  envelope.gain.exponentialRampToValueAtTime(0.07, now + 0.008);
  envelope.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
  oscillator.connect(envelope);
  envelope.connect(context.destination);
  oscillator.start(now);
  oscillator.stop(now + 0.13);
}

export function playCelebrationSound(): void {
  const context = contextOrNull();
  if (context === null) return;
  if (closeTimer !== null) window.clearTimeout(closeTimer);
  void context.resume().catch((error: unknown) => console.error('Celebration audio could not start.', error));

  const output = context.createGain();
  output.gain.value = 0.6;
  output.connect(context.destination);
  const start = context.currentTime + 0.025;
  [523.25, 659.25, 783.99, 1046.5].forEach((frequency, index) => {
    pluck(context, frequency, start + index * 0.14, 0.3, output, 'triangle', 0.65);
  });
  [523.25, 659.25, 783.99, 1046.5].forEach((frequency) => {
    pluck(context, frequency, start + 0.65, 0.7, output, 'triangle', 0.35);
  });
  closeTimer = window.setTimeout(() => {
    output.disconnect();
    if (kitchenTimer === null && audioContext === context) {
      void context.close();
      audioContext = null;
    }
    closeTimer = null;
  }, 1700);
}

function playKitchenBeat(context: AudioContext): void {
  if (kitchenGain === null || context.state === 'closed') return;
  const chordIndex = Math.floor(musicBeat / 6) % CHORDS.length;
  const beatInBar = musicBeat % 6;
  const chord = CHORDS[chordIndex]!;
  const at = context.currentTime + 0.025;

  if (beatInBar === 0 || beatInBar === 3) {
    pluck(context, chord.bass, at, 0.3, kitchenGain, 'sine', 0.72);
  }
  if (beatInBar % 2 === 0) {
    pluck(context, chord.notes[ARPEGGIO[beatInBar]!]!, at + 0.02, 0.22, kitchenGain, 'triangle', 0.7);
  } else {
    const noteIndex = (chordIndex * 3 + Math.floor(beatInBar / 2)) % MELODY.length;
    pluck(context, MELODY[noteIndex]!, at + 0.04, 0.25, kitchenGain, 'triangle', 0.56);
  }
  musicBeat += 1;
}

function pluck(
  context: AudioContext,
  frequency: number,
  at: number,
  duration: number,
  output: AudioNode,
  shape: OscillatorType,
  volume: number,
): void {
  const oscillator = context.createOscillator();
  const overtone = context.createOscillator();
  const envelope = context.createGain();
  const overtoneGain = context.createGain();
  oscillator.type = shape;
  oscillator.frequency.setValueAtTime(frequency, at);
  overtone.type = 'sine';
  overtone.frequency.setValueAtTime(frequency * 2.01, at);
  envelope.gain.setValueAtTime(0.0001, at);
  envelope.gain.exponentialRampToValueAtTime(volume * 0.28, at + 0.018);
  envelope.gain.exponentialRampToValueAtTime(0.0001, at + duration);
  overtoneGain.gain.setValueAtTime(volume * 0.075, at);
  oscillator.connect(envelope);
  overtone.connect(overtoneGain);
  envelope.connect(output);
  overtoneGain.connect(output);
  oscillator.start(at);
  overtone.start(at);
  oscillator.stop(at + duration + 0.03);
  overtone.stop(at + duration + 0.03);
}
