import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { companyFromRequest } from "@/lib/services/api-auth";
import { TICK_SETTINGS_COLUMNS, tickCompany } from "@/lib/agents/workflow/scheduler";
import { errorMessage } from "@/lib/ai/errors";

// 밀린 단계를 진행하면 수 분 걸릴 수 있다
export const maxDuration = 300;

/**
 * REAL MODE: CEO 화면이 열려 있는 동안 1분마다 호출 → 근무 시간표에 맞춰 출근 · 단계 진행 · 퇴근.
 * cron(/api/cron/tick)과 같은 규칙(tickCompany)을 쓰고, 같은 단계는 잠금으로 한 번만 실행된다.
 * 브라우저를 닫아도 계속 돌리려면 Supabase Cron 을 설정한다 (README "Cron 설정").
 */
export async function POST() {
  const auth = await companyFromRequest();
  if (auth instanceof NextResponse) return auth;
  const db = createAdminClient();
  const { data: settings } = await db.from("aio_company_settings").select(TICK_SETTINGS_COLUMNS).eq("company_id", auth.companyId).single();
  if (!settings) return NextResponse.json({ error: "회사 설정을 찾을 수 없습니다." }, { status: 404 });
  if (settings.work_mode !== "REAL") return NextResponse.json({ error: "REAL MODE 가 아닙니다." }, { status: 400 });
  try {
    // 밀린 단계가 있으면 최대 2단계까지 이어서 (요청 1번이 너무 길어지지 않도록)
    const res = await tickCompany(db, settings, 2);
    return NextResponse.json({ run: res.run, plan: res.plan, actions: res.actions, aiEnabled: settings.ai_enabled });
  } catch (err) {
    return NextResponse.json({ error: errorMessage(err) }, { status: 400 });
  }
}
