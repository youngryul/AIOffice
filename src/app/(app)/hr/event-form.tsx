"use client";

import { useActionState, useEffect, useState } from "react";
import { toast } from "sonner";
import { Field, Input, NativeSelect } from "@/components/ui/form-controls";
import { SubmitButton } from "@/components/app/submit-button";
import { EVENT_CATALOG, type EventKind } from "@/lib/agents/prompts/company-event";
import { planEvent, type HrActionState } from "./actions";

const PLANNABLE = Object.values(EVENT_CATALOG).filter((e) => e.plannable);

export function EventForm({ points, defaultDate, minDate }: { points: number; defaultDate: string; minDate: string }) {
  const [state, action] = useActionState<HrActionState, FormData>(planEvent, {});
  const [kind, setKind] = useState<EventKind>("dinner");
  const def = EVENT_CATALOG[kind];
  useEffect(() => {
    if (state.error) toast.error(state.error);
    if (state.ok) toast.success("행사를 잡았어요. 그날 퇴근 후에 열려요.");
  }, [state]);
  return (
    <form action={action} className="grid gap-3">
      <div className="grid gap-3 sm:grid-cols-[1fr_10rem_auto] sm:items-end">
        <Field label="행사">
          <NativeSelect name="kind" value={kind} onChange={(e) => setKind(e.target.value as EventKind)}>
            {PLANNABLE.map((e) => (
              <option key={e.kind} value={e.kind} disabled={e.cost > points}>
                {e.emoji} {e.label} ({e.cost}점)
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="날짜">
          <Input type="date" name="date" defaultValue={defaultDate} min={minDate} required />
        </Field>
        <SubmitButton disabled={def.cost > points}>행사 잡기</SubmitButton>
      </div>
      <p className="text-xs text-muted-foreground">
        {def.description}. <b className="text-emerald-700 dark:text-emerald-400">득</b> {def.upside} · <b className="text-rose-700 dark:text-rose-400">실</b> {def.downside}
      </p>
    </form>
  );
}
