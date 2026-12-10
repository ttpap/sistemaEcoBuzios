-- 0067: conteúdo do app institucional EcoBúzios (lojas Apple/Google).
--
-- Tabela de ações/notícias/campanhas/eventos com curadoria. Preenchida nas
-- sessões quinzenais de conteúdo (posts dos Instagrams aprovados um a um).
-- O app NÃO lê esta tabela direto: lê a Edge Function `institucional-api`,
-- que usa service_role e devolve só linhas publicadas.
--
-- REGRA DE PRIVACIDADE (alunos menores): nunca cadastrar dia, horário,
-- turma ou endereço de aulas. Bairro pode. A função também descarta, por
-- garantia, itens que citem aula/oficina/treino junto com horário ou dia
-- da semana.
--
-- Aditiva: só cria tabela, gatilho e bucket novos. Rollback:
--   drop table public.institucional_acoes;
--   delete from storage.buckets where id = 'institucional';

create table if not exists public.institucional_acoes (
  id               text primary key check (id ~ '^[a-z0-9][a-z0-9-]{1,63}$'),
  tipo             text not null check (tipo in ('noticia', 'campanha', 'evento')),
  titulo           text not null check (char_length(titulo) between 3 and 120),
  texto            text not null check (char_length(texto) between 3 and 600),
  -- slug do projeto no app (ex.: 'circolo-social'); null = ação da EcoBúzios
  projeto_slug     text check (projeto_slug is null or projeto_slug ~ '^[a-z0-9-]+$'),
  imagem_url       text check (imagem_url is null or imagem_url ~ '^https://'),
  -- post de origem (Instagram etc.), para auditoria e link "ver no Instagram"
  fonte_url        text check (fonte_url is null or fonte_url ~ '^https://'),
  meta_arrecadado  numeric(12, 2) check (meta_arrecadado is null or meta_arrecadado >= 0),
  meta_objetivo    numeric(12, 2) check (meta_objetivo is null or meta_objetivo > 0),
  publicado        boolean not null default false,
  publicado_em     timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint institucional_acoes_meta_par check (
    (meta_arrecadado is null) = (meta_objetivo is null)
  )
);

comment on table public.institucional_acoes is
  'Conteúdo do app institucional (curadoria). Nunca horário/local de aulas.';

create index if not exists institucional_acoes_publicadas_idx
  on public.institucional_acoes (publicado_em desc)
  where publicado;

-- updated_at automático; publicado_em preenchido na primeira publicação
create or replace function public.institucional_acoes_touch()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  if new.publicado and new.publicado_em is null then
    new.publicado_em := now();
  end if;
  return new;
end;
$$;

drop trigger if exists institucional_acoes_touch on public.institucional_acoes;
create trigger institucional_acoes_touch
  before insert or update on public.institucional_acoes
  for each row execute function public.institucional_acoes_touch();

-- RLS ligado e sem políticas: anon/authenticated não leem nem escrevem.
-- Só service_role (Edge Function e painel do Supabase).
alter table public.institucional_acoes enable row level security;
revoke all on public.institucional_acoes from anon, authenticated;

-- Bucket público só para imagens já aprovadas das ações (sem fotos de
-- cadastro de alunos). Upload apenas por service_role.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('institucional', 'institucional', true, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
