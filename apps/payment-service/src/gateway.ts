import Stripe from 'stripe';

// What payment-service needs from a payment provider. Stripe implements it
// below; tests use an in-memory fake. Every call that moves money takes an
// idempotency key, so a retry after a timeout or a crash repeats nothing:
// Stripe returns the result of the first call with the same key.

export type Intent = {
  id: string;
  // Given to the browser, which confirms the payment with Stripe.js.
  clientSecret: string;
  status: string;
  amountCents: number;
  currency: string;
  chargeId?: string;
};

// The parts of a verified webhook event payment-service acts on.
export type WebhookEvent = {
  id: string;
  type: string;
  intent?: Intent & {
    failureReason?: string;
    metadata: Record<string, string>;
  };
};

export type PaymentGateway = {
  createIntent(
    input: {
      amountCents: number;
      currency: string;
      // Groups the charge with the vendor transfers made from it.
      transferGroup: string;
      metadata: Record<string, string>;
    },
    idempotencyKey: string
  ): Promise<Intent>;
  retrieveIntent(id: string): Promise<Intent>;
  // Stops an unpaid intent; false if it can no longer be cancelled
  // (it already succeeded).
  cancelIntent(id: string): Promise<boolean>;
  refund(intentId: string, idempotencyKey: string): Promise<{ id: string }>;
  // What a charge added to the platform balance: its amount converted to
  // the platform's settlement currency (a CAD platform charging USD is
  // credited CAD). Transfers funded by the charge are in this currency.
  settlement(
    chargeId: string
  ): Promise<{ currency: string; amountCents: number }>;
  transfer(
    input: {
      amountCents: number;
      currency: string;
      destination: string;
      // The charge the money comes from: the transfer can be made before
      // the charge's funds are available.
      sourceChargeId: string;
      transferGroup: string;
      metadata: Record<string, string>;
    },
    idempotencyKey: string
  ): Promise<{ id: string }>;
  // Checks the signature and parses the event. Throws if the payload was
  // not signed with the webhook secret (forged, or altered in transit).
  verifyWebhook(rawBody: Buffer, signature: string): WebhookEvent;
};

// A request Stripe refused (bad account, missing capability, …): retrying
// it gives the same answer. Network errors and 5xx are not permanent.
export class PermanentPaymentError extends Error {}

const toIntent = (pi: Stripe.PaymentIntent): Intent => ({
  id: pi.id,
  clientSecret: pi.client_secret ?? '',
  status: pi.status,
  amountCents: pi.amount,
  currency: pi.currency,
  chargeId:
    typeof pi.latest_charge === 'string'
      ? pi.latest_charge
      : pi.latest_charge?.id,
});

const permanent = (error: unknown) => {
  if (
    error instanceof Stripe.errors.StripeInvalidRequestError ||
    error instanceof Stripe.errors.StripePermissionError ||
    error instanceof Stripe.errors.StripeCardError
  ) {
    return new PermanentPaymentError((error as Error).message);
  }
  return error;
};

export const createStripeGateway = ({
  secretKey,
  webhookSecret,
}: {
  secretKey: string;
  webhookSecret: string;
}): PaymentGateway => {
  const stripe = new Stripe(secretKey, {
    apiVersion: '2026-07-29.dahlia',
    // Network retries reuse the idempotency key, so they are safe.
    maxNetworkRetries: 2,
    timeout: 10_000,
  });

  return {
    async createIntent(input, idempotencyKey) {
      const pi = await stripe.paymentIntents
        .create(
          {
            amount: input.amountCents,
            currency: input.currency,
            transfer_group: input.transferGroup,
            metadata: input.metadata,
            automatic_payment_methods: {
              enabled: true,
              allow_redirects: 'never',
            },
          },
          { idempotencyKey }
        )
        .catch((e) => {
          throw permanent(e);
        });
      return toIntent(pi);
    },

    async retrieveIntent(id) {
      return toIntent(await stripe.paymentIntents.retrieve(id));
    },

    async cancelIntent(id) {
      try {
        await stripe.paymentIntents.cancel(id);
        return true;
      } catch (error) {
        const code = (error as { code?: string }).code;
        if (code === 'payment_intent_unexpected_state') return false;
        throw permanent(error);
      }
    },

    async refund(intentId, idempotencyKey) {
      const refund = await stripe.refunds
        .create({ payment_intent: intentId }, { idempotencyKey })
        .catch((e) => {
          throw permanent(e);
        });
      return { id: refund.id };
    },

    async settlement(chargeId) {
      const charge = await stripe.charges.retrieve(chargeId, {
        expand: ['balance_transaction'],
      });
      const balance = charge.balance_transaction;
      if (!balance || typeof balance === 'string') {
        throw new Error(`charge ${chargeId} has no balance transaction yet`);
      }
      return { currency: balance.currency, amountCents: balance.amount };
    },

    async transfer(input, idempotencyKey) {
      const transfer = await stripe.transfers
        .create(
          {
            amount: input.amountCents,
            currency: input.currency,
            destination: input.destination,
            source_transaction: input.sourceChargeId,
            transfer_group: input.transferGroup,
            metadata: input.metadata,
          },
          { idempotencyKey }
        )
        .catch((e) => {
          throw permanent(e);
        });
      return { id: transfer.id };
    },

    verifyWebhook(rawBody, signature) {
      const event = stripe.webhooks.constructEvent(
        rawBody,
        signature,
        webhookSecret
      );
      const object = event.data.object as { object?: string };
      if (object.object !== 'payment_intent') {
        return { id: event.id, type: event.type };
      }
      const pi = event.data.object as Stripe.PaymentIntent;
      return {
        id: event.id,
        type: event.type,
        intent: {
          ...toIntent(pi),
          metadata: pi.metadata,
          failureReason: pi.last_payment_error?.message,
        },
      };
    },
  };
};
