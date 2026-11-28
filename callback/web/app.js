import {openDemoVault, openVault, readVault, writeVault} from './vault.js';
import {createInterviewSpeech} from './speech.js';
import {
  callTone, identifySubscriptions, mergeSubscriptions, suggestedTone,
  toneChoices, transcriptHighlights, voiceChoices, voiceLabel,
} from './workflow.js';

const screen = document.querySelector('#screen');
const nav = document.querySelector('#nav');
const lock = document.querySelector('#lock');
const notice = document.querySelector('#notice');
const fields = [
  ['services', 'Subscriptions', 'What services or subscriptions would you like me to know about? List their names, like Netflix, Spotify, and your mobile provider.'],
  ['name', 'Preferred name', 'What would you like me to call you?'],
  ['work', 'Work', 'What should I know about your work or the best times to call you?'],
  ['vehicle', 'Vehicle', 'Do you drive a car? If so, what kind?'],
  ['telecom', 'Telecom', 'Who do you use for mobile or internet service?'],
  ['family', 'Family', 'Is there anything about your household that would help on a call?'],
  ['relationships', 'Relationships', 'Are there any preferences or arrangements you’d like me to keep in mind?'],
  ['tone', 'Default voice tone', 'Last one. How would you like me to sound when I call on your behalf?'],
];
const categories = ['Telecom', 'Subscription', 'Insurance', 'Automotive', 'Utilities', 'Work', 'Other'];
const phonePattern = /^\+[1-9]\d{6,14}$/;
let vault;
let page = 'overview';
let noticeTimer;
let writes = Promise.resolve();
let activePolls = new Set();
let hostedRecordings = [];
let live = false;
let telegram = false;
let telegramTranscript = true;
let stopInterview;
const sampleProvider = {
  name: 'Harbor Mobile', category: 'Telecom', number: '',
  notes: 'Mobile plan renews next month. Ask about a lower-cost plan with at least 30 GB.',
};
const sampleSubscriptions = [
  sampleProvider,
  {name: 'Streamline Video', category: 'Subscription', number: '', notes: 'Streaming plan'},
  {name: 'City Energy', category: 'Utilities', number: '', notes: ''},
];

function showNotice(message) {
  clearTimeout(noticeTimer);
  notice.textContent = message;
  notice.hidden = false;
  noticeTimer = setTimeout(() => { notice.hidden = true; }, 5000);
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(label, action, primary = false) {
  const node = element('button', label, primary ? 'primary' : '');
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}

function field(label, node) {
  const wrapper = element('label', label);
  wrapper.append(node);
  return wrapper;
}

function input(name, value = '', options = {}) {
  const node = element(options.multiline ? 'textarea' : 'input');
  node.name = name;
  node.value = value;
  node.maxLength = options.maxLength ?? 400;
  node.required = options.required ?? false;
  if (options.placeholder) node.placeholder = options.placeholder;
  if (options.type) node.type = options.type;
  return node;
}

function select(name, choices, selected) {
  const node = element('select');
  node.name = name;
  for (const [value, label] of choices) node.add(new Option(label, value, false, value === selected));
  return node;
}

function values(form) {
  return Object.fromEntries(Array.from(new FormData(form), ([name, value]) => [name, value.trim()]));
}

function save() {
  const snapshot = {...vault, data: structuredClone(vault.data)};
  const pending = writes.then(() => writeVault(snapshot));
  writes = pending.catch(() => {});
  return pending;
}

function submit(form, label, action) {
  const control = element('button', label, 'primary');
  control.type = 'submit';
  form.append(control);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    control.disabled = true;
    try {
      await action(values(form));
    } catch (error) {
      showNotice(error.message);
    } finally {
      control.disabled = false;
    }
  });
  return control;
}

function heading(title, description) {
  screen.append(element('h1', title), element('p', description, 'lead'));
}

function card(title, content) {
  const node = element('section', '', 'card');
  node.append(element('h2', title), element('p', content, 'muted'));
  return node;
}

function dialog(title) {
  const node = element('dialog');
  node.append(element('h2', title), button('Close', () => node.close()));
  node.lastChild.className = 'close';
  node.addEventListener('close', () => node.remove());
  document.body.append(node);
  return node;
}

function gate(personal = false) {
  const saved = personal ? readVault() : null;
  const fragment = document.querySelector('#access').content.cloneNode(true);
  fragment.querySelector('h1').textContent = personal ? 'Personal vault' : 'Open the Callback demo';
  fragment.querySelector('.lead').textContent = personal
    ? 'Use your own password for personal context, providers, and call history.'
    : 'Enter anything or leave it blank to open the demo. Use sample details.';
  const form = fragment.querySelector('form');
  const password = form.elements.password;
  if (personal) {
    password.autocomplete = saved ? 'current-password' : 'new-password';
    if (!saved) {
      password.minLength = 12;
      password.placeholder = 'At least 12 characters';
    }
  } else {
    password.required = false;
    password.autocomplete = 'off';
  }
  form.querySelector('button').remove();
  submit(form, personal ? (saved ? 'Unlock personal vault' : 'Create personal vault') : 'Open demo', async () => {
    let unlocked;
    if (personal) {
      try {
        unlocked = await openVault(password.value, saved);
      } catch {
        throw new Error('Could not unlock the personal vault. Check your password.');
      }
      if (!saved) await writeVault(unlocked);
    } else {
      unlocked = await openDemoVault();
    }
    if (!form.isConnected) return;
    unlocked.demo = !personal;
    vault = unlocked;
    page = vault.data.onboarded ? 'overview' : 'context';
    render();
    loadRecordings(unlocked);
    for (const call of vault.data.calls) {
      if (call.token && call.status !== 'ended') poll(call.id, vault);
    }
  });
  const switchGate = button(personal ? 'Back to demo' : 'Use a personal vault', () => {
    screen.replaceChildren();
    gate(!personal);
  });
  form.append(switchGate);
  fragment.querySelector('.access-note').textContent = personal
    ? 'Your encrypted vault stays in this browser. Keep your password somewhere safe.'
    : 'Demo data stays in this browser and opens without a password.';
  screen.append(fragment);
}

function overview() {
  const hero = element('section', '', 'hero');
  hero.append(
    element('h1', 'Your subscriptions'),
    element('p', 'Keep your providers, hotlines, and call results in one place.', 'lead'),
    element('p', live ? 'Live dialing enabled' : 'Simulation mode', 'mode'),
  );
  if (telegram) {
    hero.append(element('p', telegramTranscript
      ? 'Telegram auto-delivery on · summaries and transcripts'
      : 'Telegram auto-delivery on · summaries', 'mode'));
  }
  const actions = element('div', '', 'actions');
  actions.append(
    button('Add subscription', () => providerEditor(), true),
    button('Add by voice', () => navigate('context')),
  );
  screen.append(hero, actions, providerList());
  const recent = element('section', '', 'stack');
  const head = element('div', '', 'row');
  const callActions = element('div', '', 'actions');
  callActions.append(button('Import transcript', () => importTranscript()), button('Call history', () => navigate('calls')));
  head.append(element('h2', 'Recent call'), callActions);
  recent.append(head);
  const latest = allCalls()[0];
  if (latest) recent.append(callCard(latest));
  else recent.append(card('No calls yet', 'Call summaries and transcripts will appear here.'));
  screen.append(recent);
}

function context() {
  const owner = vault;
  const onboarding = !owner.data.onboarded;
  const original = {...owner.data.context};
  const draft = {...original};
  const speech = createInterviewSpeech();
  stopInterview = () => {
    speechView?.clear();
    speech.cancel();
  };

  heading('Life context', 'Answer one question at a time. You can skip any question and choose what to share on each call.');
  const panel = element('section', '', 'card stack interview');
  const entry = element('div', '', 'actions');
  screen.append(panel, entry);
  let step = 0;
  let voice = false;
  let editingReview = false;
  let microphone = 'off';
  let micMessage = 'Microphone off';
  let speechView;

  const speechEvents = {
    onState(state, message) {
      microphone = state;
      micMessage = message;
      speechView?.update();
    },
    onAnswer(transcript) {
      speechView?.transcribe(transcript);
    },
    onActivity() {
      speechView?.waitForPause();
    },
  };

  function agentBubble(message) {
    const row = element('div', '', 'agent-turn');
    const bubble = element('div', '', 'agent-mascot');
    const image = element('img');
    image.src = '/mic-mascot.png';
    image.alt = '';
    image.width = image.height = 68;
    bubble.append(image);
    const messageBubble = element('div', '', 'agent-message');
    const title = element('h2', message);
    title.tabIndex = -1;
    messageBubble.append(element('p', 'Callback', 'agent-name'), title);
    row.append(bubble, messageBubble);
    return {row, bubble, title};
  }

  async function finish(context, addSample = false) {
    const previous = owner.data;
    owner.data = {
      ...previous,
      context: {...context},
      onboarded: true,
      providers: mergeSubscriptions(previous.providers, addSample
        ? sampleSubscriptions : identifySubscriptions(context.services)),
    };
    try {
      await save();
    } catch (error) {
      owner.data = previous;
      throw error;
    }
    if (vault === owner && panel.isConnected) {
      navigate('overview');
      showNotice('Context and subscriptions saved.');
    }
  }

  function entryAction(label, action, primary = false) {
    const control = button(label, async () => {
      for (const item of entry.querySelectorAll('button')) item.disabled = true;
      try {
        await action();
      } catch (error) {
        showNotice(error.message);
        for (const item of entry.querySelectorAll('button')) item.disabled = false;
      }
    }, primary);
    entry.append(control);
  }

  function voiceTurn(bubble, message, onReply, useText) {
    const audio = element('section', '', 'interview-compose voice-turn');
    const toolbar = element('div', '', 'actions interview-toolbar');
    const status = element('p', '', 'muted mic-status');
    status.setAttribute('role', 'status');
    const caption = element('p', '', 'voice-caption');
    caption.hidden = true;
    let heard = '';
    let timer;

    function clear() {
      clearTimeout(timer);
      heard = '';
      caption.hidden = true;
    }

    function repeat(text = message) {
      clear();
      speech.speak(text);
    }

    const mic = button('Turn on mic', () => {
      clear();
      speech.setMicrophone(microphone === 'off', speechEvents);
    });
    toolbar.append(mic);
    if (speech.canSpeak) toolbar.append(button('Replay', () => repeat()));
    if (useText) toolbar.append(button('Use text instead', useText));

    function waitForPause() {
      clearTimeout(timer);
      if (!heard) return;
      timer = setTimeout(() => {
        const reply = heard;
        clear();
        onReply(reply, repeat);
      }, 1500);
    }

    speechView = {
      clear,
      waitForPause,
      update() {
        bubble.dataset.mic = microphone;
        mic.textContent = microphone === 'off' ? 'Turn on mic' : 'Mute mic';
        mic.setAttribute('aria-pressed', String(microphone !== 'off'));
        status.textContent = micMessage;
        status.dataset.listening = String(microphone === 'on');
        if (microphone === 'off') clear();
      },
      transcribe(text) {
        heard = [heard, text].filter(Boolean).join(' ').slice(0, 800);
        caption.textContent = heard;
        caption.hidden = false;
        waitForPause();
      },
    };
    audio.append(status, caption, toolbar);
    speechView.update();
    return audio;
  }

  function useKeyboard(show) {
    speechView?.clear();
    speechView = undefined;
    speech.cancel();
    microphone = 'off';
    micMessage = 'Microphone off';
    voice = false;
    show();
  }

  function words(text) {
    return text.toLowerCase().replace(/[^a-z0-9 ]/g, '').trim().replace(/ +/g, ' ');
  }

  function question(acknowledgment = '') {
    speechView?.clear();
    const [key, label, prompt] = fields[step];
    const message = acknowledgment ? acknowledgment + ' ' + prompt : prompt;
    const {row, bubble, title} = agentBubble(message);
    const maxLength = key === 'tone' ? 180 : 400;

    function next(reply, skipped = false) {
      const detail = key === 'name'
        ? reply.replace(/^(?:hi|hello|hey)[,.! ]+/i, '')
          .replace(/^(?:i(?:['’]m| am)|my name is|call me)\s+/i, '')
          .replace(/[,.! ]+(?:it['’]s )?nice to meet you(?: too)?[.! ]*$/i, '')
          .replace(/[.!?]+$/, '').trim()
        : reply;
      draft[key] = skipped ? original[key] ?? '' : detail.slice(0, maxLength);
      if (editingReview || step === fields.length - 1) {
        review();
        return;
      }
      step++;
      const acknowledgment = skipped ? 'No problem.' : ['Thanks!', 'Got it.', 'Thanks for sharing.'][step % 3];
      if (key === 'services' && !skipped && identifySubscriptions(detail).length) {
        question('Got it. We can add a little more context, or say “review answers” when you’re ready.');
        return;
      }
      question(!skipped && key === 'name' && detail && detail.length <= 40
        ? 'Nice to meet you, ' + detail + '.' : acknowledgment);
    }

    function previous() {
      if (editingReview) review();
      else if (step > 0) {
        step--;
        question('Sure, let’s go back.');
      }
    }

    let controls;
    if (voice) {
      controls = voiceTurn(bubble, message, (reply, repeat) => {
        const command = words(reply);
        if (['skip', 'skip this', 'skip question', 'skip this question', 'next question'].includes(command)) next('', true);
        else if (['repeat', 'repeat that', 'repeat the question', 'say that again'].includes(command)) repeat();
        else if (['review answers', 'finish interview', 'go to dashboard'].includes(command)) review();
        else if (command === 'go back' && (step > 0 || editingReview)) previous();
        else if (command === 'go back') repeat('We’re on the first question. ' + prompt);
        else next(reply);
      }, () => useKeyboard(question));
      const help = element('p', 'Reply out loud. You can also say “skip” or “repeat.”', 'muted');
      controls.prepend(help);
      controls.lastChild.append(button('Skip', () => next('', true)));
      if (step > 0 || editingReview) controls.lastChild.append(button('Back', previous));
      if (step > 0 && !editingReview) controls.lastChild.append(button('Review answers', review));
    } else {
      controls = element('form', '', 'interview-compose');
      const answer = input(key, draft[key], {multiline: true, maxLength, placeholder: 'Type your reply…'});
      controls.append(field(label, answer), button('Skip', () => next('', true)));
      if (step > 0 || editingReview) controls.append(button('Back', previous));
      if (step > 0 && !editingReview && step < fields.length - 1) controls.append(button('Review answers', review));
      submit(controls, editingReview || step === fields.length - 1 ? 'Review answers' : 'Send reply', async () => {
        next(answer.value.trim());
      });
    }

    panel.replaceChildren(element('p', `Question ${step + 1} of ${fields.length}`, 'muted'), row, controls);
    entry.hidden = true;
    title.focus();
    if (voice) speech.speak(message);
  }

  function review() {
    speechView?.clear();
    editingReview = false;
    const message = voice
      ? 'Thanks for sharing! Say “save my answers” when you’re ready, or say “change” followed by a topic, like “change my name.”'
      : 'Thanks for sharing! Check your answers before I save them.';
    const {row: reviewTurn, bubble, title} = agentBubble(message);
    const summary = element('div', '', 'interview-summary');
    let saving = false;

    function editAnswer(index) {
      if (saving) return;
      step = index;
      editingReview = true;
      question('Sure, let’s update that.');
    }

    async function saveAnswers() {
      if (saving) return;
      saving = true;
      speechView?.clear();
      if (voice) speech.setMicrophone(false, speechEvents);
      try {
        await finish(draft);
      } catch (error) {
        showNotice(error.message);
        saving = false;
      }
    }

    fields.forEach(([key, label], index) => {
      const row = element('div', '', 'row');
      const text = element('div');
      text.append(element('h3', label), element('p', draft[key] || 'Skipped', 'muted'));
      if (key === 'services') {
        const detected = identifySubscriptions(draft.services).map(({name}) => name);
        if (detected.length) text.append(element('p', 'Add to dashboard · ' + detected.join(', '), 'muted'));
      }
      const edit = button('Edit', () => editAnswer(index));
      edit.setAttribute('aria-label', 'Edit ' + label.toLowerCase());
      row.append(text, edit);
      summary.append(row);
    });

    const form = element('form');
    submit(form, 'Save context', saveAnswers);
    const parts = [reviewTurn];
    if (voice) {
      parts.push(voiceTurn(bubble, message, (reply, repeat) => {
        const command = words(reply);
        if (['save', 'save my answers', 'save my answers please', 'save answers', 'save context'].includes(command)) {
          void saveAnswers();
          return;
        }
        const topic = /^(?:change|edit|update) (?:my |the )?(.+)$/.exec(command)?.[1];
        const aliases = {car: 'vehicle', phone: 'telecom', 'phone provider': 'telecom', subscriptions: 'services', 'voice tone': 'tone'};
        const index = fields.findIndex(([key, label]) => key === topic || key === aliases[topic] || words(label) === topic);
        if (index >= 0) editAnswer(index);
        else repeat('Say “save my answers,” or tell me which topic to change.');
      }, () => useKeyboard(review)));
    }
    panel.replaceChildren(...parts, summary, form);
    title.focus();
    if (voice) speech.speak(message);
  }

  const intro = agentBubble('Hi, I’m Callback. Let’s start with the subscriptions and services you use.');
  panel.append(
    intro.row,
    element('p', speech.canListen
      ? 'Talk naturally. I’ll move on when you pause and ask before saving. Your browser may use its speech service to transcribe your replies.'
      : 'Voice input is unavailable in this browser. You can type your answers.', 'muted'),
  );
  if (speech.canListen) entryAction('Start conversation', () => {
    voice = true;
    question();
    speech.setMicrophone(true, speechEvents);
  }, true);
  entryAction(speech.canListen ? 'Use text instead' : 'Start text interview', () => question(), !speech.canListen);
  if (onboarding) {
    entryAction('Skip for now', () => finish(original));
    entryAction('Load sample profile', () => finish({
      name: 'Alex', work: 'Usually available after 5 p.m.', vehicle: '2021 Toyota Corolla',
      telecom: 'Harbor Mobile', services: 'Harbor Mobile, Streamline Video, and City Energy',
      family: 'Two lines on the same plan', tone: 'Friendly, firm, and brief',
    }, true));
  }
}

function providerEditor(provider = {}) {
  const popup = dialog(provider.id ? 'Edit subscription' : 'Add subscription');
  const form = element('form');
  const number = input('number', provider.number, {type: 'tel', placeholder: '+65…', maxLength: 16});
  number.addEventListener('input', () => number.setCustomValidity(''));
  form.append(
    field('Provider or subscription', input('name', provider.name, {required: true, maxLength: 100})),
    field('Category', select('category', categories.map((item) => [item, item]), provider.category)),
    field('Customer service hotline', number),
    field('Default call tone', select('tone', toneChoices.filter(([key]) => key !== 'custom'), provider.tone ?? 'auto')),
    field('Default call voice', select('voice', voiceChoices, provider.voice ?? 'default')),
    field('Plan or service notes (optional)', input('notes', provider.notes, {
      multiline: true, placeholder: 'Plan name, renewal date, or details useful on a call.',
    })),
  );
  submit(form, 'Save subscription', async (details) => {
    if (details.number && !phonePattern.test(details.number)) {
      number.setCustomValidity('Enter an international number starting with + and a country code.');
      number.reportValidity();
      return;
    }
    const entry = {...details, id: provider.id ?? crypto.randomUUID()};
    vault.data.providers = provider.id
      ? vault.data.providers.map((item) => item.id === entry.id ? entry : item)
      : [...vault.data.providers, entry];
    await save();
    popup.close();
    navigate(page);
  });
  if (provider.id) {
    const remove = button('Delete provider', async () => {
      try {
        vault.data.providers = vault.data.providers.filter(({id}) => id !== provider.id);
        await save();
        popup.close();
        render();
      } catch (error) {
        showNotice(error.message);
      }
    });
    form.append(remove);
  }
  popup.append(form);
  popup.showModal();
}

function providerList() {
  const list = element('div', '', 'grid stack subscription-grid');
  for (const provider of vault.data.providers) {
    const node = card(provider.name, provider.category);
    node.append(element('p', provider.number ? 'Hotline · ' + provider.number : 'Hotline not added', 'hotline'));
    if (provider.notes) node.append(element('p', provider.notes, 'muted'));
    const actions = element('div', '', 'actions');
    actions.append(
      button(provider.number ? 'Edit hotline and defaults' : 'Add hotline', () => providerEditor(provider)),
      button('Prepare call', () => compose(provider.id), true),
    );
    node.append(actions);
    list.append(node);
  }
  if (!list.children.length) list.append(card('No subscriptions yet', 'Tell Callback which services you use or add one manually.'));
  return list;
}

function providers() {
  const head = element('div', '', 'section-head');
  const title = element('div');
  title.append(element('h1', 'Manage subscriptions'), element('p', 'Update customer-service hotlines and call defaults.', 'lead'));
  head.append(title, button('Add subscription', () => providerEditor(), true));
  screen.append(head, providerList());
}

async function api(path, options) {
  const response = await fetch(path, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'The call service is unavailable.');
  return data;
}

function compose(providerId = '') {
  const popup = dialog('Prepare a call');
  const form = element('form');
  const provider = select('provider', [['', 'One-time call'], ...vault.data.providers.map(({id, name}) => [id, name])], providerId);
  const number = input('number', '', {type: 'tel', placeholder: '+65…', maxLength: 16, required: live});
  const goalInput = input('goal', '', {
    required: true, multiline: true, maxLength: 500,
    placeholder: 'For example, negotiate a lower monthly bill.',
  });
  const profileTone = vault.data.context.tone ?? '';
  const tone = select('tone', profileTone ? [...toneChoices, ['profile', 'Saved tone preference']] : toneChoices, 'auto');
  const customTone = input('customTone', '', {placeholder: 'For example, calm and direct', maxLength: 180});
  const customToneField = field('Describe the tone', customTone);
  const toneHint = element('p', '', 'muted');
  const voice = select('voice', voiceChoices, 'default');

  function updateTone() {
    const suggestion = suggestedTone(goalInput.value);
    const label = toneChoices.find(([value]) => value === suggestion)[1].toLowerCase();
    tone.options[0].textContent = 'Suggested · ' + label;
    toneHint.textContent = tone.value === 'auto' ? callTone(suggestion, profileTone) : '';
    toneHint.hidden = tone.value !== 'auto';
    customToneField.hidden = tone.value !== 'custom';
    customTone.required = tone.value === 'custom';
  }
  goalInput.addEventListener('input', updateTone);
  tone.addEventListener('change', updateTone);
  const checks = element('fieldset');
  checks.append(element('legend', 'Details the agent can use'));
  const providerLabel = element('label', '', 'check');
  const providerNotes = element('input');
  providerNotes.type = 'checkbox';
  providerNotes.name = 'shareNotes';
  const noteText = element('span');
  providerLabel.append(providerNotes, noteText);
  checks.append(providerLabel);

  function changeProvider() {
    const entry = vault.data.providers.find(({id}) => id === provider.value);
    number.value = entry?.number ?? '';
    tone.value = entry?.tone ?? 'auto';
    voice.value = entry?.voice ?? 'default';
    updateTone();
    providerNotes.checked = false;
    providerLabel.hidden = !entry?.notes;
    noteText.textContent = entry?.notes ? 'Service notes • ' + entry.notes : '';
  }
  changeProvider();
  provider.addEventListener('change', changeProvider);
  let availableDetails = 0;
  for (const [key, label] of fields) {
    const value = vault.data.context[key];
    if (!value || key === 'tone') continue;
    availableDetails++;
    const wrapper = element('label', '', 'check');
    const check = element('input');
    check.type = 'checkbox';
    check.name = 'share-' + key;
    wrapper.append(check, element('span', label + ' • ' + value));
    checks.append(wrapper);
  }
  if (!availableDetails) checks.append(element('p', 'Add details in Life context to reuse them on calls.', 'muted'));
  form.append(
    field('Provider', provider),
    field(live ? 'Number to call' : 'Number to call (optional in simulation)', number),
    field('What should the agent ask or do?', goalInput),
    field('Tone for this call', tone),
    toneHint,
    customToneField,
    field('Voice for this call', voice),
    checks,
  );
  submit(form, 'Review brief', async ({goal, number, tone, customTone, voice}) => {
    if (!goal) throw new Error('Add a goal for the call.');
    if (number && !phonePattern.test(number)) throw new Error('Enter a phone number in international format, such as +65 followed by the local number.');
    const entry = vault.data.providers.find(({id}) => id === provider.value);
    const selected = fields
      .filter(([key]) => form.elements.namedItem('share-' + key)?.checked)
      .map(([key, label]) => label + ': ' + vault.data.context[key]);
    if (providerNotes.checked && entry?.notes) selected.push('Service notes: ' + entry.notes);
    const chosenTone = callTone(tone === 'auto' ? suggestedTone(goal) : tone, profileTone, customTone);
    if (!chosenTone) throw new Error('Describe the tone you’d like for this call.');
    review(popup, {provider: entry?.name ?? 'One-time call', number, goal, tone: chosenTone, voice, selected});
  });
  popup.append(form);
  popup.showModal();
}

function review(popup, brief) {
  const form = popup.querySelector('form');
  form.hidden = true;
  const view = element('section', '', 'stack');
  view.append(
    element('h3', live ? 'Review before dialing' : 'Review simulated call'),
    element('pre', [
      brief.provider + (brief.number ? ' · ' + brief.number : ''),
      'Goal: ' + brief.goal,
      'Tone: ' + brief.tone,
      'Voice: ' + voiceLabel(brief.voice),
      '',
      ...(brief.selected.length ? brief.selected : ['No saved personal details selected.']),
    ].join('\n')),
  );
  const actions = element('div', '', 'actions');
  const sample = !live && brief.provider === sampleProvider.name && suggestedTone(brief.goal) === 'firm';
  if (!live && 'speechSynthesis' in window) {
    actions.append(button('Preview voice in browser', () => {
      speechSynthesis.cancel();
      const intro = new SpeechSynthesisUtterance('Hi, I’m an AI assistant calling on behalf of a customer. Here’s what I’m calling about. ' + brief.goal);
      intro.pitch = brief.voice === 'female' ? 1.15 : brief.voice === 'male' ? 0.85 : 1;
      intro.rate = brief.tone.startsWith('Firm') ? 1.03 : 0.94;
      speechSynthesis.speak(intro);
    }));
    popup.addEventListener('close', () => speechSynthesis.cancel(), {once: true});
  }
  let busy = false;
  popup.addEventListener('cancel', (event) => { if (busy) event.preventDefault(); });
  const start = button(live ? 'Place call' : 'Simulate call', async () => {
    start.disabled = true;
    busy = true;
    for (const control of popup.querySelectorAll('button')) control.disabled = true;
    lock.disabled = true;
    try {
      const record = {
        id: crypto.randomUUID(),
        created: new Date().toISOString(),
        ...brief,
        mode: live ? 'Live · Vapi' : 'Simulation',
        status: live ? 'starting' : 'ended',
        summary: live ? '' : sample
          ? 'Sample outcome: Harbor Mobile offered a S$25 monthly plan with 40 GB and no plan-change fee. The agent left the decision with you.'
          : 'Simulation complete. The reviewed brief was saved. No provider was contacted.',
        transcript: sample ? [
          'Agent: I’m calling on behalf of a customer to ask about a lower monthly bill.',
          'Support: We can offer S$25 per month for 40 GB, with no plan-change fee.',
          'Agent: Thank you. I’ll take the offer back to the customer before any change is made.',
        ].join('\n') : undefined,
      };
      const owner = vault;
      owner.data.calls.unshift(record);
      await save();
      if (live) {
        try {
          Object.assign(record, await api('/api/calls', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify(brief),
          }));
        } catch (error) {
          record.status = 'ended';
          record.summary = error.message;
        }
        if (vault !== owner) return;
        await save();
      }
      popup.close();
      navigate('calls');
      if (record.token && record.status !== 'ended') poll(record.id, owner);
    } catch (error) {
      showNotice(error.message);
    } finally {
      busy = false;
      for (const control of popup.querySelectorAll('button')) control.disabled = false;
      lock.disabled = false;
    }
  }, true);
  actions.append(start, button('Back to edit', () => { view.remove(); form.hidden = false; }));
  view.append(actions);
  popup.append(view);
  start.focus();
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function poll(id, owner) {
  const polls = activePolls;
  if (polls.has(id)) return;
  polls.add(id);
  const call = owner.data.calls.find((item) => item.id === id);
  try {
    for (let attempt = 0; attempt < 80 && vault === owner; attempt++) {
      await pause(3500);
      if (vault !== owner) return;
      const update = await api('/api/calls/' + encodeURIComponent(call.token));
      if (vault !== owner) return;
      Object.assign(call, update);
      await save();
      if (!document.querySelector('dialog[open]') && (page === 'calls' || page === 'overview')) render();
      if (call.status === 'ended' && ((call.transcript && call.summary && call.telegram !== 'awaiting-report') || attempt > 75)) return;
    }
  } catch (error) {
    if (vault === owner) showNotice('Could not refresh the call. Open call history to retry.');
  } finally {
    polls.delete(id);
  }
}

function allCalls() {
  return [...vault.data.calls, ...hostedRecordings].sort((left, right) => right.created.localeCompare(left.created));
}

async function loadRecordings(owner) {
  try {
    const records = await api('/api/recordings');
    if (owner !== vault) return;
    hostedRecordings = records;
    if ((page === 'calls' || page === 'overview') && !document.querySelector('dialog[open]')) render();
  } catch {
    if (owner === vault) showNotice('Could not load hosted call recordings.');
  }
}

function importTranscript() {
  const popup = dialog('Import a call transcript');
  const form = element('form');
  if (telegram) {
    form.append(element('p', telegramTranscript
      ? 'Importing automatically sends the highlights and transcript to your configured Telegram chat.'
      : 'Importing automatically sends the highlights to your configured Telegram chat.', 'muted'));
  }
  const choices = [...vault.data.providers.map(({id, name}) => [id, name]), ['', 'Other call']];
  form.append(
    field('Subscription', select('provider', choices)),
    field('Source', select('source', [['Manus Cue', 'Manus Cue recording'], ['External', 'Other external recording']])),
    field('Call goal (optional)', input('goal', '', {maxLength: 500})),
    field('Transcript', input('transcript', '', {required: true, multiline: true, maxLength: 24000,
      placeholder: 'Paste the transcript from the recording. Include speaker names if available.'})),
  );
  submit(form, 'Import and summarize', async ({provider, source, goal, transcript}) => {
    if (!transcript) throw new Error('Paste the transcript to import it.');
    const entry = vault.data.providers.find(({id}) => id === provider);
    const owner = vault;
    const record = {
      id: crypto.randomUUID(), created: new Date().toISOString(),
      provider: entry?.name ?? 'Other call', mode: 'Imported · ' + source, status: 'ended',
      goal, transcript, selected: [], summary: transcriptHighlights(transcript),
    };
    owner.data.calls.unshift(record);
    await save();
    if (telegram) {
      try {
        await api('/api/telegram/imported', {
          method: 'POST', headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({id: record.id, source, provider: record.provider, summary: record.summary, transcript}),
        });
        record.telegram = 'sent';
      } catch {
        record.telegram = 'failed';
      }
      if (owner !== vault) return;
      await save();
    }
    popup.close();
    navigate('calls');
  });
  popup.append(form);
  popup.showModal();
}

function callCard(call) {
  const when = new Date(call.created).toLocaleString();
  const node = card(call.provider, [call.mode, when, call.status].join(' · '));
  const delivery = {
    sent: 'Sent to Telegram',
    'awaiting-report': 'Telegram delivery pending',
    failed: 'Saved here · Telegram delivery failed',
    unavailable: 'Telegram delivery could not be registered',
  }[call.telegram];
  if (delivery) node.append(element('p', delivery, 'muted'));
  if (call.goal) node.append(element('p', call.goal));
  const summary = call.summary || (call.transcript ? transcriptHighlights(call.transcript) : '');
  if (summary) {
    const label = call.mode.startsWith('Imported') || !call.summary ? 'Transcript highlights' : 'Summary';
    node.append(element('h3', label), element('p', summary));
  } else if (call.endedReason) {
    node.append(element('p', 'Call ended · ' + call.endedReason, 'muted'));
  }
  if (call.tone) {
    const details = element('details');
    details.append(element('summary', 'Call brief'), element('pre', [
      call.number, 'Tone: ' + call.tone, 'Voice: ' + voiceLabel(call.voice), ...(call.selected ?? []),
    ].filter(Boolean).join('\n')));
    node.append(details);
  }
  if (call.audioUrl) {
    const audio = element('audio', '', 'call-audio');
    audio.controls = true;
    audio.preload = 'none';
    audio.src = call.audioUrl;
    audio.setAttribute('aria-label', 'Listen to recording for ' + call.provider);
    node.append(audio);
  }
  if (call.transcript) {
    const transcript = element('details');
    transcript.append(element('summary', 'Transcript'), element('pre', call.transcript));
    node.append(transcript);
  }
  return node;
}

function calls() {
  const head = element('div', '', 'section-head');
  const title = element('div');
  title.append(element('h1', 'Call history'), element('p', 'Review briefs, summaries, and transcripts.', 'lead'));
  head.append(title, button('Import transcript', () => importTranscript(), true));
  screen.append(head);
  const list = element('div', '', 'stack');
  const records = allCalls();
  if (records.length) {
    for (const call of records) list.append(callCard(call));
  } else {
    list.append(card('No calls yet', 'Simulate a call or import a transcript to see it here.'));
  }
  screen.append(list);
}

function navigate(next) {
  page = next;
  render();
  if (page === 'calls') {
    for (const call of vault.data.calls) {
      if (call.token && (call.status !== 'ended' || !call.summary || !call.transcript || call.telegram === 'awaiting-report')) {
        poll(call.id, vault);
      }
    }
  }
}

function render() {
  stopInterview?.();
  stopInterview = undefined;
  screen.replaceChildren();
  nav.hidden = lock.hidden = !vault;
  if (!vault) {
    gate();
    return;
  }
  lock.textContent = vault.demo ? 'Exit demo' : 'Lock dashboard';
  for (const tab of nav.querySelectorAll('button')) {
    if (tab.dataset.page === page) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
  ({overview, providers, context, calls})[page]();
}

nav.addEventListener('click', (event) => {
  if (event.target.dataset.page) navigate(event.target.dataset.page);
});
lock.addEventListener('click', () => {
  for (const popup of document.querySelectorAll('dialog[open]')) popup.close();
  notice.hidden = true;
  activePolls = new Set();
  hostedRecordings = [];
  vault = undefined;
  render();
});
render();
api('/api/config').then((config) => {
  live = config.live;
  telegram = config.telegram;
  telegramTranscript = config.telegramTranscript;
  if (vault && page === 'overview' && !document.querySelector('dialog[open]')) render();
}).catch(() => {});
