import { api } from "./api";
import type { PlanId, PlanSummary } from "./plans";

export interface Order {
  orderId: string;
  amount: number;
  currency: string;
  keyId: string;
  plan: PlanId;
  seats: number | null;
}

export interface CheckoutSuccess {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}

const ws = (id: string) => `/workspaces/${encodeURIComponent(id)}/billing`;

export const billingApi = {
  /** Team needs `seats` (3 to 50); the API sets the price, never the browser. */
  createOrder: (workspaceId: string, plan: PlanId, seats?: number) =>
    api.post<Order>(
      `${ws(workspaceId)}/orders`,
      plan === "TEAM" ? { plan, seats } : { plan },
    ),
  verify: (workspaceId: string, payment: CheckoutSuccess) =>
    api.post<PlanSummary>(`${ws(workspaceId)}/verify`, payment),
};

const CHECKOUT_SRC = "https://checkout.razorpay.com/v1/checkout.js";

interface RazorpayInstance {
  open(): void;
  on(
    event: "payment.failed",
    cb: (r: { error: { description?: string } }) => void,
  ): void;
}
type RazorpayCtor = new (options: Record<string, unknown>) => RazorpayInstance;

let loading: Promise<RazorpayCtor> | null = null;

/** Loads Razorpay Checkout once, on first use (not on every page). */
export function loadCheckout(): Promise<RazorpayCtor> {
  const existing = (window as unknown as { Razorpay?: RazorpayCtor }).Razorpay;
  if (existing) return Promise.resolve(existing);
  loading ??= new Promise<RazorpayCtor>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = CHECKOUT_SRC;
    script.async = true;
    script.onload = () => {
      const ctor = (window as unknown as { Razorpay?: RazorpayCtor }).Razorpay;
      if (ctor) resolve(ctor);
      else reject(new Error("Razorpay Checkout didn't load."));
    };
    script.onerror = () => {
      loading = null;
      reject(
        new Error(
          "Couldn't load Razorpay Checkout. Check your connection or ad blocker and try again.",
        ),
      );
    };
    document.body.appendChild(script);
  });
  return loading;
}

export type CheckoutOutcome =
  | { kind: "paid"; payment: CheckoutSuccess }
  | { kind: "dismissed" }
  | { kind: "failed"; message: string };

/** Opens the Razorpay modal for an order and resolves with what happened. */
export async function openCheckout(
  order: Order,
  info: { name: string; description: string; email?: string },
): Promise<CheckoutOutcome> {
  const Razorpay = await loadCheckout();
  return new Promise<CheckoutOutcome>((resolve) => {
    let settled = false;
    const done = (outcome: CheckoutOutcome) => {
      if (settled) return;
      settled = true;
      resolve(outcome);
    };
    const rzp = new Razorpay({
      key: order.keyId,
      order_id: order.orderId,
      amount: order.amount,
      currency: order.currency,
      name: "Synapse",
      description: info.description,
      prefill: info.email ? { email: info.email } : undefined,
      notes: { workspace: info.name },
      theme: { color: "#8b5cf6" },
      handler: (payment: CheckoutSuccess) => done({ kind: "paid", payment }),
      modal: { ondismiss: () => done({ kind: "dismissed" }) },
    });
    // Razorpay keeps the modal open after a failure so the user can retry;
    // report it once and let ondismiss/handler settle the final outcome.
    rzp.on("payment.failed", (r) => {
      done({
        kind: "failed",
        message: r.error.description ?? "The payment failed. Please try again.",
      });
    });
    rzp.open();
  });
}
