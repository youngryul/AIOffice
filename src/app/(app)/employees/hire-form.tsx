"use client";

import { useActionState, useEffect, useState } from "react";
import { SparklesIcon } from "lucide-react";
import { toast } from "sonner";
import { Field, Input, NativeSelect } from "@/components/ui/form-controls";
import { SubmitButton } from "@/components/app/submit-button";
import { hireEmployee, type ActionState } from "./actions";
import { CustomRoleFields, EMPTY_CUSTOM_ROLE, type CustomRoleTemplate } from "./custom-role-fields";

export type { CustomRoleTemplate };

interface Props {
  roles: { key: string; label: string }[];
  positions: { key: string; label: string }[];
  departments: { key: string; label: string }[];
  emojis: readonly string[];
  /** 예시 직무 + 이 회사에서 전에 만든 직무 (눌러서 채우기) */
  templates: CustomRoleTemplate[];
}

export function HireForm({ roles, positions, departments, emojis, templates }: Props) {
  const [role, setRole] = useState("");
  // 채용에 성공하면 직무 입력 칸을 비운다 (key 를 바꿔 새로 마운트)
  const [resetKey, setResetKey] = useState(0);
  const [state, action] = useActionState<ActionState, FormData>(async (prev, formData) => {
    const result = await hireEmployee(prev, formData);
    if (result.ok) setResetKey((k) => k + 1);
    return result;
  }, {});
  const isCustom = role === "custom";

  useEffect(() => {
    if (state.error) toast.error(state.error);
    if (state.ok) {
      toast.success("새 AI 직원을 채용했습니다!");
    }
  }, [state]);

  return (
    <form action={action} className="grid gap-4">
      <div className="grid gap-3 sm:grid-cols-4 sm:items-end">
        <Field label="역할">
          <NativeSelect name="role" required value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="" disabled>
              선택
            </option>
            {roles.map((r) => (
              <option key={r.key} value={r.key}>
                {r.label}
              </option>
            ))}
            <option disabled>──────────</option>
            <option value="custom">✨ 직무 직접 만들기…</option>
          </NativeSelect>
        </Field>
        <Field label="이름 (선택)">
          <Input name="name" placeholder="기본 이름 사용" maxLength={40} />
        </Field>
        <Field label="직급 (선택)">
          <NativeSelect name="position" defaultValue="">
            <option value="">역할 기본 직급</option>
            {positions.map((p) => (
              <option key={p.key} value={p.key}>
                {p.label}
              </option>
            ))}
          </NativeSelect>
        </Field>
        {isCustom ? null : <SubmitButton pendingText="채용 중…">채용하기</SubmitButton>}
      </div>

      {isCustom ? (
        <fieldset className="grid gap-4 rounded-2xl border-2 border-dashed bg-muted/30 p-4">
          <legend className="flex items-center gap-1.5 px-1 text-sm font-semibold">
            <SparklesIcon className="size-4 text-primary" /> 새 직무 정의
          </legend>
          <p className="-mt-2 text-xs text-muted-foreground">
            적어 준 내용이 이 직원의 업무 지시가 됩니다. 비서실장이 매일 아침 이 직무에 맞는 업무를 배정하고, 직원은 그날의 결과물을 만들어 보고해요.
          </p>
          <CustomRoleFields key={resetKey} initial={EMPTY_CUSTOM_ROLE} departments={departments} emojis={emojis} templates={templates} />
          <div>
            <SubmitButton pendingText="채용 중…">
              <SparklesIcon /> 이 직무로 채용하기
            </SubmitButton>
          </div>
        </fieldset>
      ) : null}
    </form>
  );
}
