import assert from 'node:assert/strict';
import test from 'node:test';
import worker from '../dist/server/index.js';

test('private recording import supports listing and byte-range playback', async () => {
  const objects = new Map();
  const env = {BUCKET: {
    async put(key, value) { objects.set(key, value); },
    async list({prefix}) { return {objects: [...objects.keys()].filter((key) => key.startsWith(prefix)).map((key) => ({key}))}; },
    async get(key, options) {
      const value = objects.get(key);
      if (value === undefined) return null;
      const range = options?.range;
      return {body: range ? value.slice(range.offset, range.offset + range.length) : value, json: async () => JSON.parse(value)};
    },
    async head(key) {
      const value = objects.get(key);
      return value ? {size: value.byteLength} : null;
    },
  }};
  const origin = 'https://callback.example';
  const form = new FormData();
  const fields = {id: 'fixture', provider: 'Example provider', goal: 'Ask about replacement',
    summary: 'Replacement instructions were discussed.', transcript: 'Representative: Please visit the store.'};
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  form.set('audio', new Blob(['fixture-mp3'], {type: 'audio/mpeg'}), 'fixture.mp3');
  const post = () => new Request(origin + '/api/recordings', {method: 'POST', body: form});
  const uploaded = await worker.fetch(post(), env);
  assert.equal(uploaded.status, 201);
  const {audioUrl} = await uploaded.json();
  assert.equal((await worker.fetch(post(), env)).status, 200);
  assert.equal((await worker.fetch(new Request(origin + audioUrl), env)).status, 401);
  const headers = {'oai-authenticated-user-id': 'owner'};
  const listing = await worker.fetch(new Request(origin + '/api/recordings', {headers}), env);
  const items = await listing.json();
  assert.equal(items.length, 1);
  assert.equal(items[0].transcript, fields.transcript);
  assert.equal(items[0].mode, 'Imported · External recording');
  const result = await worker.fetch(new Request(origin + audioUrl, {headers: {...headers, Range: 'bytes=0-6'}}), env);
  assert.equal(result.status, 206);
  assert.equal(result.headers.get('Content-Range'), 'bytes 0-6/11');
  assert.equal(await result.text(), 'fixture');
  const invalid = await worker.fetch(new Request(origin + audioUrl, {headers: {...headers, Range: 'bytes=99-'}}), env);
  assert.equal(invalid.status, 416);
});
