import type {
  LowStock,
  OrderCancelled,
  OrderLine,
  OrderPaid,
  OrderPlaced,
  ShopOrderStatusChanged,
} from '@packages/libs/events';
import { escapeHtml } from '@packages/libs/mail';

// Email content, built from the event alone. Plain text plus a simple HTML
// version; titles and names are escaped, since vendors write them.

export type Message = { subject: string; text: string; html: string };

export type Links = { storefrontUrl: string; sellerUrl: string };

// A short, readable order reference: the last 8 characters of the id.
export const orderRef = (orderId: string) => orderId.slice(-8).toUpperCase();

export const money = (cents: number, currency = 'usd') =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(
    cents / 100
  );

// Events from before titles were added have none.
const titleOf = (l: OrderLine) => l.title ?? 'Item';

const lineText = (l: OrderLine, currency: string) =>
  `${l.quantity} x ${titleOf(l)}  ${money(l.totalCents, currency)}`;

const lineHtml = (l: OrderLine, currency: string) =>
  `<li>${l.quantity} &times; ${escapeHtml(titleOf(l))} &mdash; ${money(
    l.totalCents,
    currency
  )}</li>`;

const page = (paragraphs: string[], lines?: string[], link?: string) =>
  [
    ...paragraphs.map((p) => `<p>${p}</p>`),
    lines ? `<ul>${lines.join('')}</ul>` : '',
    link ? `<p><a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p>` : '',
  ].join('\n');

export const orderPlaced = (
  e: OrderPlaced,
  name: string,
  links: Links
): Message => {
  const ref = orderRef(e.orderId);
  const due = new Date(e.expiresAt).toUTCString();
  const link = `${links.storefrontUrl}/orders/${e.orderId}`;
  const total = money(e.totalCents, e.currency);
  return {
    subject: `Order ${ref} received: please complete payment`,
    text: [
      `Hi ${name},`,
      `We received your order ${ref} (${total}).`,
      ...e.lines.map((l) => lineText(l, e.currency)),
      `Please pay by ${due}; unpaid orders are cancelled and the items released.`,
      link,
    ].join('\n'),
    html: page(
      [
        `Hi ${escapeHtml(name)},`,
        `We received your order <b>${ref}</b> (${total}).`,
        `Please pay by ${due}; unpaid orders are cancelled and the items released.`,
      ],
      e.lines.map((l) => lineHtml(l, e.currency)),
      link
    ),
  };
};

// To one vendor, about their part of the order only.
export const newOrderForShop = (
  e: OrderPlaced,
  shopId: string,
  shopName: string,
  links: Links
): Message => {
  const ref = orderRef(e.orderId);
  const lines = e.lines.filter((l) => l.shopId === shopId);
  const total = money(
    e.shopOrders.find((s) => s.shopId === shopId)?.totalCents ?? 0,
    e.currency
  );
  const link = `${links.sellerUrl}/dashboard/orders`;
  return {
    subject: `New order ${ref} for ${shopName}`,
    text: [
      `New order ${ref} for ${shopName} (${total}), awaiting payment:`,
      ...lines.map((l) => lineText(l, e.currency)),
      link,
    ].join('\n'),
    html: page(
      [
        `New order <b>${ref}</b> for ${escapeHtml(
          shopName
        )} (${total}), awaiting payment:`,
      ],
      lines.map((l) => lineHtml(l, e.currency)),
      link
    ),
  };
};

export const orderPaid = (
  e: OrderPaid,
  name: string,
  links: Links
): Message => {
  const ref = orderRef(e.orderId);
  const total = money(e.totalCents, e.currency);
  const link = `${links.storefrontUrl}/orders/${e.orderId}`;
  return {
    subject: `Payment received for order ${ref}`,
    text: [
      `Hi ${name},`,
      `We received your payment of ${total} for order ${ref}. Each shop will ship its items separately.`,
      ...e.lines.map((l) => lineText(l, e.currency)),
      link,
    ].join('\n'),
    html: page(
      [
        `Hi ${escapeHtml(name)},`,
        `We received your payment of ${total} for order <b>${ref}</b>. Each shop will ship its items separately.`,
      ],
      e.lines.map((l) => lineHtml(l, e.currency)),
      link
    ),
  };
};

const cancelReasons: Record<string, string> = {
  'payment timeout': 'it was not paid in time',
};

export const orderCancelled = (
  e: OrderCancelled,
  name: string,
  links: Links
): Message => {
  const ref = orderRef(e.orderId);
  const why =
    cancelReasons[e.reason] ??
    (e.by === 'customer' ? 'you cancelled it' : e.reason);
  const link = `${links.storefrontUrl}/orders/${e.orderId}`;
  return {
    subject: `Order ${ref} cancelled`,
    text: [
      `Hi ${name},`,
      `Your order ${ref} was cancelled because ${why}. You have not been charged.`,
      link,
    ].join('\n'),
    html: page(
      [
        `Hi ${escapeHtml(name)},`,
        `Your order <b>${ref}</b> was cancelled because ${escapeHtml(
          why
        )}. You have not been charged.`,
      ],
      undefined,
      link
    ),
  };
};

export const shopOrderUpdate = (
  e: ShopOrderStatusChanged,
  name: string,
  shopName: string,
  links: Links
): Message | undefined => {
  const verb =
    e.to === 'SHIPPED'
      ? 'shipped'
      : e.to === 'DELIVERED'
      ? 'been delivered'
      : undefined;
  if (!verb) return undefined;
  const ref = orderRef(e.orderId);
  const link = `${links.storefrontUrl}/orders/${e.orderId}`;
  return {
    subject: `Order ${ref}: items from ${shopName} have ${verb}`,
    text: [
      `Hi ${name},`,
      `The items from ${shopName} in your order ${ref} have ${verb}.`,
      link,
    ].join('\n'),
    html: page(
      [
        `Hi ${escapeHtml(name)},`,
        `The items from ${escapeHtml(
          shopName
        )} in your order <b>${ref}</b> have ${verb}.`,
      ],
      undefined,
      link
    ),
  };
};

export const lowStock = (
  e: LowStock,
  shopName: string,
  links: Links
): Message => ({
  subject: `Low stock: ${e.title} (${e.stock} left)`,
  text: [
    `${e.title} in ${shopName} is down to ${e.stock} in stock (alert threshold ${e.threshold}).`,
    `${links.sellerUrl}/dashboard/products`,
  ].join('\n'),
  html: page(
    [
      `<b>${escapeHtml(e.title)}</b> in ${escapeHtml(shopName)} is down to <b>${
        e.stock
      }</b> in stock (alert threshold ${e.threshold}).`,
    ],
    undefined,
    `${links.sellerUrl}/dashboard/products`
  ),
});
