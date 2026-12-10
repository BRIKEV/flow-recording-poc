// The recording is all the renderer ever sees of a span. What a span knows about its own
// failure has to be in it.
//
// Real spans from a real tracer: nothing is mocked.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { SpanStatusCode } from '@opentelemetry/api';
import { InMemorySpanExporter, SimpleSpanProcessor, TracerProvider } from '@opentelemetry/sdk-trace';
import { recording } from '../src/record/recording.js';

const exporter = new InMemorySpanExporter();
const tracer = new TracerProvider({ spanProcessors: [new SimpleSpanProcessor({ exporter })] }).getTracer('test');
afterEach(() => exporter.reset());

// What the recording keeps of the one span `write` produced
const recorded = (write) => {
  const span = tracer.startSpan('a call');
  write(span);
  span.end();
  return recording(exporter.getFinishedSpans(), undefined)[0];
};

test('a failed span keeps its status and its message', () => {
  const span = recorded((s) => s.setStatus({ code: SpanStatusCode.ERROR, message: 'socket hang up' }));
  assert.deepEqual(span.status, { code: SpanStatusCode.ERROR, message: 'socket hang up' });
});

test('a status set to OK is kept too: the recording does not judge it', () => {
  const span = recorded((s) => s.setStatus({ code: SpanStatusCode.OK }));
  assert.equal(span.status.code, SpanStatusCode.OK);
});

// An event as the recording keeps it, without its time
const events = (span) => span.events.map(({ name, attributes }) => ({ name, attributes }));

test('an exception is kept as the span event OTel recorded, without its stack trace', () => {
  const span = recorded((s) => s.recordException(new TypeError('price is not a number')));
  assert.deepEqual(events(span), [
    { name: 'exception', attributes: { 'exception.type': 'TypeError', 'exception.message': 'price is not a number' } },
  ]);
});

test('any other span event is kept as it is', () => {
  const span = recorded((s) => s.addEvent('cache miss', { key: 'price:42' }));
  assert.deepEqual(events(span), [{ name: 'cache miss', attributes: { key: 'price:42' } }]);
});

test('a span with no status and no events has neither field', () => {
  const span = recorded(() => {});
  assert.equal('status' in span, false);
  assert.equal('events' in span, false);
});
