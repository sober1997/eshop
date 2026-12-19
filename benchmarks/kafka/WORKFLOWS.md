# Event-driven workflows over Kafka

Reproduce the handler inventory from the code:

```sh
node benchmarks/kafka/workflows.mjs
```

Result (December 2026): **10 event types on 5 topics, 22 event handlers in
6 consuming services.** Every event is written to a transactional outbox
in the same MongoDB transaction as the change it describes, published by
a relay, and handled at least once with deduplication by event ID.

Grouped into business workflows that cross a service boundary:

| # | Workflow | Event (producer) | Consumers: what they do |
|---|---|---|---|
| 1 | Order confirmation | `OrderPlaced` (order) | notification: emails the customer and each vendor their part |
| 2 | Catalog follow-up of a sale | `OrderPlaced` (order) | product: evicts cached product pages whose stock changed, emits `LowStock` |
| 3 | Low-stock alerts | `LowStock` (product) | notification: emails the vendor, at most once a day per product |
| 4 | Payment confirmation | `PaymentSucceeded` (payment, from the Stripe webhook) | order: moves the order PENDING → PAID, or rejects a late payment |
| 5 | Vendor payouts | `OrderPaid` (order) | payment: transfers each vendor's share, less the platform fee, to their Stripe account |
| 6 | Refund of a rejected payment | `OrderPaymentRejected` (order) | payment: refunds a payment that arrived after the order was cancelled |
| 7 | Cancellation clean-up | `OrderCancelled` (order) | payment: cancels the open PaymentIntent; product: evicts cached pages (stock was released); notification: emails the customer |
| 8 | Paid-order follow-up | `OrderPaid` (order) | product: increments products' sales counts; notification: emails the customer a payment confirmation |
| 9 | Vendor sales analytics | `OrderPlaced`, `OrderPaid`, `OrderCancelled` (order) | analytics: daily per-shop orders and revenue, then emits `ShopStatsUpdated` |
| 10 | Shopper behaviour analytics | `UserActivity` (storefront) | analytics: product and shop views, cart and wishlist events |
| 11 | Live order status | `OrderPlaced`, `OrderPaid`, `OrderCancelled`, `PaymentFailed` | realtime: pushes to the customer's browser over WebSocket |
| 12 | Live vendor dashboard | `OrderPlaced`, `ShopOrderStatusChanged`, `ShopStatsUpdated` | realtime: pushes new orders and sales figures to the vendor |
| 13 | Shipping updates | `ShopOrderStatusChanged` (order) | notification: emails the customer when their items ship or arrive |

Not counted: the unpaid-order timeout is a scheduled job inside
order-service (Kafka has no delayed delivery); it cancels the order in a
transaction, and the cancellation then flows through workflow 7.
