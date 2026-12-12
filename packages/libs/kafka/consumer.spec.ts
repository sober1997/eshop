import type { KafkaMessage } from 'kafkajs';
import pino from 'pino';
import { envelope } from '../events';
import { processMessage, type ProcessDeps } from './consumer';

const logger = pino({ level: 'silent' });

const message = (value: unknown, offset = '7'): KafkaMessage =>
  ({
    key: Buffer.from('order-1'),
    value: Buffer.from(
      typeof value === 'string' ? value : JSON.stringify(value)
    ),
    offset,
    headers: { 'event-type': 'OrderPlaced' },
    timestamp: '0',
    attributes: 0,
  } as KafkaMessage);

const setup = (handler?: ProcessDeps['handlers']['OrderPlaced']) => {
  const sent: {
    topic: string;
    messages: {
      key?: unknown;
      value?: unknown;
      headers?: Record<string, unknown>;
    }[];
  }[] = [];
  const deps: ProcessDeps = {
    groupId: 'test-group',
    handlers: handler ? { OrderPlaced: handler } : {},
    producer: {
      send: async (topic, messages) => void sent.push({ topic, messages }),
    },
    logger,
    retry: { attempts: 3, initialMs: 1, maxMs: 1 },
    sleep: async () => undefined,
  };
  return { deps, sent };
};

const input = (msg: KafkaMessage) => ({
  topic: 'order-events',
  partition: 2,
  message: msg,
});

describe('processMessage', () => {
  it('passes the event and its context to the handler for its type', async () => {
    const handler = jest.fn(async () => undefined);
    const { deps, sent } = setup(handler);
    const event = envelope('OrderPlaced', { orderId: 'order-1' });

    expect(await processMessage(deps, input(message(event)))).toBe('ok');
    expect(handler).toHaveBeenCalledWith(
      event,
      expect.objectContaining({
        topic: 'order-events',
        partition: 2,
        offset: '7',
        key: 'order-1',
      })
    );
    expect(sent).toEqual([]);
  });

  it('ignores event types it has no handler for', async () => {
    const { deps, sent } = setup();
    expect(
      await processMessage(deps, input(message(envelope('OrderPaid', {}))))
    ).toBe('ignored');
    expect(sent).toEqual([]);
  });

  it('retries a failing handler and succeeds when it recovers', async () => {
    const handler = jest
      .fn()
      .mockRejectedValueOnce(new Error('db failover'))
      .mockResolvedValueOnce(undefined);
    const { deps, sent } = setup(handler);

    expect(
      await processMessage(deps, input(message(envelope('OrderPlaced', {}))))
    ).toBe('ok');
    expect(handler).toHaveBeenCalledTimes(2);
    expect(sent).toEqual([]);
  });

  it('dead-letters an event that keeps failing, with where it came from', async () => {
    const handler = jest.fn().mockRejectedValue(new Error('cannot handle'));
    const { deps, sent } = setup(handler);
    const msg = message(envelope('OrderPlaced', {}));

    expect(await processMessage(deps, input(msg))).toBe('dead-lettered');
    expect(handler).toHaveBeenCalledTimes(3);
    expect(sent).toHaveLength(1);
    expect(sent[0].topic).toBe('order-events.dlq');
    const [dead] = sent[0].messages;
    expect(dead.key).toEqual(msg.key);
    expect(dead.value).toEqual(msg.value);
    expect(dead.headers).toMatchObject({
      'event-type': 'OrderPlaced',
      'x-error': 'cannot handle',
      'x-original-topic': 'order-events',
      'x-original-partition': '2',
      'x-original-offset': '7',
      'x-consumer-group': 'test-group',
    });
  });

  it('dead-letters a message that is not an event without calling a handler', async () => {
    const handler = jest.fn();
    const { deps, sent } = setup(handler);

    expect(await processMessage(deps, input(message('{not json')))).toBe(
      'invalid'
    );
    expect(await processMessage(deps, input(message({ hello: 'world' })))).toBe(
      'invalid'
    );
    expect(handler).not.toHaveBeenCalled();
    expect(sent.map((s) => s.topic)).toEqual([
      'order-events.dlq',
      'order-events.dlq',
    ]);
  });

  it('fails (so the offset is not committed) when the dead-letter topic is unreachable', async () => {
    const { deps } = setup(jest.fn().mockRejectedValue(new Error('boom')));
    deps.producer = {
      send: async () => Promise.reject(new Error('kafka down')),
    };

    await expect(
      processMessage(deps, input(message(envelope('OrderPlaced', {}))))
    ).rejects.toThrow('kafka down');
  });
});
