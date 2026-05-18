"use client";

import { useEffect, useState, useCallback } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle,
  Loader2,
  Plus,
  Trash2,
} from "lucide-react";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { PlainBadge } from "@/components/ui/badge";
import { formatMoney } from "@/lib/format";
import {
  extractVsDealTerms,
  submitVsSettlement,
} from "@/app/actions/settlement";
import { calculateVsDeal } from "@/lib/vsCalc";
import type { VsDealTerms, VsActuals, VsCalcResult } from "@/lib/vsCalc";
import type { Deal, Settlement, Recoup } from "@/db/schema";

// ─── Props ───────────────────────────────────────────────────────────────────

interface VsSettlementProps {
  deal: Deal;
  showId: string;
  grossBoxOffice: number;
  ticketingFees: number;
  expenses: number;
  hospitalityExpenses: number;
  ticketsSold: number;
  capacity: number | null;
  existingSettlement: Settlement | null;
  recoups: Recoup[];
}

// ─── Root component ───────────────────────────────────────────────────────────

export function VsSettlement({
  deal,
  showId,
  grossBoxOffice,
  ticketingFees,
  expenses,
  hospitalityExpenses,
  ticketsSold,
  capacity,
  existingSettlement,
  recoups,
}: VsSettlementProps) {
  const [step, setStep] = useState<"review" | "calculate" | "summary">(
    "review",
  );
  const [terms, setTerms] = useState<VsDealTerms | null>(null);
  const [actuals, setActuals] = useState<VsActuals>({
    grossBoxOffice,
    ticketingFees,
    expenses,
    hospitalityExpenses,
    ticketsSold,
    capacity,
  });
  const [calc, setCalc] = useState<VsCalcResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadTerms = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const extracted = await extractVsDealTerms(deal.dealNotesFreetext);
      setTerms(extracted);
    } catch {
      setError("Failed to read deal notes. You can enter terms manually.");
      setTerms({
        guarantee: deal.guaranteeAmount ?? 0,
        percentage: deal.percentage ?? 0,
        percentage_basis: deal.percentageBasis ?? "net",
        expense_cap: deal.expenseCap ?? null,
        hospitality_cap: deal.hospitalityCap ?? null,
        walkout_pot: { enabled: false, threshold: null, artist_share: 1.0 },
        ratchet: {
          enabled: false,
          threshold_pct_capacity: null,
          base_percentage: null,
          ratcheted_percentage: null,
        },
        performance_bonuses: [],
        warnings: [],
      });
    } finally {
      setLoading(false);
    }
  }, [deal]);

  useEffect(() => {
    loadTerms();
  }, [loadTerms]);

  if (step === "review") {
    return (
      <Screen1Review
        terms={terms}
        loading={loading}
        error={error}
        dealNotesFreetext={deal.dealNotesFreetext}
        onConfirm={(confirmed) => {
          setTerms(confirmed);
          setStep("calculate");
        }}
      />
    );
  }

  if (step === "calculate") {
    return (
      <Screen2Calculate
        terms={terms!}
        actuals={actuals}
        calc={calc}
        dealNotesFreetext={deal.dealNotesFreetext}
        onActualsChange={setActuals}
        onCalculate={() => setCalc(calculateVsDeal(terms!, actuals))}
        onBack={() => setStep("review")}
        onNext={() => setStep("summary")}
      />
    );
  }

  return (
    <Screen3Summary
      terms={terms!}
      actuals={actuals}
      calc={calc!}
      dealNotesFreetext={deal.dealNotesFreetext}
      showId={showId}
      existingSettlement={existingSettlement}
      recoups={recoups}
      onBack={() => setStep("calculate")}
    />
  );
}

// ─── Screen 1: Deal Review ────────────────────────────────────────────────────

function Screen1Review({
  terms,
  loading,
  error,
  dealNotesFreetext,
  onConfirm,
}: {
  terms: VsDealTerms | null;
  loading: boolean;
  error: string | null;
  dealNotesFreetext: string | null;
  onConfirm: (terms: VsDealTerms) => void;
}) {
  const [local, setLocal] = useState<VsDealTerms | null>(terms);

  useEffect(() => {
    if (terms && !local) setLocal(terms);
    else if (terms && local === null) setLocal(terms);
  }, [terms, local]);

  // Sync when terms arrive from extraction
  useEffect(() => {
    if (terms) setLocal(terms);
  }, [terms]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = <K extends keyof VsDealTerms>(k: K, v: VsDealTerms[K]) =>
    setLocal((prev) => (prev ? { ...prev, [k]: v } : prev));

  const setWalkout = <K extends keyof VsDealTerms["walkout_pot"]>(
    k: K,
    v: VsDealTerms["walkout_pot"][K],
  ) =>
    setLocal((prev) =>
      prev ? { ...prev, walkout_pot: { ...prev.walkout_pot, [k]: v } } : prev,
    );

  const setRatchet = <K extends keyof VsDealTerms["ratchet"]>(
    k: K,
    v: VsDealTerms["ratchet"][K],
  ) =>
    setLocal((prev) =>
      prev ? { ...prev, ratchet: { ...prev.ratchet, [k]: v } } : prev,
    );

  const addBonus = () =>
    setLocal((prev) =>
      prev
        ? {
            ...prev,
            performance_bonuses: [
              ...prev.performance_bonuses,
              { threshold: 0, threshold_type: "gross", amount: 0 },
            ],
          }
        : prev,
    );

  const removeBonus = (i: number) =>
    setLocal((prev) =>
      prev
        ? {
            ...prev,
            performance_bonuses: prev.performance_bonuses.filter(
              (_, idx) => idx !== i,
            ),
          }
        : prev,
    );

  const updateBonus = (
    i: number,
    field: keyof VsDealTerms["performance_bonuses"][number],
    value: string | number,
  ) =>
    setLocal((prev) =>
      prev
        ? {
            ...prev,
            performance_bonuses: prev.performance_bonuses.map((b, idx) =>
              idx === i ? { ...b, [field]: value } : b,
            ),
          }
        : prev,
    );

  if (loading) {
    return (
      <Card accent="brand">
        <CardContent className="py-12 flex flex-col items-center gap-3">
          <Loader2 className="h-6 w-6 text-brand-700 animate-spin" />
          <p className="text-[13px] text-ink-500">Reading deal notes…</p>
        </CardContent>
      </Card>
    );
  }

  if (!local) return null;

  return (
    <div className="space-y-5">
      {/* Step indicator */}
      <StepBar current={1} />

      {error && (
        <div className="rounded-lg border border-amber-200/80 bg-amber-50/60 p-4 flex gap-2.5">
          <AlertTriangle className="h-4 w-4 text-amber-700 mt-0.5 shrink-0" />
          <p className="text-[12.5px] text-amber-900">{error}</p>
        </div>
      )}

      {/* Warnings from extraction */}
      {local.warnings.length > 0 && (
        <div className="space-y-2">
          {local.warnings.map((w, i) => (
            <div
              key={i}
              className="rounded-lg border border-amber-200/80 bg-amber-50/60 p-4 flex gap-2.5"
            >
              <AlertTriangle className="h-4 w-4 text-amber-700 mt-0.5 shrink-0" />
              <p className="text-[12.5px] text-amber-900">{w}</p>
            </div>
          ))}
        </div>
      )}

      {/* Source notes */}
      {dealNotesFreetext && (
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Deal notes</CardTitle>
              <CardDescription>
                The freetext Mariana actually trusts. Extracted terms below — edit anything that looks wrong.
              </CardDescription>
            </div>
          </CardHeader>
          <CardContent>
            <div className="text-[12.5px] text-ink-800 bg-canvas-soft rounded-lg p-4 ring-1 ring-ink-200/60 leading-relaxed">
              {dealNotesFreetext}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Core terms */}
      <Card accent="brand">
        <CardHeader>
          <CardTitle>Core deal terms</CardTitle>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
            <EditField
              label="Guarantee"
              type="number"
              value={local.guarantee}
              onChange={(v) => set("guarantee", Number(v))}
              prefix="$"
            />
            <EditField
              label="Percentage"
              type="number"
              value={Math.round(local.percentage * 100)}
              onChange={(v) => set("percentage", Number(v) / 100)}
              suffix="%"
            />
            <div>
              <label className="eyebrow text-[10px] text-ink-500 mb-1.5 block">
                Percentage basis
              </label>
              <div className="flex gap-2">
                {(["net", "gross"] as const).map((b) => (
                  <button
                    key={b}
                    onClick={() => set("percentage_basis", b)}
                    className={[
                      "flex-1 h-9 rounded-lg text-[12.5px] font-medium ring-1 ring-inset transition-colors",
                      local.percentage_basis === b
                        ? "bg-brand-700 text-white ring-brand-800/20"
                        : "bg-white text-ink-700 ring-ink-200/80 hover:bg-ink-50",
                    ].join(" ")}
                  >
                    {b.charAt(0).toUpperCase() + b.slice(1)}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            <EditField
              label="Expense cap"
              type="number"
              value={local.expense_cap ?? ""}
              onChange={(v) => set("expense_cap", v === "" ? null : Number(v))}
              prefix="$"
              placeholder="None"
            />
            <EditField
              label="Hospitality cap"
              type="number"
              value={local.hospitality_cap ?? ""}
              onChange={(v) =>
                set("hospitality_cap", v === "" ? null : Number(v))
              }
              prefix="$"
              placeholder="None"
            />
          </div>
        </CardContent>
      </Card>

      {/* Walkout pot */}
      <Card>
        <CardHeader>
          <div>
            <CardTitle>Walkout pot</CardTitle>
            <CardDescription>
              Artist receives a share of gross above a threshold.
            </CardDescription>
          </div>
          <Toggle
            checked={local.walkout_pot.enabled}
            onChange={(v) => setWalkout("enabled", v)}
          />
        </CardHeader>
        {local.walkout_pot.enabled && (
          <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            <EditField
              label="Threshold (breakeven)"
              type="number"
              value={local.walkout_pot.threshold ?? ""}
              onChange={(v) =>
                setWalkout("threshold", v === "" ? null : Number(v))
              }
              prefix="$"
              placeholder="e.g. 5000"
            />
            <EditField
              label="Artist share above threshold"
              type="number"
              value={Math.round(local.walkout_pot.artist_share * 100)}
              onChange={(v) => setWalkout("artist_share", Number(v) / 100)}
              suffix="%"
            />
          </CardContent>
        )}
      </Card>

      {/* Ratchet */}
      <Card>
        <CardHeader>
          <div>
            <CardTitle>Ratchet</CardTitle>
            <CardDescription>
              Percentage escalates when ticket sales exceed a capacity threshold.
            </CardDescription>
          </div>
          <Toggle
            checked={local.ratchet.enabled}
            onChange={(v) => setRatchet("enabled", v)}
          />
        </CardHeader>
        {local.ratchet.enabled && (
          <CardContent className="grid grid-cols-1 sm:grid-cols-3 gap-5">
            <EditField
              label="Capacity threshold"
              type="number"
              value={
                local.ratchet.threshold_pct_capacity != null
                  ? Math.round(local.ratchet.threshold_pct_capacity * 100)
                  : ""
              }
              onChange={(v) =>
                setRatchet(
                  "threshold_pct_capacity",
                  v === "" ? null : Number(v) / 100,
                )
              }
              suffix="% sold"
              placeholder="e.g. 80"
            />
            <EditField
              label="Base percentage"
              type="number"
              value={
                local.ratchet.base_percentage != null
                  ? Math.round(local.ratchet.base_percentage * 100)
                  : ""
              }
              onChange={(v) =>
                setRatchet(
                  "base_percentage",
                  v === "" ? null : Number(v) / 100,
                )
              }
              suffix="%"
            />
            <EditField
              label="Ratcheted percentage"
              type="number"
              value={
                local.ratchet.ratcheted_percentage != null
                  ? Math.round(local.ratchet.ratcheted_percentage * 100)
                  : ""
              }
              onChange={(v) =>
                setRatchet(
                  "ratcheted_percentage",
                  v === "" ? null : Number(v) / 100,
                )
              }
              suffix="%"
            />
          </CardContent>
        )}
      </Card>

      {/* Performance bonuses */}
      <Card>
        <CardHeader>
          <div>
            <CardTitle>Performance bonuses</CardTitle>
            <CardDescription>
              Flat bonuses triggered by gross revenue or attendance.
            </CardDescription>
          </div>
          <Button variant="secondary" size="sm" onClick={addBonus}>
            <Plus className="h-3.5 w-3.5" /> Add bonus
          </Button>
        </CardHeader>
        {local.performance_bonuses.length > 0 && (
          <CardContent className="space-y-4">
            {local.performance_bonuses.map((b, i) => (
              <div key={i} className="grid grid-cols-[1fr_1fr_1fr_auto] gap-3 items-end">
                <div>
                  <label className="eyebrow text-[10px] text-ink-500 mb-1.5 block">
                    Type
                  </label>
                  <select
                    value={b.threshold_type}
                    onChange={(e) =>
                      updateBonus(i, "threshold_type", e.target.value)
                    }
                    className="w-full h-9 rounded-lg text-[12.5px] text-ink-900 ring-1 ring-inset ring-ink-200/80 bg-white px-3 focus:outline-none focus:ring-brand-700"
                  >
                    <option value="gross">Gross revenue</option>
                    <option value="attendance">Attendance</option>
                  </select>
                </div>
                <EditField
                  label="Threshold"
                  type="number"
                  value={b.threshold}
                  onChange={(v) => updateBonus(i, "threshold", Number(v))}
                  prefix={b.threshold_type === "gross" ? "$" : ""}
                  placeholder="0"
                />
                <EditField
                  label="Bonus amount"
                  type="number"
                  value={b.amount}
                  onChange={(v) => updateBonus(i, "amount", Number(v))}
                  prefix="$"
                />
                <button
                  onClick={() => removeBonus(i)}
                  className="mb-0.5 h-9 w-9 flex items-center justify-center rounded-lg text-ink-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </CardContent>
        )}
      </Card>

      <div className="flex justify-end pt-2">
        <Button
          variant="brand"
          size="lg"
          onClick={() => onConfirm(local)}
        >
          Confirm Terms <ArrowRight className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}

// ─── Screen 2: Settlement Calculation ────────────────────────────────────────

function Screen2Calculate({
  terms,
  actuals,
  calc,
  dealNotesFreetext,
  onActualsChange,
  onCalculate,
  onBack,
  onNext,
}: {
  terms: VsDealTerms;
  actuals: VsActuals;
  calc: VsCalcResult | null;
  dealNotesFreetext: string | null;
  onActualsChange: (a: VsActuals) => void;
  onCalculate: () => void;
  onBack: () => void;
  onNext: () => void;
}) {
  const setActual = <K extends keyof VsActuals>(k: K, v: VsActuals[K]) =>
    onActualsChange({ ...actuals, [k]: v });

  return (
    <div className="space-y-5">
      <StepBar current={2} />

      {/* Deal terms reference */}
      <Card>
        <CardHeader>
          <CardTitle>Deal terms</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-[12.5px]">
            <TermLine label="Guarantee" value={formatMoney(terms.guarantee)} />
            <TermLine label="Percentage" value={`${Math.round(terms.percentage * 100)}% of ${terms.percentage_basis}`} />
            {terms.expense_cap != null && <TermLine label="Expense cap" value={formatMoney(terms.expense_cap)} />}
            {terms.hospitality_cap != null && <TermLine label="Hospitality cap" value={formatMoney(terms.hospitality_cap)} />}
            {terms.walkout_pot.enabled && terms.walkout_pot.threshold != null && (
              <TermLine label="Walkout pot" value={`${Math.round(terms.walkout_pot.artist_share * 100)}% above ${formatMoney(terms.walkout_pot.threshold)}`} />
            )}
            {terms.ratchet.enabled && terms.ratchet.threshold_pct_capacity != null && (
              <TermLine label="Ratchet" value={`${Math.round(terms.ratchet.base_percentage! * 100)}% → ${Math.round(terms.ratchet.ratcheted_percentage! * 100)}% at ${Math.round(terms.ratchet.threshold_pct_capacity * 100)}% sold`} />
            )}
            {terms.performance_bonuses.length > 0 && (
              <TermLine label="Bonuses" value={`${terms.performance_bonuses.length} bonus${terms.performance_bonuses.length === 1 ? "" : "es"}`} />
            )}
          </div>
          {dealNotesFreetext && (
            <div className="mt-4">
              <div className="eyebrow text-[10px] text-ink-500 mb-2">Deal notes</div>
              <div className="text-[12.5px] text-ink-800 bg-canvas-soft rounded-lg p-4 ring-1 ring-ink-200/60 leading-relaxed">
                {dealNotesFreetext}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Actuals inputs */}
      <Card accent="brand">
        <CardHeader>
          <div>
            <CardTitle>Actuals</CardTitle>
            <CardDescription>
              Pre-filled from the database. Edit if you need to override.
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
            <EditField
              label="Gross box office"
              type="number"
              value={actuals.grossBoxOffice}
              onChange={(v) => setActual("grossBoxOffice", Number(v))}
              prefix="$"
            />
            <EditField
              label="Ticketing fees"
              type="number"
              value={actuals.ticketingFees}
              onChange={(v) => setActual("ticketingFees", Number(v))}
              prefix="$"
            />
            <EditField
              label="Expenses (passed through)"
              type="number"
              value={actuals.expenses}
              onChange={(v) => setActual("expenses", Number(v))}
              prefix="$"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
            <EditField
              label="Hospitality expenses"
              type="number"
              value={actuals.hospitalityExpenses}
              onChange={(v) => setActual("hospitalityExpenses", Number(v))}
              prefix="$"
            />
            <EditField
              label="Tickets sold"
              type="number"
              value={actuals.ticketsSold}
              onChange={(v) => setActual("ticketsSold", Number(v))}
            />
            <EditField
              label="Venue capacity"
              type="number"
              value={actuals.capacity ?? ""}
              onChange={(v) =>
                setActual("capacity", v === "" ? null : Number(v))
              }
              placeholder="Unknown"
            />
          </div>
        </CardContent>
      </Card>

      <div className="flex justify-center">
        <Button variant="brand" size="lg" onClick={onCalculate}>
          Calculate
        </Button>
      </div>

      {/* Calculation result */}
      {calc && (
        <>
          {/* Hero number */}
          <div className="text-center py-8">
            <div className="eyebrow text-[10px] text-ink-400 mb-3">
              Artist gets (before recoups)
            </div>
            <div
              className="text-[72px] font-mono tabular font-bold text-ink-900 leading-none"
              style={{ letterSpacing: "-0.03em" }}
            >
              {formatMoney(calc.totalToArtist)}
            </div>
            <div className="text-[12px] text-ink-400 mt-2">
              max(guarantee {formatMoney(terms.guarantee)}, % share)
            </div>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Settlement worksheet</CardTitle>
            </CardHeader>
            <CardContent className="divide-y divide-ink-100/80">
              {calc.steps.map((step, i) => (
                <CalcRow key={i} label={step.label} value={step.value} note={step.note} />
              ))}
              <div className="flex items-baseline justify-between py-3 font-semibold">
                <span className="text-[13px] text-ink-900">Artist gets (before recoups)</span>
                <span className="text-[18px] font-mono tabular text-ink-900">
                  {formatMoney(calc.totalToArtist)}
                </span>
              </div>
            </CardContent>
          </Card>

          <div className="flex justify-between pt-2">
            <Button variant="ghost" onClick={onBack}>
              <ArrowLeft className="h-4 w-4" /> Edit Terms
            </Button>
            <Button variant="brand" size="lg" onClick={onNext}>
              Review Summary <ArrowRight className="h-4 w-4" />
            </Button>
          </div>
        </>
      )}

      {!calc && (
        <div className="flex justify-start pt-2">
          <Button variant="ghost" onClick={onBack}>
            <ArrowLeft className="h-4 w-4" /> Edit Terms
          </Button>
        </div>
      )}
    </div>
  );
}

// ─── Screen 3: Settlement Summary ────────────────────────────────────────────

function Screen3Summary({
  terms,
  actuals,
  calc,
  dealNotesFreetext,
  showId,
  existingSettlement,
  recoups,
  onBack,
}: {
  terms: VsDealTerms;
  actuals: VsActuals;
  calc: VsCalcResult;
  dealNotesFreetext: string | null;
  showId: string;
  existingSettlement: Settlement | null;
  recoups: Recoup[];
  onBack: () => void;
}) {
  const router = useRouter();
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const recoupTotal = recoups
    .filter((r) => r.status === "agreed")
    .reduce((s, r) => s + r.amount, 0);
  const totalAfterRecoups = calc.totalToArtist - recoupTotal;

  const handleSubmit = async () => {
    setSubmitting(true);
    try {
      await submitVsSettlement(showId, terms, calc, actuals);
      setSubmitted(true);
      router.refresh();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      <StepBar current={3} />

      {/* Hero number */}
      <div className="text-center py-8">
        <div className="eyebrow text-[10px] text-ink-400 mb-3">
          Total to artist
        </div>
        <div
          className="text-[72px] font-mono tabular font-bold text-ink-900 leading-none"
          style={{ letterSpacing: "-0.03em" }}
        >
          {formatMoney(totalAfterRecoups)}
        </div>
        {recoupTotal > 0 && (
          <div className="text-[12px] text-ink-400 mt-2">
            {formatMoney(calc.totalToArtist)} before recoups · {formatMoney(recoupTotal)} recouped
          </div>
        )}
      </div>

      {/* Full worksheet */}
      <Card accent="brand">
        <CardHeader>
          <CardTitle>Settlement worksheet</CardTitle>
          <CardDescription>Every step, traceable to the deal terms.</CardDescription>
        </CardHeader>
        <CardContent className="divide-y divide-ink-100/80">
          {calc.steps.map((step, i) => (
            <CalcRow key={i} label={step.label} value={step.value} note={step.note} />
          ))}
          <div className="flex items-baseline justify-between py-3 font-semibold">
            <span className="text-[13px] text-ink-900">Artist gets (before recoups)</span>
            <span className="text-[18px] font-mono tabular text-ink-900">
              {formatMoney(calc.totalToArtist)}
            </span>
          </div>
          {recoupTotal > 0 && (
            <div className="flex items-baseline justify-between py-2.5 text-rose-700">
              <span className="text-[13px]">Agreed recoups</span>
              <span className="text-[13.5px] font-mono tabular">
                − {formatMoney(recoupTotal)}
              </span>
            </div>
          )}
          {recoupTotal > 0 && (
            <div className="flex items-baseline justify-between py-3 font-bold">
              <span className="text-[13px] text-ink-900">Total to artist</span>
              <span className="text-[20px] font-mono tabular text-ink-900">
                {formatMoney(totalAfterRecoups)}
              </span>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Confirmed deal terms summary */}
      <Card>
        <CardHeader>
          <CardTitle>Confirmed deal terms</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-[12.5px]">
            <TermLine label="Guarantee" value={formatMoney(terms.guarantee)} />
            <TermLine label="Percentage" value={`${Math.round(terms.percentage * 100)}% of ${terms.percentage_basis}`} />
            {terms.expense_cap != null && <TermLine label="Expense cap" value={formatMoney(terms.expense_cap)} />}
            {terms.hospitality_cap != null && <TermLine label="Hospitality cap" value={formatMoney(terms.hospitality_cap)} />}
            {terms.walkout_pot.enabled && terms.walkout_pot.threshold != null && (
              <TermLine label="Walkout pot" value={`${Math.round(terms.walkout_pot.artist_share * 100)}% above ${formatMoney(terms.walkout_pot.threshold)}`} />
            )}
            {terms.ratchet.enabled && terms.ratchet.threshold_pct_capacity != null && (
              <TermLine label="Ratchet" value={`${Math.round(terms.ratchet.base_percentage! * 100)}% → ${Math.round(terms.ratchet.ratcheted_percentage! * 100)}% at ${Math.round(terms.ratchet.threshold_pct_capacity * 100)}% sold`} />
            )}
          </div>
          {dealNotesFreetext && (
            <div className="mt-4">
              <div className="eyebrow text-[10px] text-ink-500 mb-2">Deal notes</div>
              <div className="text-[12.5px] text-ink-800 bg-canvas-soft rounded-lg p-4 ring-1 ring-ink-200/60 leading-relaxed">
                {dealNotesFreetext}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Recoups (read-only display) */}
      {recoups.length > 0 && (
        <Card accent={recoups.some(r => r.status === "disputed") ? "rose" : undefined}>
          <CardHeader>
            <CardTitle>Recoups</CardTitle>
            <PlainBadge variant="default">{formatMoney(recoupTotal)} agreed</PlainBadge>
          </CardHeader>
          <CardContent className="divide-y divide-ink-100/80">
            {recoups.map((r) => (
              <div key={r.id} className="py-3 flex items-center justify-between gap-3">
                <div>
                  <div className="text-[13px] text-ink-900">{r.label}</div>
                  <div className="text-[11.5px] text-ink-400 mt-0.5">{r.category.replace(/_/g, " ")}</div>
                </div>
                <div className="flex items-center gap-3">
                  {r.status === "disputed" ? (
                    <PlainBadge variant="rose">Disputed</PlainBadge>
                  ) : r.status === "withdrawn" ? (
                    <PlainBadge variant="default">Withdrawn</PlainBadge>
                  ) : (
                    <PlainBadge variant="brand">Agreed</PlainBadge>
                  )}
                  <span className="text-[13px] font-mono tabular text-ink-900">{formatMoney(r.amount)}</span>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <div className="flex justify-between pt-2">
        <Button variant="ghost" onClick={onBack}>
          <ArrowLeft className="h-4 w-4" /> Edit Calculation
        </Button>

        {submitted ? (
          <div className="flex items-center gap-2 text-[13px] text-brand-700 font-medium">
            <CheckCircle className="h-4 w-4" />
            Submitted for signoff
          </div>
        ) : (
          <Button
            variant="brand"
            size="lg"
            onClick={handleSubmit}
            disabled={submitting}
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" /> Submitting…
              </>
            ) : (
              "Submit for Signoff"
            )}
          </Button>
        )}
      </div>
    </div>
  );
}

// ─── Shared sub-components ────────────────────────────────────────────────────

function StepBar({ current }: { current: 1 | 2 | 3 }) {
  const steps = [
    { n: 1, label: "Deal Review" },
    { n: 2, label: "Calculation" },
    { n: 3, label: "Summary" },
  ];
  return (
    <div className="flex items-center gap-0 mb-2">
      {steps.map((s, i) => (
        <div key={s.n} className="flex items-center gap-0">
          <div className="flex items-center gap-2">
            <div
              className={[
                "w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-semibold ring-2",
                s.n < current
                  ? "bg-brand-700 ring-brand-700 text-white"
                  : s.n === current
                    ? "bg-brand-50 ring-brand-700 text-brand-700"
                    : "bg-white ring-ink-200/80 text-ink-300",
              ].join(" ")}
            >
              {s.n < current ? (
                <CheckCircle className="h-3.5 w-3.5" />
              ) : (
                s.n
              )}
            </div>
            <span
              className={[
                "text-[12px] font-medium",
                s.n === current ? "text-ink-900" : "text-ink-400",
              ].join(" ")}
            >
              {s.label}
            </span>
          </div>
          {i < steps.length - 1 && (
            <div className="mx-3 h-px w-8 bg-ink-200/80" />
          )}
        </div>
      ))}
    </div>
  );
}

function EditField({
  label,
  type,
  value,
  onChange,
  prefix,
  suffix,
  placeholder,
}: {
  label: string;
  type: "number" | "text";
  value: string | number;
  onChange: (v: string) => void;
  prefix?: string;
  suffix?: string;
  placeholder?: string;
}) {
  return (
    <div>
      <label className="eyebrow text-[10px] text-ink-500 mb-1.5 block">
        {label}
      </label>
      <div className="relative flex items-center">
        {prefix && (
          <span className="absolute left-3 text-[12.5px] text-ink-400 pointer-events-none">
            {prefix}
          </span>
        )}
        <input
          type={type}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className={[
            "w-full h-9 rounded-lg text-[12.5px] text-ink-900 bg-white",
            "ring-1 ring-inset ring-ink-200/80 focus:ring-brand-700 focus:outline-none",
            "transition-shadow",
            prefix ? "pl-6 pr-3" : suffix ? "pl-3 pr-8" : "px-3",
          ].join(" ")}
        />
        {suffix && (
          <span className="absolute right-3 text-[12.5px] text-ink-400 pointer-events-none">
            {suffix}
          </span>
        )}
      </div>
    </div>
  );
}

function Toggle({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <button
      onClick={() => onChange(!checked)}
      className={[
        "relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent",
        "transition-colors duration-200 focus:outline-none",
        checked ? "bg-brand-700" : "bg-ink-200",
      ].join(" ")}
    >
      <span
        className={[
          "pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow ring-0 transition duration-200",
          checked ? "translate-x-4" : "translate-x-0",
        ].join(" ")}
      />
    </button>
  );
}

function CalcRow({
  label,
  value,
  note,
}: {
  label: string;
  value: number;
  note?: string;
}) {
  const isNotApplicable = note === "Not applicable" || note?.startsWith("Not applicable");
  return (
    <div className="flex items-baseline justify-between py-2.5">
      <div>
        <div className={["text-[13px]", isNotApplicable ? "text-ink-300" : "text-ink-600"].join(" ")}>
          {label}
        </div>
        {note && (
          <div className="text-[11.5px] text-ink-400 mt-0.5 max-w-md leading-snug">
            {note}
          </div>
        )}
      </div>
      <div className={["text-[13.5px] font-mono tabular", isNotApplicable ? "text-ink-300" : "text-ink-900"].join(" ")}>
        {isNotApplicable ? "—" : formatMoney(value)}
      </div>
    </div>
  );
}

function TermLine({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-[10px] text-ink-500 mb-0.5">{label}</div>
      <div className="text-[12.5px] text-ink-900 font-medium">{value}</div>
    </div>
  );
}
