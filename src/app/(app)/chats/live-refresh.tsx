"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** 대화 중인 방을 보고 있으면 5초마다 새 메시지를 다시 불러온다 (서버 컴포넌트 새로고침) */
export function LiveRefresh({ active, intervalMs = 5000 }: { active: boolean; intervalMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => router.refresh(), intervalMs);
    return () => clearInterval(id);
  }, [active, intervalMs, router]);
  return null;
}
