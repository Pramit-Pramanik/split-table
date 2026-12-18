import {existsSync} from 'node:fs';
import {resolve} from 'node:path';
import fastifyStatic from '@fastify/static';
import {pathToFileURL} from 'node:url';
import Fastify from 'fastify';
import {settle} from '../shared/split.js';
import {openStore, type Bill, type BillStore, type Expense, type Person} from './db.js';

function boundedText(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function decode(body: unknown): Bill & {version: number} {
  if (!record(body)) throw new TypeError('Expected a bill document.');
  const {people: rawPeople, expenses: rawExpenses, version} = body;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 0 || version >= 4294967295) {
    throw new RangeError('A valid bill version is required.');
  }
  if (!Array.isArray(rawPeople) || rawPeople.length > 200
      || !Array.isArray(rawExpenses) || rawExpenses.length > 2000) {
    throw new RangeError('A bill may contain up to 200 people and 2,000 expenses.');
  }
  const people = rawPeople.map((item: unknown): Person => {
    if (!record(item) || !boundedText(item.id, 100) || !boundedText(item.name, 100)) {
      throw new TypeError('Each person needs an ID and a name (100 characters max).');
    }
    return {id: item.id, name: item.name};
  });
  const expenses = rawExpenses.map((item: unknown): Expense => {
    if (!record(item) || !boundedText(item.amount, 25)
        || !Array.isArray(item.participants) || item.participants.length > 200
        || !item.participants.every((member: unknown) => boundedText(member, 100))) {
      throw new TypeError('Each expense needs an amount and participants.');
    }
    if (item.label !== undefined && (typeof item.label !== 'string' || item.label.length > 200)) {
      throw new TypeError('Expense description must be text (200 characters max).');
    }
    const expense = {amount: item.amount, participants: item.participants,
      ...(item.label === undefined ? {} : {label: item.label})};
    if ('contributions' in item) {
      if ('payer' in item || !Array.isArray(item.contributions) || item.contributions.length > 200) {
        throw new TypeError('Choose one payer or enter multiple contributions, not both.');
      }
      const contributions = item.contributions.map((contribution: unknown) => {
        if (!record(contribution) || !boundedText(contribution.payer, 100) || !boundedText(contribution.amount, 25)) {
          throw new TypeError('Each contribution needs a payer and a decimal rupee amount.');
        }
        return {payer: contribution.payer, amount: contribution.amount};
      });
      return {...expense, contributions};
    }
    if (!boundedText(item.payer, 100)) throw new TypeError('Each expense needs a payer.');
    return {...expense, payer: item.payer};
  });
  return {people, expenses, version};
}

const LOCAL_HOST = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i;
const LOCAL_ORIGIN = /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i;

export function buildApp(store: BillStore, logger = false, publicOrigin?: URL) {
  const app = Fastify({logger, bodyLimit: 512 * 1024, disableRequestLogging: true});
  app.addHook('onRequest', async (request, reply) => {
    const {host, origin} = request.headers;
    if (!host || (!LOCAL_HOST.test(host) && host.toLowerCase() !== publicOrigin?.host)
        || (origin && !LOCAL_ORIGIN.test(origin) && origin !== publicOrigin?.origin)) {
      return reply.code(403).send({error: 'This API is for the local workspace only.'});
    }
    reply.header('Cache-Control', 'no-store');
  });

  app.get('/healthz', async () => ({ok: true}));

  app.get('/api/bill', async () => {
    const bill = await store.get();
    return {...bill, ...settle(bill.people, bill.expenses)};
  });
  app.put('/api/bill', async (request, reply) => {
    let input: ReturnType<typeof decode>;
    let result: ReturnType<typeof settle>;
    try {
      input = decode(request.body);
      result = settle(input.people, input.expenses);
    } catch (error) {
      if (!(error instanceof TypeError || error instanceof RangeError)) throw error;
      return reply.code(400).send({error: error.message});
    }
    const {people, expenses, version} = input;
    if (!await store.save({people, expenses}, version)) {
      return reply.code(409).send({error: 'Bill changed since you opened it. Reload before saving again.'});
    }
    return {people, expenses, version: version + 1, ...result};
  });

  app.setErrorHandler((error, request, reply) => {
    const {statusCode, code} = error as {statusCode?: number; code?: string};
    if (statusCode && statusCode >= 400 && statusCode < 500) {
      const message = statusCode === 413 ? 'Bill is too large.'
        : statusCode === 415 ? 'Send the bill as application/json.'
        : 'Invalid request.';
      return reply.code(statusCode).send({error: message});
    }
    request.log.error({code}, 'Unable to process bill request');
    return reply.code(500).send({error: 'Unable to process the bill right now.'});
  });
  return app;
}

async function start() {
  const url = process.env.MYSQL_URL;
  if (!url) throw new Error('Set MYSQL_URL to the MySQL database URL.');
  const port = Number(process.env.API_PORT || 3001);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid API_PORT.');
  const host = process.env.API_HOST || '127.0.0.1';
  if (!['127.0.0.1', '0.0.0.0', '::1'].includes(host)) throw new Error('Invalid API_HOST.');
  const publicOrigin = process.env.API_ORIGIN ? new URL(process.env.API_ORIGIN) : undefined;
  if (publicOrigin && (!['http:', 'https:'].includes(publicOrigin.protocol)
      || publicOrigin.pathname !== '/' || publicOrigin.search || publicOrigin.hash
      || publicOrigin.username || publicOrigin.password)) throw new Error('Invalid API_ORIGIN.');
  const store = await openStore(url);
  const app = buildApp(store, true, publicOrigin);
  app.addHook('onClose', () => store.close());
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => void app.close().catch(() => {process.exitCode = 1;}));
  }
  try {
    const webRoot = resolve('dist/web');
    if (existsSync(resolve(webRoot, 'index.html'))) await app.register(fastifyStatic, {root: webRoot});
    await app.listen({host, port});
  } catch (error) {
    await app.close();
    throw error;
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  void start().catch((error: unknown) => {
    const code = (error as {code?: string}).code;
    // mysql2 errors may include SQL or credentials; do not print the error object.
    console.error(code ? 'API startup failed (' + code + '). Check MySQL connection and permissions.'
      : error instanceof Error && (/^(?:Set MYSQL_URL|Invalid API_(?:PORT|HOST|ORIGIN))/.test(error.message)) ? error.message
      : 'API startup failed. Check MySQL configuration and api/schema.sql.');
    process.exitCode = 1;
  });
}
