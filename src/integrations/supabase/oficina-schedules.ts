// src/integrations/supabase/oficina-schedules.ts

import { supabase } from "@/integrations/supabase/client";
import { modeBCredArgs } from "@/utils/mode-b-creds";
import type {
  OficinaScheduleActivity,
  OficinaSchedule,
  OficinaScheduleFull,
  OficinaScheduleSession,
} from "@/types/oficina-schedule";

// ── Mappers ──────────────────────────────────────────────────────────────────

function mapActivity(row: any): OficinaScheduleActivity {
  return {
    id: row.id,
    sessionId: row.session_id,
    name: row.name,
    durationMinutes: row.duration_minutes ?? null,
    orderIndex: row.order_index,
    teacherId: row.teacher_id ?? null,
  };
}

function mapSchedule(row: any): OficinaSchedule {
  return {
    id: row.id,
    projectId: row.project_id,
    weekNumber: row.week_number,
    weekStartDate: row.week_start_date,
    createdBy: row.created_by ?? null,
    createdAt: row.created_at,
    sentAt: row.sent_at ?? null,
  };
}

function mapSession(row: any): OficinaScheduleSession {
  return {
    id: row.id,
    scheduleId: row.schedule_id,
    turmaId: row.turma_id,
    date: row.date,
    isHoliday: row.is_holiday,
  };
}

// ── Acesso por RPC com credencial (tabelas oficina_* não são mais abertas ao anon) ──

type OficinaPayload = {
  schedules: any[];
  sessions: any[];
  activities: any[];
};

async function oficinaRead(
  mode: "project_all" | "project_sent" | "schedule_full",
  args: { projectId?: string; scheduleId?: string }
): Promise<OficinaPayload | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.rpc("mode_b_oficina_read", {
    ...modeBCredArgs(),
    p_mode: mode,
    p_project_id: args.projectId ?? null,
    p_schedule_id: args.scheduleId ?? null,
  });
  if (error || !data) return null;
  return data as unknown as OficinaPayload;
}

async function oficinaWrite(op: string, payload: Record<string, unknown>): Promise<any | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.rpc("mode_b_oficina_write", {
    ...modeBCredArgs(),
    p_op: op,
    p_payload: payload,
  });
  if (error) return null;
  return data ?? null;
}

// ── Activities (per session) ──────────────────────────────────────────────────

/**
 * Save activities for a session.
 * Preserves IDs of existing activities.
 * Returns saved activities with their IDs.
 */
export async function saveSessionActivities(
  sessionId: string,
  drafts: {
    id: string | null;
    name: string;
    durationMinutes: number | null;
    orderIndex: number;
    teacherId: string | null;
  }[]
): Promise<OficinaScheduleActivity[]> {
  const rows = await oficinaWrite("save_activities", {
    session_id: sessionId,
    drafts: drafts.map((d) => ({
      id: d.id,
      name: d.name,
      duration_minutes: d.durationMinutes,
      order_index: d.orderIndex,
      teacher_id: d.teacherId,
    })),
  });
  return Array.isArray(rows) ? rows.map(mapActivity) : [];
}

// ── Schedules ─────────────────────────────────────────────────────────────────

export async function fetchSchedulesByProject(
  projectId: string
): Promise<OficinaSchedule[]> {
  const res = await oficinaRead("project_all", { projectId });
  return res ? res.schedules.map(mapSchedule) : [];
}

export async function createSchedule(
  projectId: string,
  weekNumber: number,
  weekStartDate: string,
  createdBy: string | null
): Promise<OficinaSchedule | null> {
  const row = await oficinaWrite("create_schedule", {
    project_id: projectId,
    week_number: weekNumber,
    week_start_date: weekStartDate,
    created_by: createdBy,
  });
  return row ? mapSchedule(row) : null;
}

export async function deleteSchedule(scheduleId: string): Promise<void> {
  await oficinaWrite("delete_schedule", { id: scheduleId });
}

/**
 * Duplicate a schedule: creates a new unsent draft for the next week,
 * copying all sessions (dates +7 days) and their activities.
 */
export async function duplicateSchedule(
  scheduleId: string
): Promise<OficinaSchedule | null> {
  const original = await fetchScheduleFull(scheduleId);
  if (!original) return null;

  // New schedule: next week
  const origStart = new Date(original.schedule.weekStartDate + "T12:00:00");
  origStart.setDate(origStart.getDate() + 7);
  const newStartDate = origStart.toISOString().slice(0, 10);
  const newWeekNumber = original.schedule.weekNumber + 1;

  const newSched = await oficinaWrite("create_schedule", {
    project_id: original.schedule.projectId,
    week_number: newWeekNumber,
    week_start_date: newStartDate,
    created_by: original.schedule.createdBy,
  });
  if (!newSched) return null;

  // Copy sessions and activities
  for (const session of original.sessions) {
    const origDate = new Date(session.date + "T12:00:00");
    origDate.setDate(origDate.getDate() + 7);
    const newDate = origDate.toISOString().slice(0, 10);

    const newSession = await oficinaWrite("create_session", {
      schedule_id: newSched.id,
      turma_id: session.turmaId,
      date: newDate,
      is_holiday: session.isHoliday,
    });
    if (!newSession) continue;

    const activities = original.activities
      .filter((a) => a.sessionId === session.id)
      .sort((a, b) => a.orderIndex - b.orderIndex);

    if (activities.length > 0) {
      await oficinaWrite("save_activities", {
        session_id: newSession.id,
        drafts: activities.map((a) => ({
          id: null,
          name: a.name,
          duration_minutes: a.durationMinutes,
          order_index: a.orderIndex,
          teacher_id: a.teacherId,
        })),
      });
    }
  }

  return mapSchedule(newSched);
}

export async function sendSchedule(scheduleId: string): Promise<void> {
  await oficinaWrite("send_schedule", { id: scheduleId });
}

/** Fetch all sent schedules for a project, fully populated with sessions + activities */
export async function fetchSentSchedulesFull(
  projectId: string
): Promise<OficinaScheduleFull[]> {
  const res = await oficinaRead("project_sent", { projectId });
  if (!res || res.schedules.length === 0) return [];

  return res.schedules.map((s: any) => ({
    schedule: mapSchedule(s),
    sessions: res.sessions.filter((ss: any) => ss.schedule_id === s.id).map(mapSession),
    activities: res.activities
      .filter((a: any) => res.sessions.some((ss: any) => ss.schedule_id === s.id && ss.id === a.session_id))
      .map(mapActivity),
  }));
}

export async function updateScheduleMeta(
  scheduleId: string,
  patch: { weekNumber?: number; weekStartDate?: string }
): Promise<void> {
  const payload: Record<string, unknown> = { id: scheduleId };
  if (patch.weekNumber !== undefined) payload.week_number = patch.weekNumber;
  if (patch.weekStartDate !== undefined) payload.week_start_date = patch.weekStartDate;
  await oficinaWrite("update_meta", payload);
}

// ── Sessions ──────────────────────────────────────────────────────────────────

export async function createSession(
  session: Omit<OficinaScheduleSession, "id">
): Promise<OficinaScheduleSession | null> {
  const row = await oficinaWrite("create_session", {
    schedule_id: session.scheduleId,
    turma_id: session.turmaId,
    date: session.date,
    is_holiday: session.isHoliday,
  });
  return row ? mapSession(row) : null;
}

export async function updateSessionHoliday(
  sessionId: string,
  isHoliday: boolean
): Promise<void> {
  await oficinaWrite("update_holiday", { id: sessionId, is_holiday: isHoliday });
}

export async function deleteSession(sessionId: string): Promise<void> {
  await oficinaWrite("delete_session", { id: sessionId });
}

// ── Full fetch ─────────────────────────────────────────────────────────────────

export async function fetchScheduleFull(
  scheduleId: string
): Promise<OficinaScheduleFull | null> {
  const res = await oficinaRead("schedule_full", { scheduleId });
  if (!res || res.schedules.length === 0) return null;

  return {
    schedule: mapSchedule(res.schedules[0]),
    sessions: res.sessions.map(mapSession),
    activities: res.activities.map(mapActivity),
  };
}
