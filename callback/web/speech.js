export function createInterviewSpeech(browser = window) {
  const Recognition = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
  const canSpeak = Boolean(browser.speechSynthesis && browser.SpeechSynthesisUtterance);
  const canListen = typeof Recognition === 'function';
  let enabled = false;
  let session;
  let utterance;
  let retry;
  let playbackTimeout;
  let shortSessions = 0;
  let handlers;

  function stopRecognition() {
    clearTimeout(retry);
    const active = session;
    session = undefined;
    active?.abort();
  }

  function stopSpeaking() {
    clearTimeout(playbackTimeout);
    if (!utterance) return;
    utterance = undefined;
    browser.speechSynthesis.cancel();
  }

  function fail(message) {
    enabled = false;
    stopRecognition();
    handlers.onState('off', message);
  }

  function startRecognition() {
    if (!enabled || session || utterance) return;
    const current = new Recognition();
    session = current;
    current.lang = document.documentElement.lang || 'en';
    current.interimResults = true;
    current.continuous = true;
    const startedAt = Date.now();
    let heard = false;

    current.onstart = () => {
      if (session === current) handlers.onState('on', 'Listening…');
    };
    current.onresult = ({results, resultIndex}) => {
      if (session !== current) return;
      const changed = Array.from(results).slice(resultIndex);
      if (changed.some((result) => !result.isFinal)) handlers.onActivity?.();
      const answer = changed
        .filter((result) => result.isFinal)
        .map((result) => result[0].transcript.trim())
        .filter(Boolean).join(' ');
      if (!answer) return;
      heard = true;
      handlers.onAnswer(answer);
    };
    current.onspeechstart = () => { if (session === current) handlers.onActivity?.(); };
    current.onerror = ({error}) => {
      if (session !== current || error === 'no-speech' || error === 'aborted') return;
      fail(({
        'not-allowed': 'Microphone access was blocked. Allow it in your browser or keep typing.',
        'audio-capture': 'No microphone was available. Connect one or keep typing.',
      })[error] ?? 'Voice recognition stopped. Try turning the mic on again or keep typing.');
    };
    current.onend = () => {
      if (session !== current) return;
      session = undefined;
      shortSessions = heard || Date.now() - startedAt > 2000 ? 0 : shortSessions + 1;
      if (shortSessions >= 3) {
        fail('The browser couldn’t keep the mic open. Try turning it on again or keep typing.');
        return;
      }
      handlers.onState('starting', 'Reconnecting microphone…');
      retry = setTimeout(startRecognition, 250);
    };

    try {
      if (session === current) handlers.onState('starting', 'Starting microphone…');
      current.start();
    } catch {
      fail('The browser couldn’t start the microphone. You can keep typing.');
    }
  }

  return {
    canSpeak,
    canListen,

    setMicrophone(on, callbacks) {
      handlers = callbacks;
      enabled = on && canListen;
      if (enabled) {
        shortSessions = 0;
        if (utterance) handlers.onState('starting', 'Mic will resume after the question.');
        else startRecognition();
      } else {
        stopRecognition();
        handlers.onState('off', 'Microphone off');
      }
    },

    speak(question) {
      if (!canSpeak) {
        stopRecognition();
        startRecognition();
        return;
      }
      stopSpeaking();
      stopRecognition();
      const current = new browser.SpeechSynthesisUtterance(question);
      utterance = current;
      current.lang = document.documentElement.lang || 'en';
      current.rate = 0.95;
      const finish = () => {
        if (utterance !== current) return;
        clearTimeout(playbackTimeout);
        utterance = undefined;
        startRecognition();
      };
      current.onend = current.onerror = finish;
      playbackTimeout = setTimeout(() => {
        stopSpeaking();
        startRecognition();
      }, 12000);
      if (enabled) handlers.onState('starting', 'Mic will resume after the question.');
      try {
        browser.speechSynthesis.speak(current);
      } catch {
        finish();
      }
    },

    cancel() {
      enabled = false;
      stopSpeaking();
      stopRecognition();
    },
  };
}
