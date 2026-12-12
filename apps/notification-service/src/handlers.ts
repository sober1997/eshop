import type {
  EventEnvelope,
  LowStock,
  OrderCancelled,
  OrderPaid,
  OrderPlaced,
  ShopOrderStatusChanged,
} from '@packages/libs/events';
import type { EventHandler, HandlerContext } from '@packages/libs/kafka';
import type { Mailer } from '@packages/libs/mail';
import * as templates from './templates';

export const CONSUMER = 'notifications';

export type Person = { email: string; name: string };

// Who to write to. Emails are looked up when sending, not carried in
// events, so personal data stays out of Kafka.
export type Directory = {
  customer: (userId: string) => Promise<Person | undefined>;
  // The shop's name and its seller.
  shop: (
    shopId: string
  ) => Promise<(Person & { shopName: string }) | undefined>;
};

// Runs `send` unless this (event, recipient) pair was handled before.
export type Once = (key: string, send: () => Promise<void>) => Promise<boolean>;

export type Deps = {
  mailer: Mailer;
  directory: Directory;
  links: templates.Links;
  once: Once;
};

export const createNotificationHandlers = ({
  mailer,
  directory,
  links,
  once,
}: Deps): Record<string, EventHandler> => {
  // One record per recipient, not per event: if the process dies after
  // the customer's email but before the vendors', the retry sends only
  // the missing ones. A crash between sending and recording can still
  // send one email twice (at least once).
  const deliver = async (
    event: EventEnvelope,
    recipient: string,
    to: Person | undefined,
    message: templates.Message | undefined,
    { logger }: HandlerContext
  ) => {
    if (!message) return;
    if (!to) {
      logger.warn({ recipient }, 'no such recipient; email skipped');
      return;
    }
    const sent = await once(`${event.id}:${recipient}`, () =>
      mailer.send({ to: to.email, ...message })
    );
    if (sent)
      logger.info({ recipient, subject: message.subject }, 'email sent');
  };

  const toCustomer = async (
    event: EventEnvelope,
    userId: string,
    build: (name: string) => templates.Message | undefined,
    ctx: HandlerContext
  ) => {
    const customer = await directory.customer(userId);
    await deliver(
      event,
      `customer:${userId}`,
      customer,
      customer && build(customer.name),
      ctx
    );
  };

  return {
    OrderPlaced: async (event, ctx) => {
      const data = event.data as OrderPlaced;
      await toCustomer(
        event,
        data.userId,
        (name) => templates.orderPlaced(data, name, links),
        ctx
      );
      for (const { shopId } of data.shopOrders) {
        const shop = await directory.shop(shopId);
        await deliver(
          event,
          `shop:${shopId}`,
          shop,
          shop && templates.newOrderForShop(data, shopId, shop.shopName, links),
          ctx
        );
      }
    },

    OrderPaid: async (event, ctx) => {
      const data = event.data as OrderPaid;
      await toCustomer(
        event,
        data.userId,
        (name) => templates.orderPaid(data, name, links),
        ctx
      );
    },

    OrderCancelled: async (event, ctx) => {
      const data = event.data as OrderCancelled;
      await toCustomer(
        event,
        data.userId,
        (name) => templates.orderCancelled(data, name, links),
        ctx
      );
    },

    ShopOrderStatusChanged: async (event, ctx) => {
      const data = event.data as ShopOrderStatusChanged;
      const shop = await directory.shop(data.shopId);
      const shopName = shop?.shopName ?? 'a shop';
      await toCustomer(
        event,
        data.userId,
        (name) => templates.shopOrderUpdate(data, name, shopName, links),
        ctx
      );
    },

    LowStock: async (event, ctx) => {
      const data = event.data as LowStock;
      const shop = await directory.shop(data.shopId);
      await deliver(
        event,
        `shop:${data.shopId}`,
        shop,
        shop && templates.lowStock(data, shop.shopName, links),
        ctx
      );
    },
  };
};
