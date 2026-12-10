-- 0069: senhas de alunos, professores, coordenadores e fotógrafos passam a ser
-- guardadas com bcrypt (pgcrypto) em vez de texto puro.
--
-- Compatível com o web atual:
--  * _pw_ok() aceita hash ($2...) E texto puro (legado), então nada quebra
--    se alguma linha escapar da conversão;
--  * gatilho criptografa qualquer escrita futura em auth_password (formulários,
--    edge function public-staff-signup, mode_b_change/reset_student_password,
--    consume_photographer_invite) sem mudar o código do web;
--  * aluno: comparação continua case-insensitive e sem espaços (como antes);
--  * as listagens mode_b_* deixam de devolver a senha do aluno (NULL).
--
-- Backup trancado (schema _bk, fora da API) para rollback; apagar depois de
-- validado: drop schema _bk cascade;

create schema if not exists _bk;
revoke all on schema _bk from public, anon, authenticated;

create table if not exists _bk.auth_passwords (
  tbl text not null,
  id uuid not null,
  pw text,
  primary key (tbl, id)
);
create table if not exists _bk.function_defs (
  sig text primary key,
  def text not null
);
alter table _bk.auth_passwords enable row level security;
alter table _bk.function_defs enable row level security;
revoke all on _bk.auth_passwords, _bk.function_defs from public, anon, authenticated;

insert into _bk.auth_passwords (tbl, id, pw)
  select 'students', id, auth_password from public.students
  union all select 'teachers', id, auth_password from public.teachers
  union all select 'coordinators', id, auth_password from public.coordinators
  union all select 'photographers', id, auth_password from public.photographers
on conflict (tbl, id) do nothing;

-- Helpers (só executáveis pelo dono; as RPCs SECURITY DEFINER os chamam).
create or replace function public._pw_hash(p text, p_norm boolean default false)
returns text
language sql
volatile
set search_path = extensions, public
as $$
  select extensions.crypt(
    case when p_norm then lower(regexp_replace(p, '\s+', '', 'g')) else trim(p) end,
    extensions.gen_salt('bf', 8)
  )
$$;

create or replace function public._pw_ok(stored text, given text, p_norm boolean default false)
returns boolean
language sql
stable
set search_path = extensions, public
as $$
  select case
    when stored is null or given is null then false
    when stored like '$2%' then
      stored = extensions.crypt(
        case when p_norm then lower(regexp_replace(given, '\s+', '', 'g')) else trim(given) end,
        stored)
    when p_norm then
      lower(regexp_replace(stored, '\s+', '', 'g')) = lower(regexp_replace(given, '\s+', '', 'g'))
    else stored = trim(given)
  end
$$;

revoke execute on function public._pw_hash(text, boolean) from public, anon, authenticated;
revoke execute on function public._pw_ok(text, text, boolean) from public, anon, authenticated;

-- Gatilho: criptografa qualquer senha nova gravada em texto puro.
create or replace function public._hash_auth_password()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.auth_password is not null
     and new.auth_password not like '$2%'
     and (tg_op = 'INSERT' or new.auth_password is distinct from old.auth_password) then
    new.auth_password := public._pw_hash(new.auth_password, tg_table_name = 'students');
  end if;
  return new;
end
$$;
revoke execute on function public._hash_auth_password() from public, anon, authenticated;

drop trigger if exists trg_hash_auth_password on public.students;
create trigger trg_hash_auth_password before insert or update of auth_password
  on public.students for each row execute function public._hash_auth_password();
drop trigger if exists trg_hash_auth_password on public.teachers;
create trigger trg_hash_auth_password before insert or update of auth_password
  on public.teachers for each row execute function public._hash_auth_password();
drop trigger if exists trg_hash_auth_password on public.coordinators;
create trigger trg_hash_auth_password before insert or update of auth_password
  on public.coordinators for each row execute function public._hash_auth_password();
drop trigger if exists trg_hash_auth_password on public.photographers;
create trigger trg_hash_auth_password before insert or update of auth_password
  on public.photographers for each row execute function public._hash_auth_password();

-- Reescreve as RPCs que conferem senha para usar _pw_ok (e para não devolver
-- auth_password nas listagens de alunos). Defs antigas ficam em _bk.function_defs.
do $mig$
declare
  r record;
  def text;
  newdef text;
begin
  for r in
    select p.oid, p.oid::regprocedure::text as sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prosrc ilike '%auth_password%'
      and p.proname not in ('_pw_ok', '_pw_hash', '_hash_auth_password')
  loop
    def := pg_get_functiondef(r.oid);
    insert into _bk.function_defs (sig, def) values (r.sig, def)
      on conflict (sig) do nothing;

    newdef := def;
    -- aluno: lower(regexp_replace(auth_password,...)) = lower(regexp_replace(p_x,...))
    newdef := regexp_replace(newdef,
      'lower\(regexp_replace\(auth_password,[^)]*\)\)\s*=\s*lower\(regexp_replace\((p_\w+),[^)]*\)\)',
      'public._pw_ok(auth_password, \1, true)', 'g');
    -- staff / fotógrafo: [alias.]auth_password = trim(p_password)
    newdef := regexp_replace(newdef,
      '((?:\w+\.)?)auth_password\s*=\s*trim\(p_password\)',
      'public._pw_ok(\1auth_password, p_password)', 'g');
    -- listagens de alunos não devolvem mais a senha
    newdef := regexp_replace(newdef, '\ms\.auth_password', 'NULL::text AS auth_password', 'g');

    if newdef <> def then
      execute newdef;
    end if;
  end loop;

  if exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname not in ('_pw_ok', '_pw_hash', '_hash_auth_password')
      and (p.prosrc ~* 'auth_password\s*=\s*trim\(p_password\)'
        or p.prosrc ~* 'lower\(regexp_replace\(auth_password'
        or p.prosrc ~ '\ms\.auth_password')
  ) then
    raise exception 'ainda ha RPC comparando senha em texto puro';
  end if;
end
$mig$;

-- Converte as senhas existentes. Alunos: um hash por valor normalizado
-- (quase todos usam a senha padrão; custo 8 ≈ 15 ms por hash).
with d as (
  select distinct lower(regexp_replace(auth_password, '\s+', '', 'g')) as n
  from public.students
  where auth_password is not null and auth_password not like '$2%'
), h as (
  select n, public._pw_hash(n, true) as hh from d
)
update public.students s
set auth_password = h.hh
from h
where s.auth_password not like '$2%'
  and lower(regexp_replace(s.auth_password, '\s+', '', 'g')) = h.n;

update public.teachers set auth_password = public._pw_hash(auth_password)
  where auth_password is not null and auth_password not like '$2%';
update public.coordinators set auth_password = public._pw_hash(auth_password)
  where auth_password is not null and auth_password not like '$2%';
update public.photographers set auth_password = public._pw_hash(auth_password)
  where auth_password is not null and auth_password not like '$2%';
