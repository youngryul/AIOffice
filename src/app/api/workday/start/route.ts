import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { companyFromRequest } from "@/lib/services/api-auth";
import { RunAlreadyActiveError, startRun } from "@/lib/agents/workflow/engine";
import { errorMessage } from "@/lib/ai/errors";

/** FAST MODE: "오늘 업무 실행" — 새 업무 사이클을 만든다. 단계 진행은 /api/workday/advance */
export async function POST() {
  const auth = await companyFromRequest();
  if (auth instanceof NextResponse) return auth;
  const db = createAdminClient();
  const { data: settings } = await db.from("aio_company_settings").select("work_mode").eq("company_id", auth.companyId).single();
  if (settings?.work_mode === "REAL") {
    return NextResponse.json({ error: "REAL MODE 에서는 근무 시간표에 맞춰 자동으로 출근 · 업무를 진행해요. 지금 바로 실행하려면 설정에서 FAST MODE 로 바꾸세요." }, { status: 400 });
  }
  try {
    const run = await startRun(db, auth.companyId, "FAST");
    return NextResponse.json({ run });
  } catch (err) {
    if (err instanceof RunAlreadyActiveError) return NextResponse.json({ run: err.run, resumed: true });
    return NextResponse.json({ error: errorMessage(err) }, { status: 400 });
  }
}
