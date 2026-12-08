// serve.mjs <dist/server/node.js> <port>: the build's own Node listener serves SSR pages and client assets.
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const [entry, port] = process.argv.slice(2);
const { listener } = await import(pathToFileURL(resolve(entry)).href);
createServer(listener).listen(Number(port), '127.0.0.1', () => console.log(`listening ${port}`));
