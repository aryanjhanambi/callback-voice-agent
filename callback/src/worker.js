const phone = /^\+[1-9]\d{6,14}$/;
const encoder = new TextEncoder();
const recordingId = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const audioLimit = 18 * 1024 * 1024;
const vapiCallId = /^[a-zA-Z0-9_-]{1,100}$/;
const liveVoices = {female: 'willow', male: 'vesper'};
const securityHeaders = {
  'Content-Security-Policy': "default-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'Cache-Control': 'no-store',
};

function json(body, status = 200) {
  return Response.json(body, {status, headers: securityHeaders});
}

function destinations(env) {
  return (env.VAPI_ALLOWED_DESTINATIONS || '').split(',').map((number) => number.trim()).filter((number) => phone.test(number));
}

function isLive(env) {
  return Boolean(env.VAPI_API_KEY && env.VAPI_ASSISTANT_ID && env.VAPI_PHONE_NUMBER_ID && destinations(env).length);
}

function validBrief(brief) {
  function bounded(value, limit) {
    return typeof value === 'string' && value.length <= limit;
  }
  return brief && bounded(brief.provider, 100) && bounded(brief.goal, 500) &&
    brief.goal.trim() && bounded(brief.tone, 180) && phone.test(brief.number) &&
    (brief.voice === undefined || ['default', 'female', 'male'].includes(brief.voice)) &&
    Array.isArray(brief.selected) && brief.selected.length <= 8 &&
    brief.selected.every((value) => bounded(value, 440));
}

class VapiResponseError extends Error {
  constructor(status) {
    super('Vapi returned an unsuccessful response.');
    this.status = status;
  }
}

async function vapi(env, endpoint, payload) {
  const response = await fetch('https://api.vapi.ai' + endpoint, {
    method: payload ? 'POST' : 'GET',
    headers: {Authorization: 'Bearer ' + env.VAPI_API_KEY, 'Content-Type': 'application/json'},
    body: payload && JSON.stringify(payload),
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new VapiResponseError(response.status);
  return response.json();
}

async function signature(env, userId, callId) {
  const key = await crypto.subtle.importKey(
    'raw', encoder.encode(env.VAPI_API_KEY), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign', 'verify'],
  );
  const bytes = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(JSON.stringify([userId, callId]))));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function callView(call) {
  const outputs = Object.values(call.artifact?.structuredOutputs ?? {});
  const output = outputs.find((entry) => typeof entry?.name === 'string' && entry.name.toLowerCase() === 'call summary');
  const result = typeof output?.result === 'string' ? output.result : output?.result?.summary;
  return {
    status: call.status,
    endedReason: call.endedReason,
    summary: call.artifact?.summary || call.analysis?.summary || call.summary || result,
    transcript: call.artifact?.transcript ?? call.transcript,
  };
}

function telegramReady(env) {
  return Boolean(env.DB && /^\d+:[A-Za-z0-9_-]+$/.test(env.TELEGRAM_BOT_TOKEN ?? '') &&
    /^[1-9]\d{0,19}$/.test(env.TELEGRAM_CHAT_ID ?? ''));
}

function includeTranscript(env) {
  return env.TELEGRAM_INCLUDE_TRANSCRIPT !== 'false';
}

async function registerDelivery(env, id, source, provider) {
  await env.DB.prepare(
    'INSERT INTO telegram_deliveries (id, source, provider, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO NOTHING',
  ).bind(id, source, provider, Date.now()).run();
}

function findDelivery(env, id) {
  return env.DB.prepare('SELECT source, provider, state FROM telegram_deliveries WHERE id = ?').bind(id).first();
}

async function sendTelegram(env, delivery, result) {
  const title = `Callback · ${delivery.provider}\n${delivery.source}`;
  const transcript = typeof result.transcript === 'string' ? result.transcript.trim() : '';
  const summary = typeof result.summary === 'string' && result.summary.trim()
    ? result.summary.trim()
    : result.endedReason ? 'Call ended · ' + result.endedReason : 'Call finished. No summary was available.';
  const text = title + '\n\n' + summary;
  const attach = includeTranscript(env) && transcript;
  const body = attach ? new FormData() : JSON.stringify({
    chat_id: env.TELEGRAM_CHAT_ID, text: text.slice(0, 4000),
  });
  if (attach) {
    body.set('chat_id', env.TELEGRAM_CHAT_ID);
    body.set('caption', text.slice(0, 1000));
    body.set('document', new Blob([text, '\n\nTranscript\n', transcript], {type: 'text/plain'}), 'callback-transcript.txt');
  }
  const method = attach ? 'sendDocument' : 'sendMessage';
  const response = await fetch('https://api.telegram.org/bot' + env.TELEGRAM_BOT_TOKEN + '/' + method, {
    method: 'POST',
    headers: attach ? undefined : {'Content-Type': 'application/json'},
    body,
    signal: AbortSignal.timeout(8000),
    redirect: 'error',
  });
  if (!response.ok || !(await response.json()).ok) throw new Error('Telegram delivery failed.');
}

async function deliver(env, id, delivery, result) {
  if (delivery.state === 'sent') return json({status: 'sent'});
  const now = Date.now();
  const claim = await env.DB.prepare(
    "UPDATE telegram_deliveries SET state = 'sending', updated_at = ? WHERE id = ? AND (state = 'pending' OR (state = 'sending' AND updated_at < ?))",
  ).bind(now, id, now - 30000).run();
  if (!claim.meta.changes) return json({status: 'retry', error: 'Delivery is already in progress.'}, 503);
  try {
    await sendTelegram(env, delivery, result);
  } catch {
    await env.DB.prepare("UPDATE telegram_deliveries SET state = 'pending', updated_at = ? WHERE id = ?")
      .bind(Date.now(), id).run();
    return json({status: 'retry', error: 'Telegram delivery failed.'}, 502);
  }
  await env.DB.prepare("UPDATE telegram_deliveries SET state = 'sent', updated_at = ? WHERE id = ?")
    .bind(Date.now(), id).run();
  return json({status: 'sent'});
}

async function importedNotification(request, env, userId) {
  const raw = await request.text();
  if (raw.length > 60000) return json({error: 'Imported transcript is too long.'}, 413);
  let record;
  try {
    record = JSON.parse(raw);
  } catch {
    return json({error: 'Invalid transcript report.'}, 400);
  }
  if (!record || typeof record.id !== 'string' || !vapiCallId.test(record.id) || !['Manus Cue', 'External'].includes(record.source) ||
      typeof record.provider !== 'string' || !record.provider.trim() || record.provider.length > 100 ||
      typeof record.summary !== 'string' || record.summary.length > 4000 ||
      typeof record.transcript !== 'string' || !record.transcript.trim() || record.transcript.length > 24000) {
    return json({error: 'Invalid transcript report.'}, 400);
  }
  const id = 'import:' + userId + ':' + record.id;
  await registerDelivery(env, id, 'Imported · ' + record.source, record.provider);
  const delivery = await findDelivery(env, id);
  return deliver(env, id, delivery, record);
}

async function vapiNotification(request, env) {
  if (!telegramReady(env) || !isLive(env)) return json({error: 'Live delivery is not configured.'}, 503);
  let report;
  try {
    report = (await request.json())?.message;
  } catch {
    return json({error: 'Invalid call report.'}, 400);
  }
  const callId = report?.call?.id;
  if (report?.type !== 'end-of-call-report' || typeof callId !== 'string' || !vapiCallId.test(callId)) {
    return new Response(null, {status: 204});
  }
  const id = 'vapi:' + callId;
  const delivery = await findDelivery(env, id);
  if (!delivery) {
    const registered = report.call?.assistantOverrides?.variableValues?.callbackTelegram === 'enabled' ||
      report.artifact?.variableValues?.callbackTelegram === 'enabled';
    return registered
      ? json({status: 'retry', error: 'Call delivery registration is pending.'}, 503)
      : new Response(null, {status: 204});
  }
  if (delivery.state === 'sent') return json({status: 'sent'});

  // Fetch trusted call results from Vapi. The webhook is a completion signal,
  // and its summary/transcript cannot override the provider's stored artifacts.
  const result = callView(await vapi(env, '/call/' + encodeURIComponent(callId)));
  if (result.status !== 'ended') return json({status: 'retry', error: 'Call not finalized.'}, 503);
  return deliver(env, id, delivery, result);
}

async function listRecordings(env) {
  if (!env.BUCKET) return json([]);
  const page = await env.BUCKET.list({prefix: 'recordings/metadata/', limit: 50});
  const records = await Promise.all(page.objects.map(async ({key}) => {
    const object = await env.BUCKET.get(key);
    return object ? object.json() : null;
  }));
  return json(records.filter(Boolean));
}

async function importRecording(request, env) {
  if (!env.BUCKET) return json({error: 'Recording storage is not configured.'}, 503);
  if (Number(request.headers.get('Content-Length')) > audioLimit + 80000) {
    return json({error: 'MP3 is too large.'}, 413);
  }
  let form;
  try {
    form = await request.formData();
  } catch {
    return json({error: 'Invalid recording upload.'}, 400);
  }
  const id = form.get('id');
  const provider = form.get('provider');
  const goal = form.get('goal');
  const summary = form.get('summary');
  const transcript = form.get('transcript');
  const audio = form.get('audio');
  const bounded = (value, max) => typeof value === 'string' && value.trim() && value.length <= max;
  if (!bounded(id, 100) || !recordingId.test(id) || !bounded(provider, 100) || !bounded(goal, 500) ||
      !bounded(summary, 4000) || !bounded(transcript, 24000) ||
      !(audio instanceof File) || audio.type !== 'audio/mpeg' || audio.size === 0 || audio.size > audioLimit) {
    return json({error: 'Supply an MP3, provider, goal, summary, and transcript.'}, 400);
  }

  const audioKey = 'recordings/audio/' + id + '.mp3';
  const metadataKey = 'recordings/metadata/' + id + '.json';
  const existing = await env.BUCKET.get(metadataKey);
  if (!existing) {
    await env.BUCKET.put(audioKey, await audio.arrayBuffer(), {httpMetadata: {contentType: 'audio/mpeg'}});
  }
  const record = existing ? await existing.json() : {
    id: 'recording:' + id, provider, goal, summary, transcript,
    mode: 'Imported · External recording', status: 'ended',
    created: new Date().toISOString(), audioUrl: '/api/recordings/' + id + '/audio',
  };
  await env.BUCKET.put(metadataKey, JSON.stringify(record), {httpMetadata: {contentType: 'application/json'}});

  if (telegramReady(env) && record.telegram !== 'sent') {
    const deliveryId = 'recording:' + id;
    try {
      await registerDelivery(env, deliveryId, record.mode, record.provider);
      const result = await deliver(env, deliveryId, await findDelivery(env, deliveryId), record);
      record.telegram = result.ok ? 'sent' : 'failed';
    } catch {
      record.telegram = 'failed';
    }
    await env.BUCKET.put(metadataKey, JSON.stringify(record), {httpMetadata: {contentType: 'application/json'}});
  }
  return json({id: record.id, audioUrl: record.audioUrl, telegram: record.telegram ?? 'not-configured'}, existing ? 200 : 201);
}

function byteRange(value, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  return Number.isSafeInteger(start) && start <= end && start < size ? {start, end} : null;
}

async function recordingAudio(request, env, id) {
  const key = 'recordings/audio/' + id + '.mp3';
  const ranged = request.headers.get('Range');
  const object = await env.BUCKET?.head(key);
  if (!object) return json({error: 'Recording not found.'}, 404);
  const headers = {...securityHeaders, 'Content-Type': 'audio/mpeg', 'Accept-Ranges': 'bytes'};
  let options;
  if (ranged) {
    const range = byteRange(ranged, object.size);
    if (!range) return new Response(null, {status: 416, headers: {...headers, 'Content-Range': 'bytes */' + object.size}});
    const length = range.end - range.start + 1;
    options = {range: {offset: range.start, length}};
    headers['Content-Range'] = `bytes ${range.start}-${range.end}/${object.size}`;
    headers['Content-Length'] = String(length);
  } else {
    headers['Content-Length'] = String(object.size);
  }
  const body = request.method === 'HEAD' ? null : (await env.BUCKET.get(key, options))?.body;
  if (request.method !== 'HEAD' && !body) return json({error: 'Recording not found.'}, 404);
  return new Response(body, {status: ranged ? 206 : 200, headers});
}

async function startCall(request, env, userId) {
  let brief;
  try {
    const body = await request.text();
    if (body.length > 10000) return json({error: 'Call brief is too long.'}, 413);
    brief = JSON.parse(body);
  } catch {
    return json({error: 'Invalid call brief.'}, 400);
  }
  if (!validBrief(brief)) return json({error: 'Enter a valid phone number, goal, and tone.'}, 400);
  if (!destinations(env).includes(brief.number)) {
    return json({error: 'This demo can dial the test numbers configured by the site owner.'}, 403);
  }
  const call = await vapi(env, '/call', {
    assistantId: env.VAPI_ASSISTANT_ID,
    phoneNumberId: env.VAPI_PHONE_NUMBER_ID,
    customer: {number: brief.number},
    assistantOverrides: {
      ...(brief.voice && liveVoices[brief.voice]
        ? {voice: {provider: 'openai', voiceId: liveVoices[brief.voice]}}
        : {}),
      variableValues: {
        ...(telegramReady(env) ? {callbackTelegram: 'enabled'} : {}),
        provider: brief.provider,
        goal: brief.goal,
        tone: brief.tone,
        context: brief.selected.join('\n') || 'No personal context shared.',
      },
    },
  });
  if (typeof call?.id !== 'string' || !vapiCallId.test(call.id)) {
    return json({error: 'Vapi did not return a valid call reference. Check the Vapi dashboard before retrying.'}, 502);
  }
  let telegram;
  if (telegramReady(env)) {
    try {
      await registerDelivery(env, 'vapi:' + call.id, 'Live · Vapi', brief.provider);
      telegram = 'awaiting-report';
    } catch {
      telegram = 'unavailable';
    }
  }
  return json({...callView(call), telegram, token: call.id + '.' + await signature(env, userId, call.id)}, 201);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (request.method === 'GET' && assets.has(path)) {
      const [type, body] = assets.get(path);
      return new Response(body, {headers: {...securityHeaders, 'Content-Type': typeof body === 'string' ? type + '; charset=utf-8' : type}});
    }
    const userId = request.headers.get('oai-authenticated-user-id');
    if (path === '/api/recordings' && request.method === 'POST') {
      // Privileged imports use the service token consumed by private Sites
      // dispatch. Browser callers also have to pass the same-origin check.
      if (userId && request.headers.get('Origin') !== url.origin) return json({error: 'Invalid origin.'}, 403);
      try {
        return await importRecording(request, env);
      } catch {
        return json({error: 'Recording could not be saved.'}, 502);
      }
    }
    if (path === '/api/recordings' && request.method === 'GET') {
      if (!userId) return json({error: 'Sign in to see recordings.'}, 401);
      return listRecordings(env);
    }
    const recording = /^\/api\/recordings\/([a-z0-9-]{1,100})\/audio$/.exec(path);
    if (recording && ['GET', 'HEAD'].includes(request.method)) {
      if (!userId) return json({error: 'Sign in to play recordings.'}, 401);
      return recordingAudio(request, env, recording[1]);
    }
    if (path === '/api/config' && request.method === 'GET') {
      return json({
        live: Boolean(userId) && isLive(env),
        telegram: Boolean(userId) && telegramReady(env),
        telegramTranscript: includeTranscript(env),
      });
    }
    // Sites consumes the private service credential at dispatch. A Vapi hook
    // has no browser user ID, so the handler verifies the tracked call in Vapi.
    if (path === '/api/hooks/vapi/telegram' && request.method === 'POST') {
      try {
        return await vapiNotification(request, env);
      } catch {
        return json({status: 'retry', error: 'Call report could not be delivered.'}, 502);
      }
    }
    if (path === '/api/telegram/imported' && request.method === 'POST') {
      if (!userId) return json({error: 'Sign in to import a transcript.'}, 401);
      if (request.headers.get('Origin') !== url.origin) return json({error: 'Open Callback directly to import a transcript.'}, 403);
      if (!telegramReady(env)) return json({error: 'Telegram is not configured.'}, 503);
      try {
        return await importedNotification(request, env, userId);
      } catch {
        return json({status: 'retry', error: 'Transcript could not be delivered.'}, 502);
      }
    }
    if (!path.startsWith('/api/calls')) return json({error: 'Page not found.'}, 404);
    if (!userId) return json({error: 'Sign in to place or view live calls.'}, 401);
    if (!isLive(env)) return json({error: 'Live dialing is not configured.'}, 503);
    try {
      if (path === '/api/calls' && request.method === 'POST') {
        if (request.headers.get('Origin') !== url.origin) return json({error: 'Open Callback directly to place a call.'}, 403);
        return await startCall(request, env, userId);
      }
      const token = /^\/api\/calls\/([\w-]{1,100})\.([a-f0-9]{64})$/.exec(path);
      if (token && request.method === 'GET') {
        const [, id, proof] = token;
        if (await signature(env, userId, id) !== proof) return json({error: 'Call not found.'}, 404);
        const result = callView(await vapi(env, '/call/' + id));
        const delivery = telegramReady(env) ? await findDelivery(env, 'vapi:' + id).catch(() => null) : null;
        return json({...result, telegram: delivery?.state === 'sent' ? 'sent' : undefined});
      }
      return json({error: 'Page not found.'}, 404);
    } catch (error) {
      if (request.method === 'POST' && error instanceof VapiResponseError && error.status >= 400 && error.status < 500) {
        const message = error.status === 401 || error.status === 403
          ? 'Vapi rejected the configured credentials or permissions. Check the private API key, assistant, and phone number in Vapi.'
          : error.status === 429
            ? 'Vapi rate-limited the request. Wait a moment before trying again.'
            : 'Vapi declined the call request. Check the assistant, imported number, and destination settings.';
        return json({error: message}, error.status === 429 ? 429 : 502);
      }
      return json({error: request.method === 'POST'
        ? 'Call start could not be confirmed. Check the Vapi dashboard before retrying.'
        : 'The call status is temporarily unavailable.'}, 502);
    }
  },
};
