import {createServer} from 'node:http';
import {Readable} from 'node:stream';
import './build.mjs';
import worker from './dist/server/index.js';

const origin = 'http://127.0.0.1:3000';
createServer(async (req, res) => {
  try {
    if (req.headers.host !== '127.0.0.1:3000') {
      res.writeHead(403).end();
      return;
    }
    const headers = new Headers(req.headers);
    headers.set('oai-authenticated-user-id', 'local-preview');
    const body = ['GET', 'HEAD'].includes(req.method) ? undefined : Readable.toWeb(req);
    const request = new Request(origin + req.url, {method: req.method, headers, body, duplex: 'half'});
    const response = await worker.fetch(request, process.env);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch {
    res.writeHead(500).end('Preview unavailable.');
  }
}).listen(3000, '127.0.0.1', () => console.log('Open ' + origin));
