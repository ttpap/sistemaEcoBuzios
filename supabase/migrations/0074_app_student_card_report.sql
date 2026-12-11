-- 0074: ficha do aluno e relatório de chamada para o app de gestão.
-- SECURITY DEFINER, só `authenticated`; a identidade vem do perfil vinculado e
-- o acesso exige que o aluno esteja matriculado numa turma que a pessoa gerencia.
-- Propositalmente NÃO devolve: telefones (do aluno e do responsável), CPF,
-- e-mail, endereço, nº ENEL, nem horário/local das aulas.

create or replace function public.app_student_card(p_class_id uuid, p_student_id uuid)
returns table(
  student_id uuid,
  full_name text,
  social_name text,
  registration text,
  birth_date date,
  age integer,
  gender text,
  school_type text,
  school_name text,
  guardian_name text,
  guardian_kinship text,
  blood_type text,
  has_allergy boolean,
  allergy_detail text,
  has_special_needs boolean,
  special_needs_detail text,
  uses_medication boolean,
  medication_detail text,
  has_physical_restriction boolean,
  physical_restriction_detail text,
  health_problems text[],
  health_problems_other text,
  observations text,
  image_authorization text
)
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
begin
  if p_class_id is null or p_student_id is null
     or not public._app_can_manage_class(p_class_id) then
    raise exception 'not_allowed';
  end if;
  if not exists (
    select 1 from public.class_student_enrollments e
    where e.class_id = p_class_id and e.student_id = p_student_id and e.removed_at is null
  ) then
    raise exception 'not_allowed';
  end if;

  return query
    select s.id, s.full_name, s.social_name, s.registration, s.birth_date,
           case when s.birth_date is not null
                then extract(year from age(current_date, s.birth_date))::int
                else s.age end,
           s.gender, s.school_type,
           coalesce(nullif(trim(s.school_name), ''), nullif(trim(s.school_other), '')),
           s.guardian_name, s.guardian_kinship, s.blood_type,
           coalesce(s.has_allergy, false), s.allergy_detail,
           coalesce(s.has_special_needs, false), s.special_needs_detail,
           coalesce(s.uses_medication, false), s.medication_detail,
           coalesce(s.has_physical_restriction, false), s.physical_restriction_detail,
           s.health_problems, s.health_problems_other, s.observations,
           s.image_authorization
    from public.students s
    where s.id = p_student_id;
end;
$$;

-- Frequência por aluno na turma, no período. Conta só chamadas da turma;
-- aluno entra no total das chamadas em que tem registro.
create or replace function public.app_class_report(p_class_id uuid, p_from date default null, p_to date default null)
returns table(
  student_id uuid,
  full_name text,
  social_name text,
  registration text,
  presentes integer,
  faltas integer,
  atrasos integer,
  justificadas integer,
  total integer
)
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
begin
  if p_class_id is null or not public._app_can_manage_class(p_class_id) then
    raise exception 'not_allowed';
  end if;

  return query
    select s.id, s.full_name, s.social_name, s.registration,
           count(r.*) filter (where r.status = 'presente')::int,
           count(r.*) filter (where r.status = 'falta')::int,
           count(r.*) filter (where r.status = 'atrasado')::int,
           count(r.*) filter (where r.status = 'justificada')::int,
           count(r.*)::int
    from public.class_student_enrollments e
    join public.students s on s.id = e.student_id
    left join public.attendance_sessions a
           on a.class_id = e.class_id
          and (p_from is null or a.date >= p_from)
          and (p_to is null or a.date <= p_to)
    left join public.attendance_records r
           on r.session_id = a.id and r.student_id = s.id
    where e.class_id = p_class_id and e.removed_at is null
    group by s.id
    order by coalesce(nullif(trim(s.social_name), ''), s.full_name);
end;
$$;

revoke all on function public.app_student_card(uuid, uuid) from public, anon;
revoke all on function public.app_class_report(uuid, date, date) from public, anon;
grant execute on function public.app_student_card(uuid, uuid) to authenticated;
grant execute on function public.app_class_report(uuid, date, date) to authenticated;
