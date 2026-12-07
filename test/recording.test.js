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

test('an exception keeps its type and message, not its stack trace', () => {
  const span = recorded((s) => s.recordException(new TypeError('price is not a number')));
  assert.deepEqual(span.exceptions, [{ type: 'TypeError', message: 'price is not a number' }]);
});

test('a span that did not fail has neither', () => {
  const span = recorded((s) => s.addEvent('cache miss'));
  assert.equal('status' in span, false);
  assert.equal('exceptions' in span, false);
});
