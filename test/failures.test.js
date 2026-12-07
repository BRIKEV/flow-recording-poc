// A failure must be visible in the story. A span says it failed with its status (ERROR,
// with a message) or with an exception event; the HTTP status code is only one more sign.
//
// The recordings here are written by hand, with the fields the renderer reads.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { story } from '../src/render/layout.mjs';
import { raw } from '../src/render/raw.mjs';

const [INTERNAL, SERVER, CLIENT, CONSUMER] = [0, 1, 2, 4];
const ERROR = 2;
const ROUTER = '@opentelemetry/instrumentation-router';
const config = { sut: 'bff', peers: { 'pricing.example.com': 'pricing' } };

const TEST = { spanId: 'test', name: 'a test', kind: INTERNAL, scope: 'flow-recording', order: 0, endOrder: 99, attributes: { 'flow.test.state': 'pass' } };
// A span of the test body; `rest` is what the case is about
const span = (spanId, parentSpanId, [order, endOrder], rest) => ({
  spanId,
  parentSpanId,
  order,
  endOrder,
  name: spanId,
  kind: INTERNAL,
  scope: 'app',
  ...rest,
  attributes: { 'flow.phase': 'test', ...rest.attributes },
});
const server = (path, status, window) =>
  span('server', 'test', window, {
    kind: SERVER,
    attributes: { 'http.request.method': 'GET', 'http.route': path, 'http.response.status_code': status },
  });
const pricingCall = (window, rest) =>
  span('pricing', 'server', window, {
    kind: CLIENT,
    ...rest,
    attributes: { 'http.request.method': 'GET', 'url.full': 'https://pricing.example.com/prices/42', ...rest.attributes },
  });
const lines = (spans, cfg = config) => story([TEST, ...spans], cfg).split('\n');

test('a call that failed with no status code answers with the reason', () => {
  const hangUp = pricingCall([2, 3], {
    status: { code: ERROR, message: 'socket hang up' },
    exceptions: [{ type: 'Error', message: 'socket hang up' }],
  });
  assert.deepEqual(lines([server('/products/:id', 200, [1, 4]), hangUp]), [
    '✔ a test',
    '  test → bff      GET /products/:id',
    '         bff → pricing  GET /prices/42',
    '         bff ← pricing  ⚠ socket hang up',
    '  test ← bff      200',
  ]);
});

test('a failed query answers with the reason', () => {
  const insert = span('insert', 'server', [2, 3], {
    kind: CLIENT,
    attributes: { 'db.system.name': 'postgresql', 'db.query.text': 'select 1' },
    status: { code: ERROR, message: 'duplicate key value violates unique constraint "orders_pkey"' },
    exceptions: [{ type: '23505', message: 'duplicate key value violates unique constraint "orders_pkey"' }],
  });
  const answer = lines([server('/orders', 500, [1, 4]), insert]).find((l) => l.includes('← db'));
  assert.equal(answer?.trim(), 'bff ← db   ⚠ duplicate key value violates unique constraint "orders_pkey"');
});

test('a call with an error status code and no reason reads as before', () => {
  const down = pricingCall([2, 3], { status: { code: ERROR }, attributes: { 'http.response.status_code': 503 } });
  assert.ok(lines([server('/products/:id', 200, [1, 4]), down]).includes('         bff ← pricing  503 ⚠'));
});

test('a call that failed after its status code arrived shows both', () => {
  const aborted = pricingCall([2, 3], {
    status: { code: ERROR, message: 'aborted' },
    attributes: { 'http.response.status_code': 200 },
  });
  assert.ok(lines([server('/products/:id', 200, [1, 4]), aborted]).includes('         bff ← pricing  200 ⚠ aborted'));
});

test('a failed call with no reason at all is still marked', () => {
  const failed = pricingCall([2, 3], { status: { code: ERROR } });
  assert.ok(lines([server('/products/:id', 200, [1, 4]), failed]).includes('         bff ← pricing  ⚠'));
});

test('an exception in a framework layer is a line inside the app, where the layer ended', () => {
  const handler = span('handler', 'server', [2, 5], {
    scope: ROUTER,
    exceptions: [{ type: 'Error', message: 'stock service misconfigured' }],
  });
  const call = span('pricing', 'handler', [3, 4], {
    kind: CLIENT,
    attributes: { 'http.request.method': 'GET', 'url.full': 'https://pricing.example.com/prices/42', 'http.response.status_code': 200 },
  });
  assert.deepEqual(lines([server('/throws', 500, [1, 6]), handler, call]), [
    '✔ a test',
    '  test → bff      GET /throws',
    '         bff → pricing  GET /prices/42',
    '         bff ← pricing  200',
    '         bff · failed   ⚠ stock service misconfigured',
    '  test ← bff      500 ⚠',
  ]);
});

test('the same exception on nested layers is one line', () => {
  const exceptions = [{ type: 'Error', message: 'stock service misconfigured' }];
  const outer = span('outer', 'server', [2, 5], { scope: ROUTER, exceptions });
  const inner = span('inner', 'outer', [3, 4], { scope: ROUTER, exceptions });
  const failed = lines([server('/throws', 500, [1, 6]), outer, inner]).filter((l) => l.includes('failed'));
  assert.deepEqual(failed, ['         bff · failed  ⚠ stock service misconfigured']);
});

test('a span with no answer line that failed with only a status says so', () => {
  const consume = span('consume', 'test', [1, 2], {
    kind: CONSUMER,
    attributes: { 'messaging.system': 'rabbitmq', 'messaging.destination.name': 'payments' },
    status: { code: ERROR, message: 'nack called on message without requeue' },
  });
  const failed = lines([consume]).find((l) => l.includes('failed'));
  assert.equal(failed?.trim(), 'bff · failed  ⚠ nack called on message without requeue');
});

test('the sockets under a failed call do not repeat its failure', () => {
  const hangUp = pricingCall([2, 5], { status: { code: ERROR, message: 'socket hang up' } });
  const socket = span('tls.connect', 'pricing', [3, 4], {
    scope: '@opentelemetry/instrumentation-net',
    status: { code: ERROR, message: 'socket hang up' },
  });
  assert.deepEqual(lines([server('/products/:id', 200, [1, 6]), hangUp, socket]), [
    '✔ a test',
    '  test → bff      GET /products/:id',
    '         bff → pricing  GET /prices/42',
    '         bff ← pricing  ⚠ socket hang up',
    '  test ← bff      200',
  ]);
});

test('a failure in a hidden span stays hidden', () => {
  const setup = span('truncate', 'test', [1, 2], {
    kind: CLIENT,
    attributes: { 'flow.phase': 'hook', 'db.system.name': 'postgresql', 'db.query.text': 'truncate orders' },
    status: { code: ERROR, message: 'relation "orders" does not exist' },
  });
  assert.doesNotMatch(story([TEST, setup], config), /⚠/);
});

test('the reason is one line, cut when long', () => {
  const long = pricingCall([2, 3], { status: { code: ERROR, message: `first line\nsecond line ${'x'.repeat(200)}` } });
  const answer = lines([server('/products/:id', 200, [1, 4]), long]).find((l) => l.includes('← pricing'));
  assert.match(answer, /⚠ first line second line x+…$/);
  assert.ok(answer.length < 140);
});

test('the raw view shows the status message on the span and each exception under it', () => {
  const hangUp = pricingCall([2, 3], {
    status: { code: ERROR, message: 'socket hang up' },
    exceptions: [{ type: 'ECONNRESET', message: 'socket hang up' }],
  });
  assert.deepEqual(raw([TEST, server('/products/:id', 200, [1, 4]), hangUp]).split('\n'), [
    '[internal] a test',
    '  [server] server → 200',
    '    [client] pricing https://pricing.example.com/prices/42 ⚠ socket hang up',
    '      [exception] ECONNRESET: socket hang up',
  ]);
});
