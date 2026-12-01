"use client";

import { useActionState, useEffect, useState } from "react";
import { PencilIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { SubmitButton } from "@/components/app/submit-button";
import { updateCustomRole, type ActionState } from "../actions";
import { CustomRoleFields, type CustomRoleTemplate } from "../custom-role-fields";

interface Props {
  employeeId: string;
  current: CustomRoleTemplate;
  departments: { key: string; label: string }[];
  emojis: readonly string[];
}

/** 직접 만든 직무 수정 — 저장하면 다음 업무(내일 아침 회의)부터 바뀐 정의로 일한다 */
export function CustomRoleForm({ employeeId, current, departments, emojis }: Props) {
  const [open, setOpen] = useState(false);
  const [state, action] = useActionState<ActionState, FormData>(async (prev, formData) => {
    const result = await updateCustomRole(employeeId, prev, formData);
    if (result.ok) setOpen(false);
    return result;
  }, {});

  useEffect(() => {
    if (state.error) toast.error(state.error);
    if (state.ok) {
      toast.success("직무 정의를 저장했어요. 다음 업무부터 적용돼요.");
    }
  }, [state]);

  if (!open) {
    return (
      <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)}>
        <PencilIcon /> 직무 수정
      </Button>
    );
  }
  return (
    <form action={action} className="grid gap-4">
      <CustomRoleFields initial={current} departments={departments} emojis={emojis} />
      <div className="flex gap-2">
        <SubmitButton pendingText="저장 중…">저장</SubmitButton>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
          취소
        </Button>
      </div>
    </form>
  );
}
