-- 0070: troca obrigatória de senha no 1º acesso (professor e coordenador).
--
-- Hoje todos usam a senha padrão (0069 mostrou 12/12 professores e 4/4
-- coordenadores). must_change_password = true faz:
--   * mode_b_staff_must_change() devolver true  -> o web mostra a tela
--     "Crie sua senha pessoal" antes de qualquer outra coisa;
--   * as RPCs mode_b_* de dados recusarem a credencial até a senha ser trocada
--     (mode_b_login_staff continua aceitando, senão não dá para trocar);
--   * mode_b_staff_change_password() validar a senha atual, exigir senha nova
--     forte, gravar (o gatilho 0069 criptografa) e limpar a flag.
-- A flag nasce FALSE para todos: só é ligada depois que o web novo estiver no ar.

alter table public.teachers add column if not exists must_change_password boolean not null default false;
alter table public.coordinators add column if not exists must_change_password boolean not null default false;

create or replace function public.mode_b_staff_must_change(p_login text, p_password text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v boolean;
begin
  if coalesce(trim(p_login), '') = '' or coalesce(trim(p_password), '') = '' then
    return false;
  end if;

  select c.must_change_password into v
  from public.coordinators c
  where c.auth_login = trim(p_login) and public._pw_ok(c.auth_password, p_password)
  limit 1;
  if found then return coalesce(v, false); end if;

  select t.must_change_password into v
  from public.teachers t
  where t.auth_login = trim(p_login) and public._pw_ok(t.auth_password, p_password)
  limit 1;
  if found then return coalesce(v, false); end if;

  return false;
end
$$;

create or replace function public.mode_b_staff_change_password(p_login text, p_old text, p_new text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  n text := trim(coalesce(p_new, ''));
  cid uuid;
  tid uuid;
begin
  if coalesce(trim(p_login), '') = '' or coalesce(trim(p_old), '') = '' then
    return 'invalid_credentials';
  end if;

  select id into cid from public.coordinators
    where auth_login = trim(p_login) and public._pw_ok(auth_password, p_old) limit 1;
  if cid is null then
    select id into tid from public.teachers
      where auth_login = trim(p_login) and public._pw_ok(auth_password, p_old) limit 1;
  end if;
  if cid is null and tid is null then
    return 'invalid_credentials';
  end if;

  if length(n) < 8
     or lower(n) = 'ecobuzios123'
     or lower(n) = lower(trim(p_login))
     or n = trim(p_old) then
    return 'weak_password';
  end if;

  if cid is not null then
    update public.coordinators set auth_password = n, must_change_password = false where id = cid;
  else
    update public.teachers set auth_password = n, must_change_password = false where id = tid;
  end if;
  return 'ok';
end
$$;

grant execute on function public.mode_b_staff_must_change(text, text) to anon, authenticated;
grant execute on function public.mode_b_staff_change_password(text, text, text) to anon, authenticated;

-- Porta: enquanto a flag estiver ligada, as RPCs de dados recusam a credencial.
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
      and p.prosrc like '%_pw_ok(%auth_password, p_password)%'
      and p.proname not in (
        'mode_b_login_staff', 'mode_b_login_photographer',
        'mode_b_staff_must_change', 'mode_b_staff_change_password',
        '_pw_ok', '_pw_hash', '_hash_auth_password')
  loop
    def := pg_get_functiondef(r.oid);
    insert into _bk.function_defs (sig, def) values (r.sig || ' @0070', def)
      on conflict (sig) do nothing;
    newdef := regexp_replace(def,
      'public\._pw_ok\(((?:\w+\.)?)auth_password, p_password\)',
      '(public._pw_ok(\1auth_password, p_password) and not \1must_change_password)', 'g');
    if newdef <> def then
      execute newdef;
    end if;
  end loop;
end
$mig$;
