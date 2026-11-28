const categories = [
  ['Telecom', /\b(?:mobile|telecom|internet|broadband|singtel|starhub|m1|gomo|circles)\b/i],
  ['Insurance', /\b(?:insurance|insurer)\b/i],
  ['Automotive', /\b(?:automotive|car lease|car loan)\b/i],
  ['Utilities', /\b(?:utilities|electricity|water bill|gas bill|sp group)\b/i],
];

const noServices = /^(?:(?:i (?:have|use) )?(?:no|none|nothing|no services|no subscriptions)|i (?:don['’]t|do not) (?:have|use) (?:any|anything)(?: (?:services|subscriptions))?|not sure|not yet)[.! ]*$/i;

export function identifySubscriptions(answer = '') {
  if (noServices.test(answer.trim())) return [];
  const items = answer
    .replace(/^\s*(?:i\s+(?:(?:currently|also)\s+)?(?:use|have|pay for|subscribe to|am subscribed to))\s+/i, '')
    .replace(/^(?:subscriptions? to)\s+/i, '')
    .split(/\s*(?:[,;\n]|\band\b|\bplus\b)\s*/i);
  const identified = new Map();
  for (const item of items) {
    const detail = item.trim().replace(/^[–—•\s]+|[.!?\s]+$/g, '');
    const name = detail.replace(/^(?:a|an|the)\s+/i, '')
      .replace(/\s+for\s+.+$/i, '').replace(/\s+(?:subscription|plan)$/i, '').trim();
    if (!name || noServices.test(name) || name.length > 100 || !/[\p{L}\p{N}]/u.test(name)) continue;
    const category = categories.find(([, pattern]) => pattern.test(detail))?.[0] ?? 'Subscription';
    const label = name[0].toUpperCase() + name.slice(1);
    identified.set(subscriptionKey(label), {
      name: label, category, number: '', notes: detail === name ? '' : detail,
    });
  }
  return [...identified.values()];
}

function subscriptionKey(name) {
  return name.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

export function mergeSubscriptions(existing, discovered) {
  const saved = new Set(existing.map(({name}) => subscriptionKey(name)));
  const providers = [...existing];
  for (const entry of discovered) {
    const key = subscriptionKey(entry.name);
    if (saved.has(key)) continue;
    saved.add(key);
    providers.push({...entry, id: crypto.randomUUID()});
  }
  return providers;
}

export const toneChoices = [
  ['auto', 'Suggest from task'],
  ['polite', 'Polite'],
  ['firm', 'Firm negotiation'],
  ['friendly', 'Friendly'],
  ['custom', 'Custom tone'],
];

export const voiceChoices = [
  ['default', 'Assistant default'],
  ['female', 'Female · Willow'],
  ['male', 'Male · Vesper'],
];

export function suggestedTone(goal) {
  const negotiation = /\b(?:negotiat\w*|discount\w*|cheaper|lower|reduce|reduc\w*|decreas\w*|price match|waive|waiver|retention)\b/i;
  return negotiation.test(goal) ? 'firm' : 'polite';
}

export function callTone(choice, profile = '', custom = '') {
  switch (choice) {
    case 'firm': return 'Firm, assertive, and respectful. Ask directly for a better offer and confirm all terms.';
    case 'friendly': return 'Warm, conversational, and concise.';
    case 'profile': return profile.slice(0, 180);
    case 'custom': return custom.trim().slice(0, 180);
    default: return 'Polite, patient, and concise.';
  }
}

export function voiceLabel(value) {
  return voiceChoices.find(([id]) => id === value)?.[1] ?? voiceChoices[0][1];
}

export function transcriptHighlights(transcript) {
  const outcomes = /\b(?:agreed|confirmed|offer\w*|can offer|available|eligible|cost|fee|price|discount|follow[ -]?up|contract|renew\w*|cancel\w*|no charge|cannot|can't|unable|per month)\b|[\$€£]\s*\d/i;
  const turns = transcript.split(/\n+/).map((line) => line.trim()).filter(Boolean);
  const representative = turns.filter((line) => /^(?:provider|rep(?:resentative)?|support|customer service|staff)(?:\s*\([^)]*\))?\s*:/i.test(line));
  const evidence = representative.length ? representative : turns;
  const matched = evidence.filter((line) => outcomes.test(line));
  return (matched.length ? matched : evidence).slice(0, 3)
    .map((line) => '• ' + line.slice(0, 280))
    .join('\n');
}
