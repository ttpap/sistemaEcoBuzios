-- 0077: painel do administrador no app de gestão. Tudo exige is_admin() (perfil vinculado).
-- Frequência = (presentes + atrasos) / todas as marcações das chamadas finalizadas,
-- mesma convenção do relatório do sistema web (justificada entra no total).
-- Admin também pode abrir a ficha de qualquer aluno (app_student_card sem turma).

create or replace function public._app_require_admin()
returns void
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
begin
  if not public.is_admin() then
    raise exception 'not_allowed';
  end if;
end;
$$;
revoke all on function public._app_require_admin() from public, anon, authenticated;

create or replace function public.app_admin_overview()
returns table(
  projetos integer, turmas integer, alunos integer, professores integer, coordenadores integer,
  chamadas_mes integer, freq_mes numeric, freq_geral numeric,
  relatorios_enviados integer, relatorios_esperados integer, rascunhos integer
)
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_mes text := to_char(current_date, 'YYYY-MM');
  v_ini date := date_trunc('month', current_date)::date;
begin
  perform public._app_require_admin();
  return query
  with act as (select pr.id from public.projects pr where pr.finalized_at is null),
       cls as (select c.id from public.classes c join act on act.id = c.project_id),
       ses as (select s.id, s.date from public.attendance_sessions s join cls on cls.id = s.class_id where s.finalized_at is not null),
       rec as (select r.status, ses.date from public.attendance_records r join ses on ses.id = r.session_id)
  select
    (select count(*)::int from act),
    (select count(*)::int from cls),
    (select count(distinct e.student_id)::int from public.class_student_enrollments e join cls on cls.id = e.class_id where e.removed_at is null),
    (select count(distinct tpa.teacher_id)::int from public.teacher_project_assignments tpa join act on act.id = tpa.project_id),
    (select count(distinct cpa.coordinator_id)::int from public.coordinator_project_assignments cpa join act on act.id = cpa.project_id),
    (select count(*)::int from ses where ses.date >= v_ini),
    (select round(100.0 * count(*) filter (where rec.status in ('presente','atrasado')) / nullif(count(*), 0), 1) from rec where rec.date >= v_ini),
    (select round(100.0 * count(*) filter (where rec.status in ('presente','atrasado')) / nullif(count(*), 0), 1) from rec),
    (select count(distinct (m.teacher_id, m.project_id))::int from public.monthly_reports m join act on act.id = m.project_id where m.month = v_mes and m.submitted_at is not null),
    (select count(*)::int from public.teacher_project_assignments tpa join act on act.id = tpa.project_id),
    (select count(*)::int from public.attendance_sessions s join cls on cls.id = s.class_id where s.finalized_at is null);
end;
$$;
revoke all on function public.app_admin_overview() from public, anon;
grant execute on function public.app_admin_overview() to authenticated;

create or replace function public.app_admin_projects(p_include_finished boolean default false)
returns table(
  project_id uuid, name text, finished boolean, turmas integer, alunos integer,
  professores integer, coordenadores integer, chamadas integer, freq numeric
)
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
begin
  perform public._app_require_admin();
  return query
  select pr.id, pr.name, (pr.finalized_at is not null),
    (select count(*)::int from public.classes c where c.project_id = pr.id),
    (select count(distinct e.student_id)::int from public.class_student_enrollments e join public.classes c on c.id = e.class_id where c.project_id = pr.id and e.removed_at is null),
    (select count(distinct t.teacher_id)::int from public.teacher_project_assignments t where t.project_id = pr.id),
    (select count(distinct t.coordinator_id)::int from public.coordinator_project_assignments t where t.project_id = pr.id),
    (select count(*)::int from public.attendance_sessions s where s.project_id = pr.id and s.finalized_at is not null),
    (select round(100.0 * count(*) filter (where r.status in ('presente','atrasado')) / nullif(count(*), 0), 1)
       from public.attendance_records r join public.attendance_sessions s on s.id = r.session_id
       where s.project_id = pr.id and s.finalized_at is not null)
  from public.projects pr
  where p_include_finished or pr.finalized_at is null
  order by (pr.finalized_at is not null), pr.name;
end;
$$;
revoke all on function public.app_admin_projects(boolean) from public, anon;
grant execute on function public.app_admin_projects(boolean) to authenticated;

create or replace function public.app_admin_project_classes(p_project_id uuid)
returns table(class_id uuid, name text, alunos integer, chamadas integer, freq numeric)
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
begin
  perform public._app_require_admin();
  return query
  select c.id, c.name,
    (select count(*)::int from public.class_student_enrollments e where e.class_id = c.id and e.removed_at is null),
    (select count(*)::int from public.attendance_sessions s where s.class_id = c.id and s.finalized_at is not null),
    (select round(100.0 * count(*) filter (where r.status in ('presente','atrasado')) / nullif(count(*), 0), 1)
       from public.attendance_records r join public.attendance_sessions s on s.id = r.session_id
       where s.class_id = c.id and s.finalized_at is not null)
  from public.classes c
  where c.project_id = p_project_id
  order by c.name;
end;
$$;
revoke all on function public.app_admin_project_classes(uuid) from public, anon;
grant execute on function public.app_admin_project_classes(uuid) to authenticated;

create or replace function public.app_admin_monthly_trend(p_project_id uuid default null, p_months integer default 6)
returns table(month text, chamadas integer, freq numeric)
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
begin
  perform public._app_require_admin();
  if p_months is null or p_months < 1 or p_months > 24 then p_months := 6; end if;
  return query
  select to_char(m.d, 'YYYY-MM'),
    (select count(*)::int from public.attendance_sessions s
       join public.projects pr on pr.id = s.project_id and pr.finalized_at is null
       where s.finalized_at is not null and date_trunc('month', s.date) = m.d
         and (p_project_id is null or s.project_id = p_project_id)),
    (select round(100.0 * count(*) filter (where r.status in ('presente','atrasado')) / nullif(count(*), 0), 1)
       from public.attendance_records r
       join public.attendance_sessions s on s.id = r.session_id
       join public.projects pr on pr.id = s.project_id and pr.finalized_at is null
       where s.finalized_at is not null and date_trunc('month', s.date) = m.d
         and (p_project_id is null or s.project_id = p_project_id))
  from generate_series(date_trunc('month', current_date) - ((p_months - 1) || ' months')::interval,
                       date_trunc('month', current_date), interval '1 month') as m(d)
  order by m.d;
end;
$$;
revoke all on function public.app_admin_monthly_trend(uuid, integer) from public, anon;
grant execute on function public.app_admin_monthly_trend(uuid, integer) to authenticated;

create or replace function public.app_admin_people(p_kind text)
returns table(person_id uuid, name text, status text, email text, phone text, projetos text)
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
begin
  perform public._app_require_admin();
  if p_kind = 'teacher' then
    return query
    select t.id, t.full_name, t.status, t.email, t.cell_phone,
      (select string_agg(pr.name, ', ' order by pr.name) from public.teacher_project_assignments a
         join public.projects pr on pr.id = a.project_id and pr.finalized_at is null where a.teacher_id = t.id)
    from public.teachers t order by t.full_name;
  elsif p_kind = 'coordinator' then
    return query
    select c.id, c.full_name, c.status, c.email, null::text,
      (select string_agg(pr.name, ', ' order by pr.name) from public.coordinator_project_assignments a
         join public.projects pr on pr.id = a.project_id and pr.finalized_at is null where a.coordinator_id = c.id)
    from public.coordinators c order by c.full_name;
  else
    raise exception 'invalid_input';
  end if;
end;
$$;
revoke all on function public.app_admin_people(text) from public, anon;
grant execute on function public.app_admin_people(text) to authenticated;

create or replace function public.app_admin_students(p_query text, p_limit integer default 40)
returns table(student_id uuid, full_name text, social_name text, registration text, age integer, class_id uuid, class_name text, project_name text, freq numeric)
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  q text := trim(coalesce(p_query, ''));
begin
  perform public._app_require_admin();
  if length(q) < 2 then
    raise exception 'invalid_input';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 100 then p_limit := 40; end if;
  return query
  select s.id, s.full_name, s.social_name, s.registration,
    case when s.birth_date is not null then extract(year from age(current_date, s.birth_date))::int else s.age end,
    en.class_id, en.cname, en.pname,
    (select round(100.0 * count(*) filter (where r.status in ('presente','atrasado')) / nullif(count(*), 0), 1)
       from public.attendance_records r join public.attendance_sessions a on a.id = r.session_id
       where r.student_id = s.id and a.finalized_at is not null)
  from public.students s
  left join lateral (
    select e.class_id, c.name as cname, pr.name as pname
    from public.class_student_enrollments e
    join public.classes c on c.id = e.class_id
    join public.projects pr on pr.id = c.project_id and pr.finalized_at is null
    where e.student_id = s.id and e.removed_at is null
    order by c.name limit 1
  ) en on true
  where s.full_name ilike '%' || q || '%' or s.social_name ilike '%' || q || '%' or s.registration ilike '%' || q || '%'
  order by s.full_name
  limit p_limit;
end;
$$;
revoke all on function public.app_admin_students(text, integer) from public, anon;
grant execute on function public.app_admin_students(text, integer) to authenticated;

create or replace function public.app_admin_coordinator_reports(p_project_id uuid, p_month text)
returns table(coordinator_id uuid, coordinator_name text, report_id uuid, strategy text, adaptation text, observation text, submitted_at timestamptz)
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
begin
  perform public._app_require_admin();
  if p_month is null or p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
    raise exception 'invalid_input';
  end if;
  return query
  select c.id, c.full_name, r.id,
    public._app_html_to_text(r.strategy_html), public._app_html_to_text(r.adaptation_html),
    public._app_html_to_text(r.observation_html), r.submitted_at
  from public.coordinator_project_assignments a
  join public.coordinators c on c.id = a.coordinator_id
  left join lateral (
    select m.* from public.coordinator_monthly_reports m
    where m.coordinator_id = c.id and m.project_id = p_project_id and m.month = p_month
    order by m.created_at limit 1
  ) r on true
  where a.project_id = p_project_id
  order by c.full_name;
end;
$$;
revoke all on function public.app_admin_coordinator_reports(uuid, text) from public, anon;
grant execute on function public.app_admin_coordinator_reports(uuid, text) to authenticated;

-- Ficha: admin abre qualquer aluno (p_class_id pode ser nulo); os demais seguem exigindo turma gerenciada.
create or replace function public.app_student_card(p_class_id uuid, p_student_id uuid)
returns table(
  student_id uuid, full_name text, social_name text, registration text, birth_date date, age integer,
  gender text, school_type text, school_name text, guardian_name text, guardian_kinship text, guardian_phone text,
  blood_type text, has_allergy boolean, allergy_detail text, has_special_needs boolean, special_needs_detail text,
  uses_medication boolean, medication_detail text, has_physical_restriction boolean, physical_restriction_detail text,
  health_problems text[], health_problems_other text, observations text, image_authorization text
)
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
begin
  if p_student_id is null then
    raise exception 'not_allowed';
  end if;
  if not public.is_admin() then
    if p_class_id is null or not public._app_can_manage_class(p_class_id)
       or not exists (select 1 from public.class_student_enrollments e
                      where e.class_id = p_class_id and e.student_id = p_student_id and e.removed_at is null) then
      raise exception 'not_allowed';
    end if;
  end if;

  return query
    select s.id, s.full_name, s.social_name, s.registration, s.birth_date,
           case when s.birth_date is not null then extract(year from age(current_date, s.birth_date))::int else s.age end,
           s.gender, s.school_type,
           coalesce(nullif(trim(s.school_name), ''), nullif(trim(s.school_other), '')),
           s.guardian_name, s.guardian_kinship, nullif(trim(s.guardian_phone), ''), s.blood_type,
           coalesce(s.has_allergy, false), s.allergy_detail,
           coalesce(s.has_special_needs, false), s.special_needs_detail,
           coalesce(s.uses_medication, false), s.medication_detail,
           coalesce(s.has_physical_restriction, false), s.physical_restriction_detail,
           s.health_problems, s.health_problems_other, s.observations, s.image_authorization
    from public.students s
    where s.id = p_student_id;
end;
$$;
revoke all on function public.app_student_card(uuid, uuid) from public, anon;
grant execute on function public.app_student_card(uuid, uuid) to authenticated;
