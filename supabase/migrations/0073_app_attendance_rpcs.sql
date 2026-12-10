-- 0073: funções do app de gestão (Supabase Auth) para turmas e chamada.
-- Todas: SECURITY DEFINER, só para `authenticated`, identidade vem do perfil
-- vinculado (profiles), nunca de senha enviada pelo app.
-- Propositalmente NÃO devolvem horário/local das aulas.

create or replace function public._app_can_manage_class(p_class_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, extensions
as $$
  select exists (
    select 1
    from public.classes c
    join public.projects pr on pr.id = c.project_id and pr.finalized_at is null
    where c.id = p_class_id
      and (
        public.is_admin()
        or (
          public.current_teacher_id() is not null
          and exists (select 1 from public.teacher_project_assignments tpa
                      where tpa.teacher_id = public.current_teacher_id() and tpa.project_id = c.project_id)
          and exists (select 1 from public.class_teachers ct
                      where ct.class_id = c.id and ct.teacher_id = public.current_teacher_id())
        )
        or (
          public.current_coordinator_id() is not null
          and exists (select 1 from public.coordinator_project_assignments cpa
                      where cpa.coordinator_id = public.current_coordinator_id() and cpa.project_id = c.project_id)
        )
      )
  );
$$;
revoke all on function public._app_can_manage_class(uuid) from public, anon, authenticated;

create or replace function public.app_my_classes()
returns table(class_id uuid, name text, project_id uuid, project_name text, parent_class_id uuid, status text)
language sql
stable
security definer
set search_path = public, extensions
as $$
  select c.id, c.name, c.project_id, pr.name, c.parent_class_id, c.status
  from public.classes c
  join public.projects pr on pr.id = c.project_id and pr.finalized_at is null
  where public._app_can_manage_class(c.id)
  order by pr.name, c.name;
$$;

create or replace function public.app_class_roster(p_class_id uuid)
returns table(student_id uuid, full_name text, social_name text, registration text)
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
begin
  if not public._app_can_manage_class(p_class_id) then
    raise exception 'not_allowed';
  end if;
  return query
    select s.id, s.full_name, s.social_name, s.registration
    from public.class_student_enrollments e
    join public.students s on s.id = e.student_id
    where e.class_id = p_class_id and e.removed_at is null
    order by coalesce(nullif(trim(s.social_name), ''), s.full_name);
end;
$$;

create or replace function public.app_list_attendance_sessions(p_class_id uuid, p_limit integer default 40)
returns table(session_id uuid, date date, finalized_at timestamptz, presentes integer, faltas integer, atrasos integer, justificadas integer)
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
begin
  if not public._app_can_manage_class(p_class_id) then
    raise exception 'not_allowed';
  end if;
  return query
    select s.id, s.date, s.finalized_at,
           count(*) filter (where r.status = 'presente')::int,
           count(*) filter (where r.status = 'falta')::int,
           count(*) filter (where r.status = 'atrasado')::int,
           count(*) filter (where r.status = 'justificada')::int
    from public.attendance_sessions s
    left join public.attendance_records r on r.session_id = s.id
    where s.class_id = p_class_id
    group by s.id
    order by s.date desc, s.created_at desc
    limit greatest(1, least(coalesce(p_limit, 40), 200));
end;
$$;

create or replace function public.app_attendance_records(p_session_id uuid)
returns table(student_id uuid, status text)
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare v_class uuid;
begin
  select class_id into v_class from public.attendance_sessions where id = p_session_id;
  if v_class is null or not public._app_can_manage_class(v_class) then
    raise exception 'not_allowed';
  end if;
  return query
    select r.student_id, r.status::text from public.attendance_records r where r.session_id = p_session_id;
end;
$$;

-- p_records: {"<student_uuid>": "presente|falta|atrasado|justificada", ...}
create or replace function public.app_save_attendance(
  p_id uuid,
  p_class_id uuid,
  p_date date,
  p_finalized boolean,
  p_records jsonb
) returns uuid
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_project uuid;
  v_existing_class uuid;
  v_fin timestamptz;
  k text;
  v text;
begin
  if p_id is null or p_class_id is null or p_date is null then
    raise exception 'invalid_input';
  end if;
  if not public._app_can_manage_class(p_class_id) then
    raise exception 'not_allowed';
  end if;
  if p_records is null or jsonb_typeof(p_records) <> 'object' then
    raise exception 'invalid_input';
  end if;

  select project_id into v_project from public.classes where id = p_class_id;

  select class_id, finalized_at into v_existing_class, v_fin
  from public.attendance_sessions where id = p_id;
  if found and v_existing_class <> p_class_id then
    raise exception 'not_allowed';
  end if;

  insert into public.attendance_sessions (id, project_id, class_id, date, created_at, finalized_at)
  values (p_id, v_project, p_class_id, p_date, now(), case when p_finalized then now() end)
  on conflict (id) do update
    set date = excluded.date,
        finalized_at = case when p_finalized then coalesce(public.attendance_sessions.finalized_at, now()) else null end;

  -- Foto da turma no dia: só preenche na criação da sessão.
  insert into public.attendance_session_students (session_id, student_id)
  select p_id, e.student_id
  from public.class_student_enrollments e
  where e.class_id = p_class_id and e.removed_at is null
    and not exists (select 1 from public.attendance_session_students x where x.session_id = p_id);

  delete from public.attendance_records where session_id = p_id;
  for k, v in select * from jsonb_each_text(p_records) loop
    -- só alunos da foto da turma; status inválido estoura no cast do enum
    if exists (select 1 from public.attendance_session_students x where x.session_id = p_id and x.student_id = k::uuid) then
      insert into public.attendance_records (session_id, student_id, status)
      values (p_id, k::uuid, v::public.attendance_status);
    end if;
  end loop;

  return p_id;
end;
$$;

revoke all on function public.app_my_classes() from public, anon;
revoke all on function public.app_class_roster(uuid) from public, anon;
revoke all on function public.app_list_attendance_sessions(uuid, integer) from public, anon;
revoke all on function public.app_attendance_records(uuid) from public, anon;
revoke all on function public.app_save_attendance(uuid, uuid, date, boolean, jsonb) from public, anon;
grant execute on function public.app_my_classes() to authenticated;
grant execute on function public.app_class_roster(uuid) to authenticated;
grant execute on function public.app_list_attendance_sessions(uuid, integer) to authenticated;
grant execute on function public.app_attendance_records(uuid) to authenticated;
grant execute on function public.app_save_attendance(uuid, uuid, date, boolean, jsonb) to authenticated;
