import "server-only";
import { CustomWorkOutputSchema, DesignOutputSchema, TechReviewOutputSchema } from "@/lib/agents/schemas";
import { designPrompt, techReviewPrompt, type DesignTarget } from "@/lib/agents/prompts/build";
import { toStoredDesignGuide, toStoredTechReview } from "@/lib/agents/build-design";
import { customWorkPrompt } from "@/lib/agents/prompts/custom";
import { parseCustomRole } from "@/lib/agents/custom-role";
import { recentTrends } from "@/lib/tools/trendSearch";
import { score100 } from "@/lib/agents/scoring";
import { toJson } from "@/lib/supabase/json";
import type { AgentEmployee } from "../../agent";
import type { WorkflowContext } from "../context";
import { ensureTask, failTask, updateTask, validIndex } from "../helpers";

/** 한 번에 검토하는 최대 개수 — 단계 시간 제한(300s) 안에 끝나도록 */
const MAX_TECH_REVIEWS = 3;
const MAX_DESIGN_GUIDES = 3;

/**
 * 개발 · 디자인 단계 (콘텐츠 기획 다음, 임원 회의 전).
 * 개발자 · 디자이너 · 직접 만든 직무 직원은 서로의 결과를 쓰지 않으므로 동시에 일한다. 한 명이 실패해도 다른 사람의 결과는 남는다.
 */
export async function buildDesignStage(ctx: WorkflowContext) {
  const developer = ctx.byRole("developer");
  const designer = ctx.byRole("designer");
  const customs = ctx.allByRole("custom");
  if (!developer && !designer && !customs.length) {
    ctx.log("개발자 · 디자이너 · 직접 만든 직무 직원이 없어 이 단계를 건너뜁니다.");
    return;
  }
  await Promise.all([
    developer ? techReview(ctx, developer) : null,
    designer ? designGuides(ctx, designer) : null,
    ...customs.map((e) => customWork(ctx, e)),
  ]);
}

/** 개발자: 오늘 나온 사업 기회 + CEO 가 '개발' 단계로 올렸지만 아직 검토 안 된 기회 → 기술 검토 */
async function techReview(ctx: WorkflowContext, developer: AgentEmployee) {
  const fields = "id, title, status, problem, solution, product_idea, target_user, business_model, difficulty, development_time";
  const [promoted, today] = await Promise.all([
    ctx.db
      .from("aio_opportunities")
      .select(fields)
      .eq("company_id", ctx.company.id)
      .in("status", ["BUILD", "VALIDATING"])
      .is("tech_review", null)
      .order("opportunity_score", { ascending: false })
      .limit(MAX_TECH_REVIEWS),
    ctx.db
      .from("aio_opportunities")
      .select(fields)
      .eq("company_id", ctx.company.id)
      .eq("run_id", ctx.run.id)
      .order("opportunity_score", { ascending: false })
      .limit(MAX_TECH_REVIEWS),
  ]);
  // CEO 가 개발 단계로 올린 건을 먼저, 그다음 오늘 나온 기회 (중복 제거)
  const seen = new Set<string>();
  const targets = [...(promoted.data ?? []), ...(today.data ?? [])].filter((o) => !seen.has(o.id) && seen.add(o.id)).slice(0, MAX_TECH_REVIEWS);
  if (!targets.length) {
    ctx.log(`🛠️ ${developer.name}: 검토할 사업 기회가 없어 기술 검토를 건너뜁니다.`);
    return;
  }

  const task = await ensureTask(ctx, {
    employeeId: developer.id,
    taskType: "engineering",
    title: "사업 기회 기술 검토 · MVP 설계",
    description: `사업 기회 ${targets.length}건을 실제로 만들 수 있는지 검토하고 MVP 범위와 개발 기간을 정한다.`,
    department: developer.row.department,
  });
  await updateTask(ctx.db, ctx.company.id, task.id, { status: "WORKING", started_at: new Date().toISOString() });
  await developer.setStatus("working", task.id);

  try {
    const { output } = await developer.run({
      purpose: "tech_review",
      taskId: task.id,
      schema: TechReviewOutputSchema,
      schemaName: "tech_review",
      include: ["company", "ceoPreferences", "memory", "projects"],
      taskPrompt: techReviewPrompt({ opportunities: targets }),
    });
    await developer.setStatus("writing", task.id);

    const now = new Date();
    const by = { id: developer.id, name: developer.name };
    const done = new Set<number>();
    for (const r of output.reviews) {
      const i = validIndex(r.opportunity_index, targets.length);
      if (i === null || done.has(i)) continue;
      done.add(i);
      const { error } = await ctx.db
        .from("aio_opportunities")
        .update({ tech_review: toJson(toStoredTechReview(r, by, now)) })
        .eq("id", targets[i].id)
        .eq("company_id", ctx.company.id);
      if (error) throw new Error(`기술 검토 저장 실패: ${error.message}`);
    }

    await ctx.db.from("aio_task_results").insert({
      company_id: ctx.company.id,
      task_id: task.id,
      employee_id: developer.id,
      stage: "engineering",
      output,
      summary: output.summary,
      confidence: score100(output.confidence),
      review_status: "passed",
      model: developer.model,
    });
    await updateTask(ctx.db, ctx.company.id, task.id, { status: "DONE", completed_at: new Date().toISOString() });
    ctx.log(`🛠️ ${developer.name}: 사업 기회 ${done.size}건 기술 검토`);
  } catch (err) {
    await failTask(ctx, task, err);
  } finally {
    await developer.setStatus("working", null);
  }
}

/** 디자이너: 오늘 기획된 콘텐츠 중 점수 높은 순 → 디자인 가이드 */
async function designGuides(ctx: WorkflowContext, designer: AgentEmployee) {
  const { data } = await ctx.db
    .from("aio_content_ideas")
    .select("id, title, platform, hook, angle, body")
    .eq("company_id", ctx.company.id)
    .eq("run_id", ctx.run.id)
    .is("design_guide", null)
    .order("total_score", { ascending: false })
    .limit(MAX_DESIGN_GUIDES);
  const ideas = data ?? [];
  if (!ideas.length) {
    ctx.log(`🎨 ${designer.name}: 오늘 기획된 콘텐츠가 없어 디자인 가이드를 건너뜁니다.`);
    return;
  }

  const task = await ensureTask(ctx, {
    employeeId: designer.id,
    taskType: "design",
    title: "오늘 콘텐츠 디자인 가이드 작성",
    description: `콘텐츠 ${ideas.length}건의 컬러 · 레이아웃 · 썸네일 · 이미지 프롬프트를 정한다.`,
    department: designer.row.department,
  });
  await updateTask(ctx.db, ctx.company.id, task.id, { status: "WORKING", started_at: new Date().toISOString() });
  await designer.setStatus("writing", task.id);

  try {
    const { output } = await designer.run({
      purpose: "design_guide",
      taskId: task.id,
      schema: DesignOutputSchema,
      schemaName: "design_guide",
      include: ["company", "ceoPreferences", "memory"],
      taskPrompt: designPrompt({
        ideas: ideas.map((c) => ({ ...c, body: (c.body ?? {}) as DesignTarget["body"] })),
        brandTopics: ctx.company.brandTopics,
      }),
    });

    const now = new Date();
    const by = { id: designer.id, name: designer.name };
    const done = new Set<number>();
    for (const g of output.guides) {
      const i = validIndex(g.idea_index, ideas.length);
      if (i === null || done.has(i)) continue;
      done.add(i);
      const { error } = await ctx.db
        .from("aio_content_ideas")
        .update({ design_guide: toJson(toStoredDesignGuide(g, by, now)) })
        .eq("id", ideas[i].id)
        .eq("company_id", ctx.company.id);
      if (error) throw new Error(`디자인 가이드 저장 실패: ${error.message}`);
    }

    await ctx.db.from("aio_task_results").insert({
      company_id: ctx.company.id,
      task_id: task.id,
      employee_id: designer.id,
      stage: "design",
      output,
      summary: output.summary,
      confidence: score100(output.confidence),
      review_status: "passed",
      model: designer.model,
    });
    await updateTask(ctx.db, ctx.company.id, task.id, { status: "DONE", completed_at: new Date().toISOString() });
    ctx.log(`🎨 ${designer.name}: 콘텐츠 ${done.size}건 디자인 가이드`);
  } catch (err) {
    await failTask(ctx, task, err);
  } finally {
    await designer.setStatus("working", null);
  }
}

/**
 * 직접 만든 직무: CEO 가 정한 "매일 만들 결과물" 1건.
 * 오늘 나온 사업 기회 · 콘텐츠 · 트렌드를 재료로 쓰고, 결과는 task_results(stage = 'custom')에 남는다.
 */
async function customWork(ctx: WorkflowContext, employee: AgentEmployee) {
  const def = parseCustomRole(employee.row.custom_role);
  if (!def) {
    ctx.log(`✨ ${employee.name}: 직무 정의가 없어 오늘 업무를 건너뜁니다. 직원 화면에서 직무를 정의하세요.`);
    return;
  }

  const task = await ensureTask(ctx, {
    employeeId: employee.id,
    taskType: "custom",
    title: `${def.title} 정기 업무`,
    description: def.deliverable,
    department: employee.row.department,
  });
  await updateTask(ctx.db, ctx.company.id, task.id, { status: "WORKING", started_at: new Date().toISOString() });
  await employee.setStatus("working", task.id);

  try {
    const [opps, contents, trends] = await Promise.all([
      ctx.db
        .from("aio_opportunities")
        .select("title, problem, product_idea")
        .eq("company_id", ctx.company.id)
        .eq("run_id", ctx.run.id)
        .order("opportunity_score", { ascending: false })
        .limit(5),
      ctx.db
        .from("aio_content_ideas")
        .select("title, platform, hook")
        .eq("company_id", ctx.company.id)
        .eq("run_id", ctx.run.id)
        .order("total_score", { ascending: false })
        .limit(5),
      recentTrends(ctx.db, ctx.company.id, { days: 2, limit: 8 }),
    ]);

    const { output } = await employee.run({
      purpose: "custom_work",
      taskId: task.id,
      schema: CustomWorkOutputSchema,
      schemaName: "custom_work",
      include: ["company", "ceoPreferences", "memory", "projects"],
      // 웹 검색은 직무 정의에서 켰고 직급이 허용할 때만 실제로 쓰인다 (resolveEmployeeTools)
      webSearchQueries: def.web_search ? [def.title, ...def.duties].slice(0, 3) : undefined,
      taskPrompt: customWorkPrompt(def, {
        task: { title: task.title, description: task.description },
        opportunities: opps.data ?? [],
        contents: contents.data ?? [],
        trends: trends.map((t) => ({ title: t.name, summary: t.summary })),
      }),
    });
    await employee.setStatus("writing", task.id);

    const { error } = await ctx.db.from("aio_task_results").insert({
      company_id: ctx.company.id,
      task_id: task.id,
      employee_id: employee.id,
      stage: "custom",
      output,
      summary: output.summary,
      confidence: score100(output.confidence),
      review_status: "passed",
      model: employee.model,
    });
    if (error) throw new Error(`결과물 저장 실패: ${error.message}`);
    await updateTask(ctx.db, ctx.company.id, task.id, { status: "DONE", completed_at: new Date().toISOString() });
    ctx.log(`${employee.row.avatar} ${employee.name} (${def.title}): ${output.deliverable_title}`);
  } catch (err) {
    await failTask(ctx, task, err);
  } finally {
    await employee.setStatus("working", null);
  }
}
