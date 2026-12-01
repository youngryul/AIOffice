"use client";

import { useState } from "react";
import { Field, Input, NativeSelect, Textarea } from "@/components/ui/form-controls";

/** 직무 정의 + 부서 + 아바타 (채용 폼의 "눌러서 채우기" 예시와 직원 화면의 수정 폼이 같이 쓴다) */
export interface CustomRoleTemplate {
  title: string;
  description: string;
  duties: string[];
  deliverable: string;
  web_search: boolean;
  department: string;
  avatar: string;
}

export const EMPTY_CUSTOM_ROLE: CustomRoleTemplate = {
  title: "",
  description: "",
  duties: [],
  deliverable: "",
  web_search: false,
  department: "operations",
  avatar: "🐻",
};

interface Props {
  initial: CustomRoleTemplate;
  departments: { key: string; label: string }[];
  emojis: readonly string[];
  /** 있으면 "눌러서 채우기" 칩을 보여 준다 */
  templates?: CustomRoleTemplate[];
}

/**
 * 직무 정의 입력 칸 (custom_title, custom_department, custom_description, custom_duties, custom_deliverable, custom_avatar, custom_web_search).
 * 상태는 안에서 관리한다 — 처음 값으로 되돌리려면 부모가 key 를 바꾼다.
 */
export function CustomRoleFields({ initial, departments, emojis, templates }: Props) {
  const [custom, setCustom] = useState<CustomRoleTemplate>(initial);
  const [duties, setDuties] = useState(initial.duties.join("\n"));

  const fill = (t: CustomRoleTemplate) => {
    setCustom(t);
    setDuties(t.duties.join("\n"));
  };
  const set = <K extends keyof CustomRoleTemplate>(key: K, value: CustomRoleTemplate[K]) => setCustom((c) => ({ ...c, [key]: value }));

  return (
    <>
      {templates?.length ? (
        <div className="flex flex-wrap items-center gap-1.5" aria-label="직무 예시">
          <span className="text-xs text-muted-foreground">눌러서 채우기:</span>
          {templates.map((t) => (
            <button
              key={t.title}
              type="button"
              onClick={() => fill(t)}
              className="rounded-full border-2 bg-card px-3 py-1 text-xs transition-colors hover:bg-accent hover:text-accent-foreground"
            >
              {t.avatar} {t.title}
            </button>
          ))}
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="직무명">
          <Input name="custom_title" required maxLength={40} placeholder="예: 마케터" value={custom.title} onChange={(e) => set("title", e.target.value)} />
        </Field>
        <Field label="부서">
          <NativeSelect name="custom_department" value={custom.department} onChange={(e) => set("department", e.target.value)}>
            {departments.map((d) => (
              <option key={d.key} value={d.key}>
                {d.label}
              </option>
            ))}
          </NativeSelect>
        </Field>
      </div>
      <Field label="이 직무가 하는 일">
        <Textarea
          name="custom_description"
          required
          maxLength={500}
          rows={2}
          placeholder="예: 우리가 만든 콘텐츠와 제품을 더 많은 사람에게 알릴 방법을 찾는다"
          value={custom.description}
          onChange={(e) => set("description", e.target.value)}
        />
      </Field>
      <Field label="주요 업무 (선택)" hint="줄바꿈이나 쉼표로 구분 · 최대 8개">
        <Textarea name="custom_duties" maxLength={1000} rows={3} placeholder={"채널별 홍보 문구 작성\n게시 시간 · 채널 추천\n경쟁 계정 반응 분석"} value={duties} onChange={(e) => setDuties(e.target.value)} />
      </Field>
      <Field label="매일 만들 결과물" hint="구체적일수록 결과물이 좋아져요">
        <Input
          name="custom_deliverable"
          required
          maxLength={300}
          placeholder="예: 오늘 콘텐츠를 홍보할 문구 3안과 올릴 채널 · 시간 제안"
          value={custom.deliverable}
          onChange={(e) => set("deliverable", e.target.value)}
        />
      </Field>

      <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
        <Field label="아바타">
          <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="아바타">
            <input type="hidden" name="custom_avatar" value={custom.avatar} />
            {emojis.map((em) => (
              <button
                key={em}
                type="button"
                role="radio"
                aria-checked={custom.avatar === em}
                onClick={() => set("avatar", em)}
                className={`flex size-9 items-center justify-center rounded-xl border-2 text-lg transition-transform hover:scale-110 ${custom.avatar === em ? "border-primary bg-accent" : "border-transparent bg-card"}`}
              >
                {em}
              </button>
            ))}
          </div>
        </Field>
        <label className="flex items-center gap-2 rounded-xl border-2 bg-card px-3 py-2 text-sm">
          <input type="checkbox" name="custom_web_search" checked={custom.web_search} onChange={(e) => set("web_search", e.target.checked)} className="size-4 accent-[var(--primary)]" />
          <span>
            웹 검색 사용
            <span className="block text-[11px] text-muted-foreground">최신 정보가 필요할 때만 · 직급이 허용해야 해요</span>
          </span>
        </label>
      </div>
    </>
  );
}
