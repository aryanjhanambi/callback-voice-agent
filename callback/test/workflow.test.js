import assert from 'node:assert/strict';
import test from 'node:test';
import {callTone, identifySubscriptions, mergeSubscriptions, suggestedTone, transcriptHighlights} from '../web/workflow.js';
import worker from '../dist/server/index.js';

test('extracts subscriptions from an approved spoken list and preserves saved hotlines', () => {
  const entries = identifySubscriptions('I use Singtel for broadband, Netflix subscription, and Spotify.');
  assert.deepEqual(entries.map(({name, category}) => [name, category]), [
    ['Singtel', 'Telecom'], ['Netflix', 'Subscription'], ['Spotify', 'Subscription'],
  ]);
  assert.deepEqual(identifySubscriptions('I don’t have any subscriptions.'), []);
  const existing = {id: 'first', name: 'Singtel', number: '+6580000000', tone: 'friendly'};
  const merged = mergeSubscriptions([existing], entries);
  assert.equal(merged.length, 3);
  assert.equal(merged[0], existing);
  assert.equal(mergeSubscriptions(merged, entries).length, 3);
});

test('suggests a firm tone for price negotiations and allows a polite override', () => {
  assert.equal(suggestedTone('Negotiate a lower monthly bill'), 'firm');
  assert.equal(suggestedTone('Ask when my service renews'), 'polite');
  assert.match(callTone('firm'), /assertive, and respectful/);
  assert.match(callTone('polite'), /Polite/);
  assert.equal(callTone('custom', '', ' Calm and direct '), 'Calm and direct');
});

test('transcript highlights quote the representative rather than inventing an outcome', () => {
  const transcript = 'Agent: Can you offer $15?\nSupport: The lowest price is $25 per month.\nAgent: I will ask the customer.';
  assert.equal(transcriptHighlights(transcript), '• Support: The lowest price is $25 per month.');
});

test('Worker sends the chosen voice and approved brief to a mocked Vapi endpoint', async (t) => {
  const env = {
    VAPI_API_KEY: 'fixture-credential', VAPI_ASSISTANT_ID: 'assistant-fixture',
    VAPI_PHONE_NUMBER_ID: 'phone-fixture', VAPI_ALLOWED_DESTINATIONS: '+6580000000',
  };
  const origin = 'https://test.example';
  const headers = {'Origin': origin, 'Content-Type': 'application/json', 'oai-authenticated-user-id': 'fixture-user'};
  let sent;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (options.method === 'POST') {
      assert.equal(url, 'https://api.vapi.ai/call');
      sent = JSON.parse(options.body);
      return Response.json({id: 'test-call', status: 'queued'});
    }
    assert.equal(url, 'https://api.vapi.ai/call/test-call');
    return Response.json({status: 'ended', artifact: {summary: 'Offer received', transcript: 'Support: $25 monthly.'}});
  });
  const body = {
    number: '+6580000000', provider: 'Singtel', goal: 'Negotiate a cheaper plan',
    tone: callTone('firm'), voice: 'male', selected: ['Telecom: Existing mobile plan'],
  };
  const request = new Request(origin + '/api/calls', {method: 'POST', headers, body: JSON.stringify(body)});
  const response = await worker.fetch(request, env);
  assert.equal(response.status, 201);
  assert.deepEqual(sent.assistantOverrides.voice, {provider: 'openai', voiceId: 'vesper'});
  assert.deepEqual(sent.assistantOverrides.variableValues, {
    provider: body.provider, goal: body.goal, tone: body.tone, context: body.selected[0],
  });
  const {token} = await response.json();
  const path = origin + '/api/calls/' + token;
  const out = await worker.fetch(new Request(path, {headers}), env);
  assert.deepEqual(await out.json(), {status: 'ended', summary: 'Offer received', transcript: 'Support: $25 monthly.'});
  const invalid = await worker.fetch(new Request(path, {headers: {...headers, 'oai-authenticated-user-id': 'another-user'}}), env);
  assert.equal(invalid.status, 404);
});

test('Worker rejects invalid setup and reports upstream call rejection clearly', async (t) => {
  const env = {
    VAPI_API_KEY: 'fixture-credential', VAPI_ASSISTANT_ID: 'assistant-fixture',
    VAPI_PHONE_NUMBER_ID: 'phone-fixture', VAPI_ALLOWED_DESTINATIONS: '+6580000000',
  };
  const origin = 'https://test.example';
  const headers = {'Origin': origin, 'oai-authenticated-user-id': 'fixture-user'};
  const brief = {number: '+6580000000', provider: 'Singtel', goal: 'Ask about replacement', tone: 'Polite', selected: []};
  const call = (body, requestHeaders = headers) => new Request(origin + '/api/calls', {
    method: 'POST', headers: requestHeaders, body: JSON.stringify(body),
  });
  const upstream = t.mock.method(globalThis, 'fetch', async () => new Response('Provider detail', {status: 401}));
  assert.equal((await worker.fetch(call(brief), {})).status, 503);
  assert.equal((await worker.fetch(call(brief, {...headers, Origin: 'https://other.example'}), env)).status, 403);
  assert.equal((await worker.fetch(call({...brief, number: '+6580000001'}), env)).status, 403);
  assert.equal(upstream.mock.callCount(), 0);
  const rejected = await worker.fetch(call(brief), env);
  assert.equal(rejected.status, 502);
  assert.match((await rejected.json()).error, /rejected the configured credentials/);
  assert.equal(upstream.mock.callCount(), 1);
});
