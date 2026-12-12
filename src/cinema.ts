let playbackId = 0;
let activeContext: AudioContext | null = null;
const activeOscillators = new Set<OscillatorNode>();

export async function playDailyStoryAudio(
  narration: string,
  onCaption: (caption: string | null) => void,
): Promise<void> {
  stopDailyStoryAudio();
  const currentPlayback = playbackId;

  try {
    activeContext = new AudioContext();
    await activeContext.resume();
    scheduleScore(activeContext);
  } catch {
    activeContext = null;
  }

  if (currentPlayback !== playbackId) return;
  onCaption(narration);
  await speakNarration(narration);

  if (currentPlayback === playbackId) onCaption(null);
}

export function stopDailyStoryAudio(): void {
  playbackId += 1;
  window.speechSynthesis?.cancel();

  for (const oscillator of activeOscillators) {
    try {
      oscillator.stop();
    } catch {
      // A scheduled note may have ended before it is stopped.
    }
  }
  activeOscillators.clear();

  if (activeContext !== null) {
    void activeContext.close();
    activeContext = null;
  }
}

function scheduleScore(context: AudioContext): void {
  const chords = [
    [261.63, 329.63, 392],
    [220, 261.63, 329.63],
    [174.61, 220, 261.63],
    [196, 246.94, 293.66],
    [261.63, 329.63, 392],
    [220, 261.63, 329.63],
    [196, 246.94, 293.66],
  ];
  const melody = [392, 440, 523.25, 440, 392, 329.63, 392, 523.25, 493.88, 440, 392, 329.63];
  const start = context.currentTime + 0.06;

  chords.forEach((chord, bar) => {
    chord.forEach((frequency, voice) => {
      const at = start + bar * 2.45 + voice * 0.07;
      scheduleNote(context, frequency, at, 2.25, voice === 0 ? 0.11 : 0.045, 'sine');
    });
  });

  melody.forEach((frequency, note) => {
    scheduleNote(context, frequency, start + note * 1.35 + 0.2, 0.9, 0.075, 'triangle');
  });
}

function scheduleNote(
  context: AudioContext,
  frequency: number,
  at: number,
  duration: number,
  volume: number,
  shape: OscillatorType,
): void {
  const oscillator = context.createOscillator();
  const envelope = context.createGain();
  oscillator.type = shape;
  oscillator.frequency.setValueAtTime(frequency, at);
  envelope.gain.setValueAtTime(0.0001, at);
  envelope.gain.exponentialRampToValueAtTime(volume, at + 0.16);
  envelope.gain.exponentialRampToValueAtTime(0.0001, at + duration);
  oscillator.connect(envelope);
  envelope.connect(context.destination);
  oscillator.start(at);
  oscillator.stop(at + duration + 0.04);
  activeOscillators.add(oscillator);
  oscillator.addEventListener('ended', () => activeOscillators.delete(oscillator), { once: true });
}

function speakNarration(narration: string): Promise<void> {
  if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
    return new Promise((resolve) => window.setTimeout(resolve, Math.max(2500, narration.length * 38)));
  }

  return new Promise((resolve) => {
    const utterance = new SpeechSynthesisUtterance(narration);
    utterance.lang = 'en-US';
    utterance.rate = 0.91;
    utterance.pitch = 1;
    utterance.onend = () => resolve();
    utterance.onerror = () => resolve();
    window.speechSynthesis.speak(utterance);
  });
}
