// Lists the event-driven workflows: which service consumes which event
// from Kafka, read from the handler maps in the code, so the count in
// WORKFLOWS.md can be checked against the source.
//
//   node benchmarks/kafka/workflows.mjs
import { readFileSync } from 'node:fs';

// Each consuming service and the file that holds its handler map
// (event type -> handler), as passed to keepConsumerRunning.
const consumers = {
  'order-service': 'apps/order-service/src/main.ts',
  'product-service': 'apps/product-service/src/inventory/inventory.handlers.ts',
  'payment-service': 'apps/payment-service/src/payouts.ts',
  'notification-service': 'apps/notification-service/src/handlers.ts',
  'analytics-service': 'apps/analytics-service/src/main.ts',
  'realtime-service': 'apps/realtime-service/src/main.ts',
};

const eventTypes = readFileSync('packages/libs/events/index.ts', 'utf8')
  .match(/export type EventType =([^;]+);/)[1]
  .match(/'([A-Za-z]+)'/g)
  .map((t) => t.slice(1, -1));

const rows = [];
for (const [service, file] of Object.entries(consumers)) {
  const source = readFileSync(file, 'utf8');
  for (const type of eventTypes) {
    // A key of the handler map: `OrderPaid: async ...`, `OrderPaid: push`.
    const match = new RegExp(`^\\s*${type}:\\s`, 'm').exec(source);
    if (match) {
      const at = match.index + match[0].indexOf(type);
      const line = source.slice(0, at).split('\n').length;
      rows.push({ event: type, consumer: service, at: `${file}:${line}` });
    }
  }
}

rows.sort((a, b) => a.event.localeCompare(b.event));
console.table(rows);
console.log(
  `${eventTypes.length} event types, ${rows.length} event handlers in ` +
    `${new Set(rows.map((r) => r.consumer)).size} consuming services`
);
