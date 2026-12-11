import { supabase } from "@/integrations/supabase/client";
import type { TeacherRegistration } from "@/types/teacher";
import { mapTeacherRowToModel, mapTeacherModelToRow } from "@/integrations/supabase/mappers";
import { getModeBStaffCreds } from "@/utils/staff-creds";

// Modo B (professor/coordenador): a tabela não é mais legível por anon; o servidor devolve
// só o que cada perfil pode ver (sem CPF/banco/hash de quem não é do seu projeto).
async function fetchTeacherRowsModeB(): Promise<any[] | null> {
  const creds = getModeBStaffCreds();
  if (!creds) return null;
  const { data, error } = await supabase.rpc("mode_b_list_teachers", {
    p_login: creds.login,
    p_password: creds.password,
  });
  if (error || !Array.isArray(data)) return [];
  return data as any[];
}

export async function fetchTeachers(): Promise<TeacherRegistration[]> {
  if (!supabase) return [];

  const modeB = await fetchTeacherRowsModeB();
  if (modeB) return modeB.map(mapTeacherRowToModel);

  const { data, error } = await supabase
    .from("teachers")
    .select("*")
    .order("registration_date", { ascending: false });

  if (!error && data && data.length) return data.map(mapTeacherRowToModel);

  if (error || !data) return [];
  return data.map(mapTeacherRowToModel);
}

export async function fetchTeachersWithMeta(): Promise<{ teachers: TeacherRegistration[]; error: any | null }> {
  if (!supabase) return { teachers: [], error: new Error("Supabase não está configurado.") };

  const modeB = await fetchTeacherRowsModeB();
  if (modeB) return { teachers: modeB.map(mapTeacherRowToModel), error: null };

  const { data, error } = await supabase
    .from("teachers")
    .select("*")
    .order("registration_date", { ascending: false });

  if (!error && data && data.length) {
    return { teachers: data.map(mapTeacherRowToModel), error: null };
  }

  if (error || !data) return { teachers: [], error: error || new Error("Sem dados") };
  return { teachers: data.map(mapTeacherRowToModel), error: null };
}

export async function fetchTeacherById(id: string): Promise<TeacherRegistration | null> {
  if (!supabase) return null;

  const modeB = await fetchTeacherRowsModeB();
  if (modeB) {
    const row = modeB.find((r) => r.id === id);
    return row ? mapTeacherRowToModel(row) : null;
  }

  const { data, error } = await supabase.from("teachers").select("*").eq("id", id).maybeSingle();
  if (error || !data) return null;
  return mapTeacherRowToModel(data);
}

export async function upsertTeacher(input: TeacherRegistration) {
  if (!supabase) return;
  const row = mapTeacherModelToRow(input);
  const { error } = await supabase.from("teachers").upsert(row);
  if (error) throw error;
}

export async function deleteTeacher(id: string) {
  if (!supabase) return;
  const { error } = await supabase.from("teachers").delete().eq("id", id);
  if (error) throw error;
}