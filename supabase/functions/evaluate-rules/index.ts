import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.48.1";

import { withSchedulerAuthorization } from "../_shared/scheduler-auth.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

serve(async (req) => {
  if (req.method === "OPTIONS")
    return new Response(null, { headers: corsHeaders });

  return withSchedulerAuthorization(req, Deno.env.get("AUTOPAY_CRON_SECRET"), async () => {
  try {
    // Use service role for backend processing
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    // Get all active scheduled rules that are due
    const { data: dueRules, error: fetchError } = await supabase
      .from("payment_rules")
      .select("*")
      .eq("is_active", true)
      .eq("rule_type", "scheduled")
      .lte("next_trigger_at", new Date().toISOString())
      .order("next_trigger_at", { ascending: true });

    if (fetchError) {
      throw fetchError;
    }

    const results: Record<string, unknown>[] = [];

    for (const rule of dueRules || []) {
      try {
        const actionConfig = rule.action_config as { recipient_email?: string; amount?: number; memo?: string; currency?: string };
        const triggerConfig = rule.trigger_config as { frequency?: string };

        // Queue the payment
        const { data: txData, error: txError } = await supabase
          .from("transaction_queue")
          .insert({
            user_id: rule.user_id,
            recipient_address: actionConfig.recipient_email,
            amount: actionConfig.amount,
            memo: actionConfig.memo || `AutoPay: ${rule.rule_name}`,
            metadata: {
              currency: actionConfig.currency,
              source: "autopay_rule",
              rule_id: rule.id,
              rule_name: rule.rule_name,
            },
            status: "pending",
            priority: 0,
          })
          .select()
          .single();

        if (txError) {
          results.push({
            rule_id: rule.id,
            success: false,
            error: "Failed to queue payment",
          });
          continue;
        }

        // Calculate next trigger
        const frequency = triggerConfig.frequency || "weekly";
        const nextTrigger = new Date();
        switch (frequency) {
          case "daily":
            nextTrigger.setDate(nextTrigger.getDate() + 1);
            break;
          case "weekly":
            nextTrigger.setDate(nextTrigger.getDate() + 7);
            break;
          case "biweekly":
            nextTrigger.setDate(nextTrigger.getDate() + 14);
            break;
          case "monthly":
            nextTrigger.setMonth(nextTrigger.getMonth() + 1);
            break;
        }

        // Update rule
        await supabase
          .from("payment_rules")
          .update({
            last_triggered_at: new Date().toISOString(),
            next_trigger_at: nextTrigger.toISOString(),
            execution_count: (rule.execution_count || 0) + 1,
          })
          .eq("id", rule.id);

        results.push({
          rule_id: rule.id,
          rule_name: rule.rule_name,
          success: true,
          transaction_id: txData.id,
          next_trigger: nextTrigger.toISOString(),
        });
      } catch (ruleError) {
        results.push({
          rule_id: rule.id,
          success: false,
          error: "Processing failed",
        });
      }
    }

    return new Response(
      JSON.stringify({
        processed: results.length,
        results,
        timestamp: new Date().toISOString(),
      }),
      {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  } catch (e) {
    return new Response(
      JSON.stringify({ error: "Internal server error" }),
      {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  }
  });
});
