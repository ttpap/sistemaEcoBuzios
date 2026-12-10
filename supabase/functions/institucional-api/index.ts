// institucional-api — conteúdo público do app institucional EcoBúzios.
//
// GET, sem chave (deploy com verify_jwt = false). Devolve:
//   - numeros: só agregados (alunos, projetos, aulas, horas, presença %)
//   - por_projeto: nome + total de alunos de cada projeto ativo
//   - acoes: linhas publicadas de public.institucional_acoes
//
// LISTA BRANCA: nada de bairros, instituições, idades, escolaridade, gênero,
// editais ou qualquer dado individual. Quem quiser mais usa a public-stats-api
// (com x-api-key). Regra de privacidade: nunca dia/horário/local de aulas —
// ver `filtro.ts`.
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { citaHorarioDeAula } from "./filtro.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// Cache em memória por instância (padrão 10 min; secret INSTITUCIONAL_CACHE_TTL_SECONDS, 0 desliga).
const CACHE_TTL_MS = (Number(Deno.env.get("INSTITUCIONAL_CACHE_TTL_SECONDS") ?? "600") || 0) * 1000;
let cache: { at: number; body: Promise<string> } | null = null;

const MAX_ACOES = 50;

type AcaoRow = {
  id: string;
  tipo: "noticia" | "campanha" | "evento";
  titulo: string;
  texto: string;
  projeto_slug: string | null;
  imagem_url: string | null;
  fonte_url: string | null;
  meta_arrecadado: number | string | null;
  meta_objetivo: number | string | null;
  publicado_em: string | null;
};

// deno-lint-ignore no-explicit-any
async function buildNumeros(client: any) {
  const [projetosRes, perfilRes, freqRes] = await Promise.all([
    client.from("projects").select("id", { count: "exact", head: true }).is("finalized_at", null),
    client.rpc("public_perfil_stats", {}),
    client.rpc("public_attendance_stats", {}),
  ]);

  if (perfilRes.error) console.error("[institucional-api] rpc error (perfil)", perfilRes.error);
  if (freqRes.error) console.error("[institucional-api] rpc error (attendance)", freqRes.error);
  if (projetosRes.error) console.error("[institucional-api] query error (projects)", projetosRes.error);

  // Sem perfil e sem frequência não há o que mostrar: o app usa os números de reserva.
  if (perfilRes.error && freqRes.error) return { numeros: null, por_projeto: [] };

  const perfil = (perfilRes.data ?? {}) as Record<string, unknown>;
  const freq = (freqRes.data ?? {}) as Record<string, unknown>;
  const anual = (freq.anual ?? {}) as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === "number" ? v : v == null ? null : Number(v));

  const numeros = {
    alunos_atendidos: num(perfil.alunos_unicos),
    projetos_ativos: projetosRes.error ? null : projetosRes.count ?? null,
    aulas_realizadas: num(freq.total_aulas_ano),
    horas_aula: num(freq.total_horas_ano),
    presenca_percentual: num(anual.percentual_presenca),
  };

  const porProjetoRaw = Array.isArray(perfil.por_projeto) ? perfil.por_projeto : [];
  const por_projeto = porProjetoRaw
    .map((p: Record<string, unknown>) => ({ nome: String(p.name ?? ""), alunos: num(p.value) ?? 0 }))
    .filter((p: { nome: string }) => p.nome);

  return { numeros, por_projeto };
}

// deno-lint-ignore no-explicit-any
async function buildAcoes(client: any) {
  const { data, error } = await client
    .from("institucional_acoes")
    .select("id, tipo, titulo, texto, projeto_slug, imagem_url, fonte_url, meta_arrecadado, meta_objetivo, publicado_em")
    .eq("publicado", true)
    .order("publicado_em", { ascending: false })
    .limit(MAX_ACOES);

  if (error) {
    console.error("[institucional-api] query error (acoes)", error);
    return null; // null = falhou (app mantém o que tem); [] = sem conteúdo publicado
  }

  return (data as AcaoRow[])
    .filter((a) => {
      const bloqueado = citaHorarioDeAula(`${a.titulo}\n${a.texto}`);
      if (bloqueado) console.warn("[institucional-api] ação descartada (horário de aula):", a.id);
      return !bloqueado;
    })
    .map((a) => ({
      id: a.id,
      tipo: a.tipo,
      titulo: a.titulo,
      texto: a.texto,
      projeto_slug: a.projeto_slug,
      imagem_url: a.imagem_url,
      fonte_url: a.fonte_url,
      meta:
        a.meta_arrecadado != null && a.meta_objetivo != null
          ? { arrecadado: Number(a.meta_arrecadado), objetivo: Number(a.meta_objetivo) }
          : null,
      publicado_em: a.publicado_em,
    }));
}

// deno-lint-ignore no-explicit-any
async function buildBody(client: any): Promise<string> {
  const [{ numeros, por_projeto }, acoes] = await Promise.all([buildNumeros(client), buildAcoes(client)]);
  return JSON.stringify({
    ok: true,
    versao: 1,
    gerado_em: new Date().toISOString(),
    numeros,
    por_projeto,
    acoes,
  });
}

function respond(body: string, status: number, extra: Record<string, string> = {}) {
  return new Response(body, {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8", ...extra },
  });
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "GET") return respond(JSON.stringify({ ok: false, error: "method_not_allowed" }), 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) {
    return respond(JSON.stringify({ ok: false, error: "server_misconfigured" }), 500);
  }

  const publicCache = { "Cache-Control": "public, max-age=300, s-maxage=600" };

  try {
    const now = Date.now();
    if (CACHE_TTL_MS > 0 && cache && now - cache.at < CACHE_TTL_MS) {
      const body = await cache.body;
      return respond(body, 200, { ...publicCache, "X-Cache": "HIT", Age: String(Math.floor((now - cache.at) / 1000)) });
    }

    const client = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
    const entry = { at: now, body: buildBody(client) };
    if (CACHE_TTL_MS > 0) cache = entry;
    try {
      const body = await entry.body;
      return respond(body, 200, { ...publicCache, "X-Cache": "MISS" });
    } catch (err) {
      if (cache === entry) cache = null; // falha não fica guardada
      throw err;
    }
  } catch (err) {
    console.error("[institucional-api] unexpected error", err);
    return respond(JSON.stringify({ ok: false, error: "internal_error" }), 500);
  }
});
