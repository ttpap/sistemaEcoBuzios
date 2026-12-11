-- 0075: relatório mensal no app de gestão + telefone do responsável na ficha.
-- Telefone do responsável: pedido da coordenação, para emergência com a criança.
-- Só chega a quem passa em _app_can_manage_class (professor da turma, coordenador do
-- projeto ou admin). Telefone do próprio aluno, CPF, e-mail e endereço continuam fora.

drop function if exists public.app_student_card(uuid, uuid);

create function public.app_student_card(p_class_id uuid, p_student_id uuid)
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
  guardian_phone text,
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
           s.guardian_name, s.guardian_kinship, nullif(trim(s.guardian_phone), ''), s.blood_type,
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
revoke all on function public.app_student_card(uuid, uuid) from public, anon;
grant execute on function public.app_student_card(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Conversão texto <-> HTML (o sistema web guarda HTML; o app edita texto simples).
create or replace function public._app_text_to_html(p text)
returns text
language sql
immutable
set search_path = public, extensions
as $$
  select coalesce(
    (select string_agg('<p>' || replace(part, E'\n', '<br>') || '</p>', '')
     from regexp_split_to_table(
            replace(replace(replace(trim(coalesce(p, '')), '&', '&amp;'), '<', '&lt;'), '>', '&gt;'),
            E'\n{2,}') as part
     where trim(part) <> ''),
    '');
$$;
revoke all on function public._app_text_to_html(text) from public, anon, authenticated;

create or replace function public._app_html_to_text(p text)
returns text
language sql
immutable
set search_path = public, extensions
as $$
  select trim(both E'\n ' from
    replace(replace(replace(replace(replace(replace(
      regexp_replace(
        regexp_replace(
          regexp_replace(coalesce(p, ''), '</(p|div|li|h[1-6])>', E'\n\n', 'gi'),
          '<br\s*/?>', E'\n', 'gi'),
        '<[^>]*>', '', 'g'),
      '&nbsp;', ' '), '&quot;', '"'), '&#39;', ''''), '&lt;', '<'), '&gt;', '>'), '&amp;', '&'));
$$;
revoke all on function public._app_html_to_text(text) from public, anon, authenticated;

-- Projetos ativos em que a pessoa atua como professor ou coordenador.
create or replace function public.app_report_projects()
returns table(project_id uuid, project_name text, role text)
language sql
stable
security definer
set search_path = public, extensions
as $$
  select pr.id, pr.name, 'teacher'::text
  from public.teacher_project_assignments tpa
  join public.projects pr on pr.id = tpa.project_id and pr.finalized_at is null
  where public.current_teacher_id() is not null and tpa.teacher_id = public.current_teacher_id()
  union
  select pr.id, pr.name, 'coordinator'::text
  from public.coordinator_project_assignments cpa
  join public.projects pr on pr.id = cpa.project_id and pr.finalized_at is null
  where public.current_coordinator_id() is not null and cpa.coordinator_id = public.current_coordinator_id()
  order by 2;
$$;
revoke all on function public.app_report_projects() from public, anon;
grant execute on function public.app_report_projects() to authenticated;

-- Relatórios mensais da própria pessoa num projeto (texto simples).
create or replace function public.app_monthly_reports(p_project_id uuid)
returns table(
  id uuid,
  month text,
  strategy text,
  adaptation text,
  observation text,
  positive_student_id uuid,
  reflexive_student_id uuid,
  submitted_at timestamptz,
  updated_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_t uuid := public.current_teacher_id();
  v_c uuid := public.current_coordinator_id();
begin
  if p_project_id is null or (v_t is null and v_c is null) then
    raise exception 'not_allowed';
  end if;

  if v_t is not null then
    if not exists (select 1 from public.teacher_project_assignments a
                   where a.teacher_id = v_t and a.project_id = p_project_id) then
      raise exception 'not_allowed';
    end if;
    return query
      select r.id, r.month,
             public._app_html_to_text(r.strategy_html),
             public._app_html_to_text(r.adaptation_html),
             public._app_html_to_text(r.observation_html),
             r.positive_student_id, r.reflexive_student_id, r.submitted_at, r.updated_at
      from public.monthly_reports r
      where r.teacher_id = v_t and r.project_id = p_project_id
      order by r.month desc;
  else
    if not exists (select 1 from public.coordinator_project_assignments a
                   where a.coordinator_id = v_c and a.project_id = p_project_id) then
      raise exception 'not_allowed';
    end if;
    return query
      select r.id, r.month,
             public._app_html_to_text(r.strategy_html),
             public._app_html_to_text(r.adaptation_html),
             public._app_html_to_text(r.observation_html),
             null::uuid, null::uuid, r.submitted_at, r.updated_at
      from public.coordinator_monthly_reports r
      where r.coordinator_id = v_c and r.project_id = p_project_id
      order by r.month desc;
  end if;
end;
$$;
revoke all on function public.app_monthly_reports(uuid) from public, anon;
grant execute on function public.app_monthly_reports(uuid) to authenticated;

-- Cria ou atualiza o relatório do mês. Campo de texto NULL = mantém o que já existe
-- (assim, editar no app não apaga formatação feita no site). p_set_students só vale
-- para professor. p_submit marca como enviado (e mantém a data do primeiro envio).
create or replace function public.app_save_monthly_report(
  p_project_id uuid,
  p_month text,
  p_strategy text,
  p_adaptation text,
  p_observation text,
  p_positive uuid default null,
  p_reflexive uuid default null,
  p_set_students boolean default false,
  p_submit boolean default false
)
returns uuid
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_t uuid := public.current_teacher_id();
  v_c uuid := public.current_coordinator_id();
  v_id uuid;
begin
  if p_project_id is null or (v_t is null and v_c is null) then
    raise exception 'not_allowed';
  end if;
  if p_month is null or p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
    raise exception 'invalid_month';
  end if;
  if length(coalesce(p_strategy, '')) > 20000 or length(coalesce(p_adaptation, '')) > 20000
     or length(coalesce(p_observation, '')) > 20000 then
    raise exception 'text_too_long';
  end if;
  if not exists (select 1 from public.projects pr where pr.id = p_project_id and pr.finalized_at is null) then
    raise exception 'not_allowed';
  end if;

  if v_t is not null then
    if not exists (select 1 from public.teacher_project_assignments a
                   where a.teacher_id = v_t and a.project_id = p_project_id) then
      raise exception 'not_allowed';
    end if;
    if p_set_students then
      if (p_positive is not null and not exists (
            select 1 from public.class_student_enrollments e
            join public.classes c on c.id = e.class_id
            where e.student_id = p_positive and e.removed_at is null and c.project_id = p_project_id))
         or (p_reflexive is not null and not exists (
            select 1 from public.class_student_enrollments e
            join public.classes c on c.id = e.class_id
            where e.student_id = p_reflexive and e.removed_at is null and c.project_id = p_project_id)) then
        raise exception 'invalid_student';
      end if;
    end if;

    select r.id into v_id from public.monthly_reports r
    where r.teacher_id = v_t and r.project_id = p_project_id and r.month = p_month
    order by r.created_at limit 1;

    if v_id is null then
      insert into public.monthly_reports(project_id, teacher_id, month, strategy_html, adaptation_html,
                                         observation_html, positive_student_id, reflexive_student_id, submitted_at)
      values (p_project_id, v_t, p_month,
              public._app_text_to_html(p_strategy), public._app_text_to_html(p_adaptation),
              public._app_text_to_html(p_observation),
              case when p_set_students then p_positive end,
              case when p_set_students then p_reflexive end,
              case when p_submit then now() end)
      returning id into v_id;
    else
      update public.monthly_reports r set
        strategy_html = case when p_strategy is null then r.strategy_html else public._app_text_to_html(p_strategy) end,
        adaptation_html = case when p_adaptation is null then r.adaptation_html else public._app_text_to_html(p_adaptation) end,
        observation_html = case when p_observation is null then r.observation_html else public._app_text_to_html(p_observation) end,
        positive_student_id = case when p_set_students then p_positive else r.positive_student_id end,
        reflexive_student_id = case when p_set_students then p_reflexive else r.reflexive_student_id end,
        submitted_at = case when p_submit then coalesce(r.submitted_at, now()) else r.submitted_at end,
        updated_at = now()
      where r.id = v_id;
    end if;
  else
    if not exists (select 1 from public.coordinator_project_assignments a
                   where a.coordinator_id = v_c and a.project_id = p_project_id) then
      raise exception 'not_allowed';
    end if;

    select r.id into v_id from public.coordinator_monthly_reports r
    where r.coordinator_id = v_c and r.project_id = p_project_id and r.month = p_month
    order by r.created_at limit 1;

    if v_id is null then
      insert into public.coordinator_monthly_reports(project_id, coordinator_id, month, strategy_html,
                                                     adaptation_html, observation_html, submitted_at)
      values (p_project_id, v_c, p_month,
              public._app_text_to_html(p_strategy), public._app_text_to_html(p_adaptation),
              public._app_text_to_html(p_observation),
              case when p_submit then now() end)
      returning id into v_id;
    else
      update public.coordinator_monthly_reports r set
        strategy_html = case when p_strategy is null then r.strategy_html else public._app_text_to_html(p_strategy) end,
        adaptation_html = case when p_adaptation is null then r.adaptation_html else public._app_text_to_html(p_adaptation) end,
        observation_html = case when p_observation is null then r.observation_html else public._app_text_to_html(p_observation) end,
        submitted_at = case when p_submit then coalesce(r.submitted_at, now()) else r.submitted_at end,
        updated_at = now()
      where r.id = v_id;
    end if;
  end if;

  return v_id;
end;
$$;
revoke all on function public.app_save_monthly_report(uuid, text, text, text, text, uuid, uuid, boolean, boolean) from public, anon;
grant execute on function public.app_save_monthly_report(uuid, text, text, text, text, uuid, uuid, boolean, boolean) to authenticated;
