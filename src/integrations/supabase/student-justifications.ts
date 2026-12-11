import { supabase } from "@/integrations/supabase/client";
import { getModeBStaffCreds } from "@/utils/staff-creds";
import { modeBCredParams } from "@/utils/mode-b-creds";

export type StudentJustification = {
  id: string;
  projectId: string;
  classId: string;
  studentId: string;
  date: string;    // YYYY-MM-DD — data de início
  endDate?: string; // YYYY-MM-DD — data de fim (inclusive). Se nulo = apenas o dia "date"
  message: string;
  createdAt: string;
};

function mapRow(row: any): StudentJustification {
  return {
    id: row.id,
    projectId: row.project_id,
    classId: row.class_id,
    studentId: row.student_id,
    date: row.date,
    endDate: row.end_date ?? undefined,
    message: row.message,
    createdAt: row.created_at,
  };
}

export async function fetchStudentJustificationsRemote(projectId: string) {
  if (!supabase) return [] as StudentJustification[];
  // Modo B (professor/coordenador): leitura por RPC com credencial; a tabela não é mais legível por anon.
  const creds = getModeBStaffCreds();
  if (creds) {
    const { data: rpcRows, error: rpcError } = await supabase.rpc("mode_b_project_justifications", {
      p_login: creds.login,
      p_password: creds.password,
      p_project_id: projectId,
    });
    if (rpcError || !Array.isArray(rpcRows)) return [];
    return (rpcRows as any[]).map(mapRow);
  }
  const { data, error } = await supabase
    .from("student_justifications")
    .select("*")
    .eq("project_id", projectId)
    .order("created_at", { ascending: false });
  if (error || !data) return [];
  return data.map(mapRow);
}

export async function fetchStudentJustificationsForClassMonthRemote(input: {
  projectId: string;
  classId: string;
  month: string; // YYYY-MM
}) {
  if (!supabase) return [] as StudentJustification[];

  // 1) Tentativa normal (RLS pode retornar vazio)
  const start = `${input.month}-01`;
  const end = new Date(`${input.month}-01T00:00:00Z`);
  end.setUTCMonth(end.getUTCMonth() + 1);
  const endYmd = end.toISOString().slice(0, 10);

  // Busca 30 dias antes do início do mês para capturar justificativas
  // com end_date que se estendem até este mês (ex: férias iniciadas no mês anterior).
  const extStart = new Date(`${start}T00:00:00Z`);
  extStart.setDate(extStart.getDate() - 30);
  const extStartYmd = extStart.toISOString().slice(0, 10);

  const { data, error } = await supabase
    .from("student_justifications")
    .select("*")
    .eq("project_id", input.projectId)
    .eq("class_id", input.classId)
    .gte("date", extStartYmd)
    .lt("date", endYmd)
    .order("created_at", { ascending: false });

  if (!error && Array.isArray(data) && data.length > 0) {
    return data.map(mapRow);
  }

  // 2) Fallback (Modo B): RPC SECURITY DEFINER.
  const { data: rpcData, error: rpcErr } = await supabase.rpc("mode_b_class_month_justifications", {
    p_project_id: input.projectId,
    p_class_id: input.classId,
    p_month: input.month,
    ...modeBCredParams(),
  });

  if (rpcErr || !rpcData) return [];

  return (rpcData as any[]).map((r) => ({
    id: r.id,
    projectId: input.projectId,
    classId: input.classId,
    studentId: r.student_id,
    date: r.ymd,
    endDate: r.end_ymd && r.end_ymd !== r.ymd ? r.end_ymd : undefined,
    message: r.message,
    createdAt: r.created_at,
  }));
}

export async function upsertStudentJustificationRemote(j: StudentJustification) {
  if (!supabase) return;
  // Usa RPC SECURITY DEFINER para funcionar no Modo B (sem JWT Supabase)
  const { error } = await supabase.rpc("mode_b_upsert_student_justification", {
    p_id: j.id,
    p_project_id: j.projectId,
    p_class_id: j.classId,
    p_student_id: j.studentId,
    p_date: j.date,
    p_end_date: j.endDate ?? j.date,
    p_message: j.message,
    ...modeBCredParams(),
  });
  if (error) throw error;
}