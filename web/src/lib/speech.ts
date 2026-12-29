const synth = () => (typeof window !== "undefined" && "speechSynthesis" in window ? window.speechSynthesis : null);

/** Reads aloud with the browser's own voice; nothing is sent anywhere. */
export function speak(text: string) {
  synth()?.speak(new SpeechSynthesisUtterance(text));
}

/** Stops what is being said and drops what was to follow. */
export const hush = () => synth()?.cancel();

/**
 * Says nothing. Browsers, and Safari most strictly, only let a page speak by
 * itself after it has spoken because of a click or key, and a sentence arrives
 * long after either. So call this from the handler of one.
 */
export function unlockSpeech() {
  const voice = synth();
  if (!voice) return;
  const nothing = new SpeechSynthesisUtterance(" ");
  nothing.volume = 0;
  voice.speak(nothing);
}

/** Does so at the next click or key, wherever it is. Returns a function that stops waiting. */
export function unlockSpeechLater(): () => void {
  const waiting = new AbortController();
  const unlock = () => {
    waiting.abort();
    unlockSpeech();
  };
  if (synth())
    for (const event of ["click", "keydown"])
      window.addEventListener(event, unlock, { capture: true, signal: waiting.signal });
  return () => waiting.abort();
}
