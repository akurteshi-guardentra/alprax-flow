import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import Stripe from "https://esm.sh/stripe@12.18.0?target=deno";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3?target=deno";
import { secondStepMissing } from "../_shared/second-step.ts";
import { orderPaymentArgs, PaymentMismatchError } from "../_shared/order-payment-evidence.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// Stripe payment intent IDs start with "pi_"
const STRIPE_PI_REGEX = /^pi_[a-zA-Z0-9]{10,100}$/;
// UUID v4 format
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const logStep = (step: string, details?: unknown) => {
  const detailsStr = details ? ` - ${JSON.stringify(details)}` : '';
  console.log(`[CONFIRM-PAYMENT] ${step}${detailsStr}`);
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    logStep("Starting payment confirmation");

    const stripeKey = Deno.env.get("STRIPE_SECRET_KEY");
    if (!stripeKey) {
      throw new Error("Payment service not configured");
    }

    const supabaseClient = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
      { auth: { persistSession: false } }
    );

    // Authenticate user
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
        status: 401,
      });
    }

    const token = authHeader.replace("Bearer ", "");
    const { data: userData, error: userError } = await supabaseClient.auth.getUser(token);
    if (userError || !userData?.user) {
      return new Response(JSON.stringify({ error: "Authentication failed" }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
        status: 401,
      });
    }

    const user = userData.user;
    if (secondStepMissing(token, user)) {
      return new Response(JSON.stringify({ error: "Finish signing in with your code first" }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
        status: 403,
      });
    }
    logStep("User authenticated", { userId: user.id });

    // Parse and validate request body
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return new Response(JSON.stringify({ error: "Invalid JSON body" }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
        status: 400,
      });
    }

    const { paymentIntentId, orderId } = body as Record<string, unknown>;

    // Validate paymentIntentId format
    if (typeof paymentIntentId !== 'string' || !STRIPE_PI_REGEX.test(paymentIntentId)) {
      return new Response(JSON.stringify({ error: "Invalid payment intent ID format" }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
        status: 400,
      });
    }

    // Validate orderId format (UUID)
    if (typeof orderId !== 'string' || !UUID_REGEX.test(orderId)) {
      return new Response(JSON.stringify({ error: "Invalid order ID format" }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
        status: 400,
      });
    }

    logStep("Confirming payment", { paymentIntentId, orderId });

    const stripe = new Stripe(stripeKey, { apiVersion: "2023-10-16" });

    // Retrieve payment intent
    const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId, {
      expand: ["latest_charge"],
    });

    logStep("Payment intent retrieved", {
      status: paymentIntent.status,
      amount: paymentIntent.amount
    });

    // The database matches the payment to the order and writes the order and its
    // funding record together, at most once per payment.
    const { data: orderStatus, error: recordError } = await supabaseClient.rpc(
      "record_order_payment",
      orderPaymentArgs(user.id, orderId, paymentIntentId, paymentIntent),
    );

    if (recordError) {
      logStep("Error recording payment", { code: recordError.code, error: recordError.message });
      // P0001 is raised by the function itself when the records do not match.
      if (recordError.code === "P0001") throw new PaymentMismatchError();
      throw new Error("Failed to record payment");
    }

    logStep("Payment recorded", { orderId, status: orderStatus });

    return new Response(JSON.stringify({
      success: paymentIntent.status === 'succeeded',
      status: paymentIntent.status,
      orderId,
      amount: paymentIntent.amount / 100,
      currency: paymentIntent.currency,
    }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 200,
    });

  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : "An unexpected error occurred";
    logStep("ERROR", { message: errorMessage });

    if (error instanceof PaymentMismatchError) {
      return new Response(JSON.stringify({ error: "Payment could not be matched to this order." }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
        status: 409,
      });
    }

    return new Response(JSON.stringify({ error: "Payment confirmation failed. Please try again." }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 500,
    });
  }
});
