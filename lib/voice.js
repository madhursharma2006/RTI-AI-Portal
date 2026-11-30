/**
 * Pure helpers and browser session controller for Web Speech API voice input:
 * feature detection, transcript extraction, safe non-destructive text insertion,
 * user-facing error mapping, and start/stop/error/cleanup lifecycle handling.
 */

export function getSpeechRecognitionConstructor(win = typeof window !== 'undefined' ? window : undefined) {
  if (!win) return null;
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

export function isVoiceInputSupported(win = typeof window !== 'undefined' ? window : undefined) {
  if (!win) return false;
  if (win.isSecureContext === false) return false;
  return Boolean(getSpeechRecognitionConstructor(win));
}

/**
 * Append a spoken transcript fragment cleanly onto existing text without
 * overwriting or trimming away the user's prior formatting or paragraphs.
 */
export function appendSpeechTranscript(existingText = '', transcript = '') {
  const base = typeof existingText === 'string' ? existingText : '';
  const addition = typeof transcript === 'string' ? transcript.trim() : '';
  if (!addition) return base;
  if (!base.trim()) return addition;
  return /\s$/.test(base) ? `${base}${addition}` : `${base} ${addition}`;
}

/**
 * Extract final and interim transcripts starting at `event.resultIndex`.
 */
export function extractSpeechTranscript(event) {
  const results = event?.results;
  if (!results || typeof results.length !== 'number') {
    return { finalTranscript: '', interimTranscript: '' };
  }

  const startIdx = Math.max(0, Number.isInteger(event?.resultIndex) ? event.resultIndex : 0);
  const finalParts = [];
  const interimParts = [];

  for (let i = startIdx; i < results.length; i += 1) {
    const result = results[i];
    const transcript = result?.[0]?.transcript;
    if (typeof transcript !== 'string' || !transcript.trim()) continue;

    if (result.isFinal === false) {
      interimParts.push(transcript.trim());
    } else {
      finalParts.push(transcript.trim());
    }
  }

  return {
    finalTranscript: finalParts.join(' '),
    interimTranscript: interimParts.join(' '),
  };
}

/**
 * Translate Web Speech API / runtime errors into clear citizen-facing messages.
 */
export function mapSpeechErrorMessage(errorCodeOrErr) {
  const rawCode =
    typeof errorCodeOrErr === 'string'
      ? errorCodeOrErr
      : errorCodeOrErr?.error || errorCodeOrErr?.name || errorCodeOrErr?.message || '';
  const code = String(rawCode).trim().toLowerCase();

  switch (code) {
    case 'not-allowed':
    case 'notallowederror':
    case 'service-not-allowed':
    case 'securityerror':
      return 'Microphone permission was denied or blocked by your browser. Allow microphone access for this site or type your request below.';
    case 'audio-capture':
    case 'notfounderror':
    case 'notreadableerror':
      return 'No working microphone was detected. Please connect or enable a microphone and try again.';
    case 'no-speech':
      return 'No speech was detected. Speak clearly near your microphone and try again.';
    case 'network':
      return 'Voice recognition service is unavailable due to a network or browser speech-service restriction. You can type your request directly.';
    case 'language-not-supported':
      return 'Voice recognition is not available for this language in your browser.';
    case 'aborted':
      return '';
    default:
      return 'Unable to complete voice input. Please try again or type your request directly.';
  }
}

/**
 * Start a managed Web Speech recognition session synchronously within a user
 * gesture. Handles unsupported browsers, insecure origins, permission errors,
 * continuous/interim transcripts, idempotent stop/abort, and cleanup.
 */
export function startSpeechRecognitionSession({
  win = typeof window !== 'undefined' ? window : undefined,
  lang = 'en-IN',
  continuous = true,
  interimResults = true,
  onTranscript,
  onInterim,
  onError,
  onEnd,
} = {}) {
  if (!win || win.isSecureContext === false) {
    return { ok: false, error: 'Voice input requires a secure HTTPS connection.' };
  }

  const SR = getSpeechRecognitionConstructor(win);
  if (!SR) {
    return {
      ok: false,
      error: 'Voice input is not supported in this browser. Try Google Chrome, Microsoft Edge, or Safari, or type your request below.',
    };
  }

  let rec;
  try {
    rec = new SR();
  } catch (ctorErr) {
    return { ok: false, error: mapSpeechErrorMessage(ctorErr) };
  }

  let stopping = false;
  let ended = false;

  const finish = () => {
    if (ended) return;
    ended = true;
    onInterim?.('');
    onEnd?.();
  };

  rec.lang = lang;
  rec.continuous = continuous;
  rec.interimResults = interimResults;
  rec.maxAlternatives = 1;

  rec.onresult = (e) => {
    const { finalTranscript, interimTranscript } = extractSpeechTranscript(e);
    if (finalTranscript) onTranscript?.(finalTranscript);
    onInterim?.(interimTranscript);
  };

  rec.onerror = (e) => {
    const code = e?.error;
    if (!(stopping && code === 'aborted')) {
      const msg = mapSpeechErrorMessage(code);
      if (msg) onError?.(msg);
    }
    finish();
  };

  rec.onend = () => {
    finish();
  };

  try {
    rec.start();
  } catch (startErr) {
    ended = true;
    return { ok: false, error: mapSpeechErrorMessage(startErr) };
  }

  return {
    ok: true,
    stop() {
      stopping = true;
      try {
        rec.stop?.();
      } catch {}
      finish();
    },
    abort() {
      stopping = true;
      try {
        rec.abort?.();
      } catch {}
      finish();
    },
  };
}
