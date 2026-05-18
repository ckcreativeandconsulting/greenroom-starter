"use server";

import Anthropic from "@anthropic-ai/sdk";
import { db } from "@/db";
import { settlements } from "@/db/schema";
import { eq } from "drizzle-orm";
import type { VsDealTerms, VsCalcResult, VsActuals } from "@/lib/vsCalc";

const EXTRACTION_PROMPT = `You are a music industry settlement assistant. Extract deal terms from the following deal note and return ONLY a JSON object with no explanation.

Deal note: "{deal_notes_freetext}"

Return this exact structure:
{
  "guarantee": number,
  "percentage": number,
  "percentage_basis": "net" | "gross",
  "expense_cap": number | null,
  "hospitality_cap": number | null,
  "walkout_pot": {
    "enabled": boolean,
    "threshold": number | null,
    "artist_share": number
  },
  "ratchet": {
    "enabled": boolean,
    "threshold_pct_capacity": number | null,
    "base_percentage": number | null,
    "ratcheted_percentage": number | null
  },
  "performance_bonuses": [
    { "threshold": number, "threshold_type": "gross" | "attendance", "amount": number }
  ],
  "warnings": [string]
}

Rules:
- If a term was renegotiated, extract the FINAL agreed term, not the original
- If something is ambiguous or contradictory, add a string to "warnings"
- If a field is not mentioned, use null
- Never guess. If you can't determine a value confidently, use null and add a warning`;

const EMPTY_TERMS: VsDealTerms = {
  guarantee: 0,
  percentage: 0,
  percentage_basis: "net",
  expense_cap: null,
  hospitality_cap: null,
  walkout_pot: { enabled: false, threshold: null, artist_share: 1.0 },
  ratchet: {
    enabled: false,
    threshold_pct_capacity: null,
    base_percentage: null,
    ratcheted_percentage: null,
  },
  performance_bonuses: [],
  warnings: [],
};

export async function extractVsDealTerms(
  dealNotesFreetext: string | null,
): Promise<VsDealTerms> {
  if (!dealNotesFreetext?.trim()) {
    return {
      ...EMPTY_TERMS,
      warnings: ["No deal notes found. All terms need to be entered manually."],
    };
  }

  const client = new Anthropic();
  const prompt = EXTRACTION_PROMPT.replace(
    "{deal_notes_freetext}",
    dealNotesFreetext,
  );

  try {
    const message = await client.messages.create({
      model: "claude-sonnet-4-6",
      max_tokens: 1024,
      messages: [{ role: "user", content: prompt }],
    });

    const text =
      message.content[0].type === "text" ? message.content[0].text : "";

    // Strip markdown code fences if Claude wrapped the JSON
    const cleaned = text
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```\s*$/, "")
      .trim();

    const parsed = JSON.parse(cleaned) as VsDealTerms;

    // Claude sometimes returns percentages as whole numbers (90) instead of
    // decimals (0.90) despite the prompt. Normalise anything > 1 to a decimal.
    const normPct = (v: number | null | undefined): number =>
      v == null ? 0 : v > 1 ? v / 100 : v;

    const walkout = parsed.walkout_pot ?? { enabled: false, threshold: null, artist_share: 1.0 };
    const ratchet = parsed.ratchet ?? { enabled: false, threshold_pct_capacity: null, base_percentage: null, ratcheted_percentage: null };

    return {
      guarantee: parsed.guarantee ?? 0,
      percentage: normPct(parsed.percentage),
      percentage_basis: parsed.percentage_basis ?? "net",
      expense_cap: parsed.expense_cap ?? null,
      hospitality_cap: parsed.hospitality_cap ?? null,
      walkout_pot: {
        enabled: walkout.enabled,
        threshold: walkout.threshold,
        artist_share: normPct(walkout.artist_share),
      },
      ratchet: {
        enabled: ratchet.enabled,
        threshold_pct_capacity: ratchet.threshold_pct_capacity != null && ratchet.threshold_pct_capacity > 1
          ? ratchet.threshold_pct_capacity / 100
          : ratchet.threshold_pct_capacity,
        base_percentage: normPct(ratchet.base_percentage),
        ratcheted_percentage: normPct(ratchet.ratcheted_percentage),
      },
      performance_bonuses: parsed.performance_bonuses ?? [],
      warnings: parsed.warnings ?? [],
    };
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "Unknown extraction error";
    return {
      ...EMPTY_TERMS,
      warnings: [
        `Extraction failed — please enter terms manually. (${msg})`,
      ],
    };
  }
}

export async function submitVsSettlement(
  showId: string,
  terms: VsDealTerms,
  calc: VsCalcResult,
  actuals: VsActuals,
): Promise<void> {
  const now = new Date();
  const calcJson = JSON.stringify({ terms, actuals, steps: calc.steps });
  const netBoxOffice = actuals.grossBoxOffice - actuals.ticketingFees;

  // Check if a settlement row already exists
  const existing = await db.query.settlements.findFirst({
    where: eq(settlements.showId, showId),
  });

  if (existing) {
    await db
      .update(settlements)
      .set({
        status: "submitted",
        submittedAt: now,
        draftedAt: existing.draftedAt ?? now,
        totalToArtist: calc.totalToArtist,
        calculationJson: calcJson,
        grossBoxOffice: actuals.grossBoxOffice,
        netBoxOffice,
        totalExpenses: actuals.expenses,
      })
      .where(eq(settlements.showId, showId));
  } else {
    await db.insert(settlements).values({
      id: crypto.randomUUID(),
      showId,
      status: "submitted",
      draftedAt: now,
      submittedAt: now,
      totalToArtist: calc.totalToArtist,
      calculationJson: calcJson,
      grossBoxOffice: actuals.grossBoxOffice,
      netBoxOffice,
      totalExpenses: actuals.expenses,
    });
  }
}
