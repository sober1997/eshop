"use client";

import {
  Elements,
  PaymentElement,
  useElements,
  useStripe,
} from "@stripe/react-stripe-js";
import { loadStripe } from "@stripe/stripe-js";
import { Loader2 } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import axiosInstance from "apps/user-ui/src/utils/axiosInstance";

const publishableKey = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
const stripePromise = publishableKey ? loadStripe(publishableKey) : null;

// Pays for an order: asks payment-service for the order's PaymentIntent
// (created once per order, so reopening this is safe), then lets Stripe's
// Payment Element collect and confirm the card. The order becomes PAID
// when Stripe's webhook reaches the server, not when this form says so.
const PayForOrder = ({
  orderId,
  onPaid,
}: {
  orderId: string;
  onPaid: () => void;
}) => {
  const key = useRef(crypto.randomUUID());
  const [clientSecret, setClientSecret] = useState<string>();
  const [error, setError] = useState("");

  useEffect(() => {
    if (!stripePromise) return;
    axiosInstance
      .post(
        "/api/v1/payments",
        { orderId },
        { headers: { "Idempotency-Key": key.current } },
      )
      .then((res) => setClientSecret(res.data.data.clientSecret))
      .catch((e) =>
        setError(
          e?.response?.data?.error?.message ?? "Could not start the payment",
        ),
      );
  }, [orderId]);

  if (!stripePromise) {
    return (
      <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
        Card payments are not configured (set
        NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY).
      </p>
    );
  }
  if (error) {
    return (
      <p role="alert" className="text-sm text-red-600">
        {error}
      </p>
    );
  }
  if (!clientSecret) return <Loader2 className="h-5 w-5 animate-spin" />;
  return (
    <Elements stripe={stripePromise} options={{ clientSecret }}>
      <PaymentForm orderId={orderId} onPaid={onPaid} />
    </Elements>
  );
};

const PaymentForm = ({
  orderId,
  onPaid,
}: {
  orderId: string;
  onPaid: () => void;
}) => {
  const stripe = useStripe();
  const elements = useElements();
  const [paying, setPaying] = useState(false);
  const [error, setError] = useState("");

  const pay = async (event: FormEvent) => {
    event.preventDefault();
    if (!stripe || !elements) return;
    setPaying(true);
    setError("");
    const result = await stripe.confirmPayment({
      elements,
      redirect: "if_required",
      confirmParams: {
        return_url: `${window.location.origin}/orders/${orderId}`,
      },
    });
    if (result.error) {
      setError(result.error.message ?? "Payment failed");
      setPaying(false);
    } else {
      onPaid();
    }
  };

  return (
    <form onSubmit={pay} className="space-y-4">
      <PaymentElement />
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={!stripe || paying}
        className="flex min-h-12 w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700 disabled:bg-slate-300"
      >
        {paying && <Loader2 className="h-4 w-4 animate-spin" />}
        Pay now
      </button>
      <p className="text-xs text-slate-500">
        Test card: 4242 4242 4242 4242, any future date, any CVC.
      </p>
    </form>
  );
};

export default PayForOrder;
