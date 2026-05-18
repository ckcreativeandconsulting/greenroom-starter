export type VsDealTerms = {
  guarantee: number;
  percentage: number; // decimal, e.g. 0.85
  percentage_basis: "net" | "gross";
  expense_cap: number | null;
  hospitality_cap: number | null;
  walkout_pot: {
    enabled: boolean;
    threshold: number | null;
    artist_share: number; // 1.0 = 100%
  };
  ratchet: {
    enabled: boolean;
    threshold_pct_capacity: number | null;
    base_percentage: number | null;
    ratcheted_percentage: number | null;
  };
  performance_bonuses: {
    threshold: number;
    threshold_type: "gross" | "attendance";
    amount: number;
  }[];
  warnings: string[];
};

export type VsActuals = {
  grossBoxOffice: number;
  ticketingFees: number;
  expenses: number;             // total passed-through (absorbedByVenue excluded)
  hospitalityExpenses: number;  // hospitality subset of expenses (for cap enforcement)
  ticketsSold: number;
  capacity: number | null;
};

export type VsCalcStep = {
  label: string;
  value: number;
  note?: string;
};

export type VsCalcResult = {
  steps: VsCalcStep[];
  totalToArtist: number;
};

export function calculateVsDeal(
  terms: VsDealTerms,
  actuals: VsActuals,
): VsCalcResult {
  const steps: VsCalcStep[] = [];

  // Step 1: Gross Box Office
  const gross = actuals.grossBoxOffice;
  steps.push({ label: "Step 1 · Gross box office", value: gross });

  // Step 2: Ticketing Fees
  const fees = actuals.ticketingFees;
  steps.push({ label: "Step 2 · Ticketing fees", value: fees });

  // Step 3: Net Box Office
  const net = gross - fees;
  steps.push({ label: "Step 3 · Net box office", value: net, note: "Gross − Fees" });

  // When a walkout pot is active, the percentage share and the walkout pot cover
  // non-overlapping slices of gross. The % applies only to gross BELOW the walkout
  // threshold; the walkout covers everything above it. Without this split, the
  // dollars above the threshold would be counted twice (once in the net % calc,
  // once in the walkout), producing an artist payout larger than gross.
  const walkoutActive =
    terms.walkout_pot.enabled &&
    terms.walkout_pot.threshold != null &&
    gross > terms.walkout_pot.threshold;

  const grossBelowThreshold = walkoutActive ? terms.walkout_pot.threshold! : gross;
  const grossAboveThreshold = walkoutActive ? gross - terms.walkout_pot.threshold! : 0;

  // Prorate fees proportionally across the split
  const feesBelowThreshold = gross > 0 ? fees * (grossBelowThreshold / gross) : fees;
  const netBelowThreshold = grossBelowThreshold - feesBelowThreshold;

  // Step 4: Allowable Expenses (applied to below-threshold net; skipped if gross basis)
  // Formula: hospitality is capped first, then the overall expense cap is a ceiling on the total.
  //   hospCapped = min(actualHosp, hospitality_cap ?? actualHosp)
  //   subtotal   = nonHospExpenses + hospCapped
  //   allowable  = expense_cap != null ? min(subtotal, expense_cap) : subtotal
  let allowableExpenses = 0;
  if (terms.percentage_basis === "net") {
    const hosp = actuals.hospitalityExpenses;
    const nonHosp = actuals.expenses - hosp;
    const hospCapped =
      terms.hospitality_cap != null
        ? Math.min(hosp, terms.hospitality_cap)
        : hosp;
    const subtotal = nonHosp + hospCapped;
    allowableExpenses =
      terms.expense_cap != null
        ? Math.min(subtotal, terms.expense_cap)
        : subtotal;

    const notes: string[] = [];

    // Always show the raw breakdown so the worksheet is self-contained
    notes.push(`${fmt(nonHosp)} non-hosp + ${fmt(hosp)} hospitality`);

    // Hospitality cap — always show if set, whether binding or not
    if (terms.hospitality_cap != null) {
      if (hosp > terms.hospitality_cap)
        notes.push(`hospitality capped at ${fmt(terms.hospitality_cap)} (actual ${fmt(hosp)}) → ${fmt(hospCapped)} allowed`);
      else
        notes.push(`hospitality cap ${fmt(terms.hospitality_cap)} not reached`);
    }

    // Overall expense cap — always show if set, whether binding or not
    if (terms.expense_cap != null) {
      if (subtotal > terms.expense_cap)
        notes.push(`overall expense cap ${fmt(terms.expense_cap)} applied (subtotal was ${fmt(subtotal)})`);
      else
        notes.push(`expense cap ${fmt(terms.expense_cap)} not reached`);
    }

    steps.push({
      label: "Step 4 · Allowable expenses",
      value: allowableExpenses,
      note: notes.join(" · "),
    });
  } else {
    steps.push({
      label: "Step 4 · Allowable expenses",
      value: 0,
      note: "Not applicable — percentage basis is gross",
    });
  }

  // Step 5: Net After Expenses
  let netAfterExpenses = netBelowThreshold;
  if (terms.percentage_basis === "net") {
    netAfterExpenses = Math.max(0, netBelowThreshold - allowableExpenses);
    steps.push({
      label: "Step 5 · Net after expenses",
      value: netAfterExpenses,
      note: walkoutActive
        ? `Net on gross below walkout threshold (${fmt(grossBelowThreshold)}) − expenses`
        : "Net box office − Allowable expenses",
    });
  } else {
    steps.push({
      label: "Step 5 · Net after expenses",
      value: 0,
      note: "Not applicable — percentage basis is gross",
    });
  }

  // Step 6: Base Artist Share (% applies only to the below-threshold basis)
  const basis = terms.percentage_basis === "gross" ? grossBelowThreshold : netAfterExpenses;
  const baseShare = basis * terms.percentage;
  steps.push({
    label: "Step 6 · Base artist share",
    value: baseShare,
    note: walkoutActive
      ? `${terms.percentage_basis === "gross" ? "Gross below walkout threshold" : "Net after expenses (below walkout threshold)"} × ${pct(terms.percentage)}`
      : `${terms.percentage_basis === "gross" ? "Gross" : "Net after expenses"} × ${pct(terms.percentage)}`,
  });

  // Step 7: Apply Ratchet
  let ratchetShare = baseShare;
  if (
    terms.ratchet.enabled &&
    terms.ratchet.threshold_pct_capacity != null &&
    terms.ratchet.ratcheted_percentage != null &&
    actuals.capacity != null &&
    actuals.capacity > 0
  ) {
    const fillRate = actuals.ticketsSold / actuals.capacity;
    if (fillRate > terms.ratchet.threshold_pct_capacity) {
      ratchetShare = basis * terms.ratchet.ratcheted_percentage;
      steps.push({
        label: "Step 7 · Ratchet applied",
        value: ratchetShare,
        note: `${pct(fillRate)} sold > ${pct(terms.ratchet.threshold_pct_capacity)} threshold → recalculate at ${pct(terms.ratchet.ratcheted_percentage)}`,
      });
    } else {
      steps.push({
        label: "Step 7 · Ratchet",
        value: baseShare,
        note: `${pct(fillRate)} sold ≤ ${pct(terms.ratchet.threshold_pct_capacity)} threshold — base rate applies`,
      });
    }
  } else {
    steps.push({
      label: "Step 7 · Ratchet",
      value: baseShare,
      note: terms.ratchet.enabled
        ? "Enabled but missing threshold or capacity data"
        : "Not applicable",
    });
  }

  // Step 8: Walkout Pot (covers gross ABOVE threshold — non-overlapping with % share)
  let walkoutAmount = 0;
  if (terms.walkout_pot.enabled && terms.walkout_pot.threshold != null) {
    if (walkoutActive) {
      walkoutAmount = grossAboveThreshold * terms.walkout_pot.artist_share;
      steps.push({
        label: "Step 8 · Walkout pot",
        value: walkoutAmount,
        note: `Gross above ${fmt(terms.walkout_pot.threshold)} = ${fmt(grossAboveThreshold)} × ${pct(terms.walkout_pot.artist_share)} (separate from % share above)`,
      });
    } else {
      steps.push({
        label: "Step 8 · Walkout pot",
        value: 0,
        note: `Gross ${fmt(gross)} did not exceed threshold ${fmt(terms.walkout_pot.threshold)}`,
      });
    }
  } else {
    steps.push({
      label: "Step 8 · Walkout pot",
      value: 0,
      note: terms.walkout_pot.enabled
        ? "Enabled but threshold is missing"
        : "Not applicable",
    });
  }

  // Step 9: Performance Bonuses
  let bonusTotal = 0;
  const bonusLines: VsCalcStep[] = [];
  for (const bonus of terms.performance_bonuses) {
    if (bonus.threshold_type === "gross" && gross > bonus.threshold) {
      bonusTotal += bonus.amount;
      bonusLines.push({
        label: `Step 9 · Bonus (gross > ${fmt(bonus.threshold)})`,
        value: bonus.amount,
        note: `Gross ${fmt(gross)} > threshold ${fmt(bonus.threshold)}`,
      });
    } else if (
      bonus.threshold_type === "attendance" &&
      actuals.ticketsSold > bonus.threshold
    ) {
      bonusTotal += bonus.amount;
      bonusLines.push({
        label: `Step 9 · Bonus (attendance > ${bonus.threshold})`,
        value: bonus.amount,
        note: `${actuals.ticketsSold} tickets > threshold ${bonus.threshold}`,
      });
    } else {
      bonusLines.push({
        label: `Step 9 · Bonus (${bonus.threshold_type} > ${bonus.threshold_type === "gross" ? fmt(bonus.threshold) : bonus.threshold}) — not triggered`,
        value: 0,
        note:
          bonus.threshold_type === "gross"
            ? `Gross ${fmt(gross)} ≤ threshold ${fmt(bonus.threshold)}`
            : `${actuals.ticketsSold} tickets ≤ threshold ${bonus.threshold}`,
      });
    }
  }
  if (bonusLines.length === 0) {
    steps.push({ label: "Step 9 · Performance bonuses", value: 0, note: "None on this deal" });
  } else {
    steps.push(...bonusLines);
  }

  // Step 10: Total Percentage Share
  const totalPctShare = ratchetShare + walkoutAmount + bonusTotal;
  steps.push({
    label: "Step 10 · Total percentage share",
    value: totalPctShare,
    note: "Ratchet share + Walkout + Bonuses",
  });

  // Step 11: Artist Gets (guarantee vs % share)
  const artistGets = Math.max(terms.guarantee, totalPctShare);
  steps.push({
    label: "Step 11 · Artist gets",
    value: artistGets,
    note:
      artistGets === terms.guarantee
        ? `Guarantee ${fmt(terms.guarantee)} > % share ${fmt(totalPctShare)} — guarantee applies`
        : `% share ${fmt(totalPctShare)} > guarantee ${fmt(terms.guarantee)} — % share applies`,
  });

  // Step 12: Recoups note (applied in UI, not here)
  steps.push({
    label: "Step 12 · Recoups",
    value: 0,
    note: "Subtracted separately — see recoups section below",
  });

  return { steps, totalToArtist: artistGets };
}

function fmt(n: number): string {
  return n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
}

function pct(n: number): string {
  return `${(n * 100).toFixed(0)}%`;
}
