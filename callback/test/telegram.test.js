import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import worker from '../dist/server/index.js';

function environment(t, options = {}) {
  const database = new DatabaseSync(':memory:');
  database.exec(readFileSync(new URL('../drizzle/0000_telegram_deliveries.sql', import.meta.url), 'utf8'));
  t.after(() => database.close());
  return {
    DB: {
      prepare(sql) {
        const statement = database.prepare(sql);
        return {
          bind(...parameters) {
            return {
              first: async () => statement.get(...parameters) ?? null,
              run: async () => ({meta: statement.run(...parameters)}),
            };
          },
        };
      },
    },
    TELEGRAM_BOT_TOKEN: '12345:telegram_fixture',
    TELEGRAM_CHAT_ID: '23456',
    VAPI_API_KEY: 'vapi-fixture',
    VAPI_ASSISTANT_ID: 'assistant-fixture',
    VAPI_PHONE_NUMBER_ID: 'number-fixture',
    VAPI_ALLOWED_DESTINATIONS: '+6580000000',
    ...options,
  };
}

const origin = 'https://callback.example';
const browserHeaders = {'Origin': origin, 'oai-authenticated-user-id': 'owner'};
const request = (path, body, headers = browserHeaders) => new Request(origin + path, {
  method: 'POST', headers, body: JSON.stringify(body),
});

test('a Vapi completion delivers a Telegram summary and attachment once with no browser identity', async (t) => {
  const env = environment(t);
  let messages = 0;
  const callback = {type: 'end-of-call-report', call: {id: 'call-fixture'}, artifact: {transcript: 'Untrusted payload'}};
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    switch (url) {
      case 'https://api.vapi.ai/call':
        return Response.json({id: 'call-fixture', status: 'queued'});
      case 'https://api.vapi.ai/call/call-fixture':
        return Response.json({status: 'ended', artifact: {
          transcript: 'Support: The plan is $25.',
          structuredOutputs: {result: {name: 'Call summary', result: {summary: 'The provider offered a $25 plan.'}}},
        }});
      case 'https://api.telegram.org/bot12345:telegram_fixture/sendDocument': {
        messages++;
        assert.equal(init.body.get('chat_id'), '23456');
        assert.match(init.body.get('caption'), /Callback · Harbor Mobile\nLive · Vapi\n\nThe provider offered a \$25 plan\./);
        assert.equal(init.body.get('document').name, 'callback-transcript.txt');
        const content = await init.body.get('document').text();
        assert.match(content, /Support: The plan is \$25/);
        assert.doesNotMatch(content, /Untrusted payload/);
        return Response.json({ok: true});
      }
      default:
        throw new Error('Unexpected outbound request');
    }
  });
  const hook = (message) => worker.fetch(request('/api/hooks/vapi/telegram', {message}, {}), env);
  assert.equal((await hook(callback)).status, 204);
  assert.equal(messages, 0);
  const started = await worker.fetch(request('/api/calls', {
    number: '+6580000000', provider: 'Harbor Mobile', goal: 'Ask about the plan', tone: 'Polite', selected: [],
  }), env);
  assert.equal(started.status, 201);
  assert.equal((await started.json()).telegram, 'awaiting-report');
  assert.equal((await hook(callback)).status, 200);
  assert.equal((await hook(callback)).status, 200);
  assert.equal(messages, 1);
});

test('an imported transcript is labeled, sent automatically, and retries an unsuccessful delivery', async (t) => {
  const env = environment(t, {TELEGRAM_INCLUDE_TRANSCRIPT: 'false'});
  let attempts = 0;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, 'https://api.telegram.org/bot12345:telegram_fixture/sendMessage');
    attempts++;
    const {chat_id, text} = JSON.parse(init.body);
    assert.equal(chat_id, '23456');
    assert.match(text, /Imported · Manus Cue/);
    assert.match(text, /Offer confirmed/);
    assert.doesNotMatch(text, /Support: Transcript-only data/);
    return attempts === 1 ? new Response('unavailable', {status: 503}) : Response.json({ok: true});
  });
  const path = '/api/telegram/imported';
  const report = {id: 'import-fixture', source: 'Manus Cue', provider: 'Harbor Mobile',
    summary: 'Offer confirmed', transcript: 'Support: Transcript-only data'};
  assert.equal((await worker.fetch(request(path, report, {}), env)).status, 401);
  assert.equal((await worker.fetch(request(path, report, {...browserHeaders, Origin: 'https://other.example'}), env)).status, 403);
  assert.equal((await worker.fetch(request(path, report), env)).status, 502);
  assert.equal((await worker.fetch(request(path, report), env)).status, 200);
  assert.equal((await worker.fetch(request(path, report), env)).status, 200);
  assert.equal(attempts, 2);
});
