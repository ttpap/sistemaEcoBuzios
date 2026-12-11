import { supabase } from "@/integrations/supabase/client";
import type { CoordinatorRegistration } from "@/types/coordinator";
import {
  mapCoordinatorRowToModel,
  mapCoordinatorModelToRow,
} from "@/integrations/supabase/mappers";
import { getModeBStaffCreds } from "@/utils/staff-creds";

// Modo B: tabela não é mais legível por anon; RPC devolve só nome/foto dos demais coordenadores.
async function fetchCoordinatorRowsModeB(): Promise<any[] | null> {
  const creds = getModeBStaffCreds();
  if (!creds) return null;
  const { data, error } = await supabase.rpc("mode_b_list_coordinators", {
    p_login: creds.login,
    p_password: creds.password,
  });
  if (error || !Array.isArray(data)) return [];
  return data as any[];
}

export async function fetchCoordinators(): Promise<CoordinatorRegistration[]> {
  if (!supabase) return [];

  const modeB = await fetchCoordinatorRowsModeB();
  if (modeB) return modeB.map(mapCoordinatorRowToModel);

  const { data, error } = await supabase
    .from("coordinators")
    .select("*")
    .order("registration_date", { ascending: false });

  if (error || !data) return [];
  return data.map(mapCoordinatorRowToModel);
}

export async function fetchCoordinatorById(id: string): Promise<CoordinatorRegistration | null> {
  if (!supabase) return null;

  const modeB = await fetchCoordinatorRowsModeB();
  if (modeB) {
    const row = modeB.find((r) => r.id === id);
    return row ? mapCoordinatorRowToModel(row) : null;
  }

  const { data, error } = await supabase.from("coordinators").select("*").eq("id", id).maybeSingle();
  if (error || !data) return null;
  return mapCoordinatorRowToModel(data);
}

export async function upsertCoordinator(input: CoordinatorRegistration) {
  if (!supabase) return;
  const row = mapCoordinatorModelToRow(input);
  const { error } = await supabase.from("coordinators").upsert(row);
  if (error) throw error;
}

export async function deleteCoordinator(id: string) {
  if (!supabase) return;
  const { error } = await supabase.from("coordinators").delete().eq("id", id);
  if (error) throw error;
}
