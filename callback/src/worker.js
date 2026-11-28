const phone = /^\+[1-9]\d{6,14}$/;
const encoder = new TextEncoder();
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

async function vapi(env, endpoint, payload) {
  const response = await fetch('https://api.vapi.ai' + endpoint, {
    method: payload ? 'POST' : 'GET',
    headers: {Authorization: 'Bearer ' + env.VAPI_API_KEY, 'Content-Type': 'application/json'},
    body: payload && JSON.stringify(payload),
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error('Provider request failed');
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
  return {
    status: call.status,
    endedReason: call.endedReason,
    summary: call.artifact?.summary ?? call.analysis?.summary ?? call.summary,
    transcript: call.artifact?.transcript ?? call.transcript,
  };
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
        provider: brief.provider,
        goal: brief.goal,
        tone: brief.tone,
        context: brief.selected.join('\n') || 'No personal context shared.',
      },
    },
  });
  return json({...callView(call), token: call.id + '.' + await signature(env, userId, call.id)}, 201);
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
    if (path === '/api/config' && request.method === 'GET') {
      return json({live: Boolean(userId) && isLive(env)});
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
        return json(callView(await vapi(env, '/call/' + id)));
      }
      return json({error: 'Page not found.'}, 404);
    } catch {
      return json({error: request.method === 'POST'
        ? 'Call start could not be confirmed. Check the Vapi dashboard before retrying.'
        : 'The call status is temporarily unavailable.'}, 502);
    }
  },
};
