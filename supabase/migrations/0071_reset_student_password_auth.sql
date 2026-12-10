-- 0071: mode_b_reset_student_password passa a exigir identidade.
-- Antes: qualquer anon com o id do aluno voltava a senha dele para a padrão.
-- Agora: admin (JWT, public.is_admin()) OU professor/coordenador com login+senha
-- válidos e acesso a um projeto em que o aluno esteja matriculado.

insert into _bk.function_defs (sig, def)
select p.oid::regprocedure::text || ' @0071', pg_get_functiondef(p.oid)
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname = 'mode_b_reset_student_password'
on conflict do nothing;

drop function if exists public.mode_b_reset_student_password(uuid);

create or replace function public.mode_b_reset_student_password(
  p_student_id uuid,
  p_login text default null,
  p_password text default null
) returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_ok boolean := false;
  v_pid uuid;
begin
  if p_student_id is null
     or not exists (select 1 from public.students where id = p_student_id) then
    return false;
  end if;

  if public.is_admin() then
    v_ok := true;
  elsif coalesce(trim(p_login), '') <> '' and coalesce(trim(p_password), '') <> '' then
    for v_pid in
      select distinct c.project_id
      from public.class_student_enrollments e
      join public.classes c on c.id = e.class_id
      where e.student_id = p_student_id
    loop
      if public.mode_b_staff_can_access_project(p_login, p_password, v_pid) then
        v_ok := true;
        exit;
      end if;
    end loop;
  end if;

  if not v_ok then
    raise exception 'not_allowed';
  end if;

  update public.students set auth_password = 'EcoBuzios123' where id = p_student_id;
  return true;
end;
$$;

revoke all on function public.mode_b_reset_student_password(uuid, text, text) from public;
grant execute on function public.mode_b_reset_student_password(uuid, text, text) to anon, authenticated;
