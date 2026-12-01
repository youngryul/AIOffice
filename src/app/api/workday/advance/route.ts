import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { companyFromRequest } from "@/lib/services/api-auth";
import { advanceRun } from "@/lib/agents/workflow/engine";
import { errorMessage } from "@/lib/ai/errors";
import { isStageDue, resolveSchedule } from "@/lib/schedule";
import { timeInTz } from "@/lib/time";
import type { WorkflowStage } from "@/lib/types/domain";

// 한 단계(병렬 리서치 + 웹 검색)가 수 분 걸릴 수 있다
export const maxDuration = 300;

const Body = z.object({ runId: z.string().uuid() });

/** Run 을 한 단계 진행한다 (클라이언트가 done 이 될 때까지 반복 호출) */
export async function POST(request: Request) {
  const auth = await companyFromRequest();
  if (auth instanceof NextResponse) return auth;
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "runId 가 필요합니다." }, { status: 400 });
  const db = createAdminClient();
  // REAL MODE Run 은 시간표가 된 단계만 진행한다 (화면이 열려 있다고 하루 업무를 한꺼번에 돌리지 않도록)
  const { data: run } = await db.from("aio_workday_runs").select("*").eq("id", parsed.data.runId).eq("company_id", auth.companyId).maybeSingle();
  if (run?.mode === "REAL" && run.status === "running") {
    const { data: s } = await db.from("aio_company_settings").select("timezone, schedule").eq("company_id", auth.companyId).single();
    if (s && !isStageDue(run.stage as WorkflowStage, resolveSchedule(s.schedule), timeInTz(new Date(), s.timezone))) {
      return NextResponse.json({ run, advanced: false, waiting: true });
    }
  }
  try {
    // companyId 로 범위를 제한하므로 다른 회사의 runId 를 보내도 진행되지 않는다
    const result = await advanceRun(db, auth.companyId, parsed.data.runId);
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json({ error: errorMessage(err) }, { status: 400 });
  }
}
