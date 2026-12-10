-- 0072: vínculo Google/Apple <-> professor/coordenador mais rígido + app_me().
-- O app novo usa Supabase Auth; as políticas RLS existentes (current_teacher_id(),
-- current_coordinator_id()) já liberam os dados certos depois do vínculo.

insert into _bk.function_defs (sig, def)
select p.oid::regprocedure::text || ' @0072', pg_get_functiondef(p.oid)
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname = 'mode_b_bind_staff_profile'
on conflict do nothing;

create or replace function public.mode_b_bind_staff_profile(p_login text, p_password text)
returns table(role text, person_id uuid)
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  row record;
  r text;
  pid uuid;
  nm text;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'not_authenticated';
  end if;

  select * into row from public.mode_b_login_staff(p_login, p_password) limit 1;
  if row is null then
    raise exception 'invalid_credentials';
  end if;

  r := coalesce(row.role::text, '');
  pid := row.person_id;
  if r not in ('teacher', 'coordinator') or pid is null then
    raise exception 'invalid_credentials';
  end if;

  -- Quem ainda não trocou a senha padrão não pode criar vínculo.
  if r = 'teacher' and exists (select 1 from public.teachers where id = pid and must_change_password) then
    raise exception 'must_change_password';
  end if;
  if r = 'coordinator' and exists (select 1 from public.coordinators where id = pid and must_change_password) then
    raise exception 'must_change_password';
  end if;

  -- Não rebaixa/troca um perfil admin.
  if exists (select 1 from public.profiles p where p.user_id = auth.uid() and p.role = 'admin') then
    raise exception 'not_allowed';
  end if;

  if r = 'teacher' then
    select t.full_name into nm from public.teachers t where t.id = pid;
    update public.profiles p
       set role = 'teacher', full_name = coalesce(nm, p.full_name),
           teacher_id = pid, coordinator_id = null, student_id = null
     where p.user_id = auth.uid();
  else
    select c.full_name into nm from public.coordinators c where c.id = pid;
    update public.profiles p
       set role = 'coordinator', full_name = coalesce(nm, p.full_name),
           coordinator_id = pid, teacher_id = null, student_id = null
     where p.user_id = auth.uid();
  end if;

  return query select r as role, pid as person_id;
end;
$$;

revoke all on function public.mode_b_bind_staff_profile(text, text) from public, anon;
grant execute on function public.mode_b_bind_staff_profile(text, text) to authenticated;

-- Quem sou eu: papel, pessoa e projetos ativos do usuário logado.
create or replace function public.app_me()
returns table(role text, person_id uuid, full_name text, linked boolean, project_ids uuid[])
language sql
stable
security definer
set search_path = public, extensions
as $$
  select p.role::text,
         coalesce(p.teacher_id, p.coordinator_id, p.student_id),
         p.full_name,
         (p.teacher_id is not null or p.coordinator_id is not null or p.student_id is not null or p.role = 'admin'),
         coalesce((
           select array_agg(distinct a.project_id)
           from (
             select tpa.project_id from public.teacher_project_assignments tpa where tpa.teacher_id = p.teacher_id
             union
             select cpa.project_id from public.coordinator_project_assignments cpa where cpa.coordinator_id = p.coordinator_id
           ) a
           join public.projects pr on pr.id = a.project_id and pr.finalized_at is null
         ), '{}'::uuid[])
  from public.profiles p
  where p.user_id = auth.uid();
$$;

revoke all on function public.app_me() from public, anon;
grant execute on function public.app_me() to authenticated;
