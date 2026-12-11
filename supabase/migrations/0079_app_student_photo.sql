-- 0079: foto do aluno para o app de gestão quando não há arquivo no bucket.
-- O site guarda parte das fotos (≈377) só em student_photos.photo (base64); o app
-- procura primeiro o arquivo <matrícula>.jpeg e, se faltar, chama esta função.
-- SECURITY DEFINER, só `authenticated`. Acesso: admin, ou quem gerencia uma turma
-- em que o aluno está matriculado (mesma regra da ficha). Devolve só a foto.

create or replace function public.app_student_photo(p_student_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v text;
begin
  if p_student_id is null then
    raise exception 'not_allowed';
  end if;
  if not public.is_admin() then
    if not exists (
      select 1 from public.class_student_enrollments e
      where e.student_id = p_student_id
        and e.removed_at is null
        and public._app_can_manage_class(e.class_id)
    ) then
      raise exception 'not_allowed';
    end if;
  end if;

  select nullif(sp.photo, '') into v
  from public.student_photos sp
  where sp.student_id = p_student_id;
  return v;
end;
$$;

revoke all on function public.app_student_photo(uuid) from public, anon;
grant execute on function public.app_student_photo(uuid) to authenticated;
