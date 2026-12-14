/**
 * 타임존 유틸 (순수 함수). 회사 업무시간은 company_settings.timezone 기준이다.
 */

interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: number; // 0=Sun ... 6=Sat
}

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function zonedParts(date: Date, timeZone: string): ZonedParts {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    weekday: "short",
  });
  const parts: Record<string, string> = {};
  for (const p of fmt.formatToParts(date)) parts[p.type] = p.value;
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    second: Number(parts.second),
    weekday: WEEKDAYS[parts.weekday] ?? 0,
  };
}

/** 해당 시각의 타임존 offset (ms) */
function tzOffsetMs(date: Date, timeZone: string): number {
  const p = zonedParts(date, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/** 타임존의 벽시계 시각 → UTC Date */
export function zonedTimeToUtc(year: number, month: number, day: number, hour: number, minute: number, timeZone: string): Date {
  const guess = new Date(Date.UTC(year, month - 1, day, hour, minute));
  const offset = tzOffsetMs(guess, timeZone);
  const result = new Date(guess.getTime() - offset);
  // DST 경계 보정
  const offset2 = tzOffsetMs(result, timeZone);
  return offset2 === offset ? result : new Date(guess.getTime() - offset2);
}

export function dateInTz(date: Date, timeZone: string): string {
  const p = zonedParts(date, timeZone);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

export function timeInTz(date: Date, timeZone: string): string {
  const p = zonedParts(date, timeZone);
  return `${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}`;
}

export function startOfDayInTz(date: Date, timeZone: string): Date {
  const p = zonedParts(date, timeZone);
  return zonedTimeToUtc(p.year, p.month, p.day, 0, 0, timeZone);
}

export function startOfMonthInTz(date: Date, timeZone: string): Date {
  const p = zonedParts(date, timeZone);
  return zonedTimeToUtc(p.year, p.month, 1, 0, 0, timeZone);
}

/** "HH:MM" 비교용 분 단위 값 */
export function minutesOf(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

export function isValidTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** 그 날짜가 속한 달의 1일 (YYYY-MM-01, 회사 타임존 기준). 월간 성과 면담의 "달" 단위 키 */
export function monthStartInTz(date: Date, timeZone: string): string {
  const p = zonedParts(date, timeZone);
  return `${p.year}-${String(p.month).padStart(2, "0")}-01`;
}

/** 회사 타임존 기준 오늘이 매월 1일인가 */
export function isFirstOfMonthInTz(date: Date, timeZone: string): boolean {
  return zonedParts(date, timeZone).day === 1;
}

/** YYYY-MM-DD 에 n개월을 더한 달의 1일 (YYYY-MM-01) */
export function addMonths(isoDate: string, months: number): string {
  const [y, m] = isoDate.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + months, 1));
  return d.toISOString().slice(0, 10);
}

/** 그 달의 마지막 날 (YYYY-MM-DD) */
export function monthEnd(isoDate: string): string {
  return addDays(addMonths(isoDate, 1), -1);
}

/**
 * 월간 성과 면담이 돌아보는 기간 = 면담 달의 직전 한 달 (회사 타임존 자정 기준).
 * 예: 12월 면담(2026-12-01) → 11/1 00:00 ~ 12/1 00:00
 */
export function reviewPeriodOf(monthStart: string, timeZone: string): { from: Date; to: Date; month: string } {
  const prev = addMonths(monthStart, -1);
  const [py, pm] = prev.split("-").map(Number);
  const [y, m] = monthStart.split("-").map(Number);
  return { from: zonedTimeToUtc(py, pm, 1, 0, 0, timeZone), to: zonedTimeToUtc(y, m, 1, 0, 0, timeZone), month: prev };
}

/** n일 전 시각 (ISO). 렌더 함수 안에서 Date.now() 를 직접 부르지 않기 위한 헬퍼 */
export function daysAgoIso(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString();
}
