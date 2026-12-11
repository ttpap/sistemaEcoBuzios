-- 0081: fase 2 de segurança, parte B (aditiva, modo "soft").
--   * helpers de identidade do Modo B (_mb_actor, _mb_can_student, _mb_can_project);
--   * RPCs de aluno, enel_report_rows e prestação de contas ganham p_login/p_password
--     opcionais. Enquanto security_flags.enforced = false, SEM credencial válida
--     continua passando (site antigo não quebra). O 0082 liga a exigência;
--   * RPCs novas (sempre exigem credencial): diretório de professores/coordenadores
--     sem dados sensíveis, oficina (leitura/escrita) e justificativas.
-- As policies anon das tabelas só são removidas no 0082, depois do site novo no ar.

create table if not exists public.security_flags (
  flag text primary key,
  enforced boolean not null default false,
  updated_at timestamptz not null default now()
);
alter table public.security_flags enable row level security;
revoke all on public.security_flags from anon, authenticated;
insert into public.security_flags (flag) values ('student_rpc_creds'), ('staff_rpc_creds')
  on conflict do nothing;

create or replace function public._sec_enforced(p_flag text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select f.enforced from public.security_flags f where f.flag = p_flag), true)
$$;

-- Quem está chamando: admin (JWT), coordenador, professor ou aluno (credencial do Modo B).
create or replace function public._mb_actor(p_login text, p_password text)
returns table(actor_kind text, actor_id uuid)
language plpgsql stable security definer set search_path = public, extensions as $$
declare
  v uuid;
  l text := trim(coalesce(p_login, ''));
begin
  if public.is_admin() then
    return query select 'admin'::text, null::uuid;
    return;
  end if;
  if l = '' or coalesce(trim(p_password), '') = '' then
    return;
  end if;

  select c.id into v from public.coordinators c
   where c.auth_login = l and public._pw_ok(c.auth_password, p_password) and not c.must_change_password limit 1;
  if v is not null then
    return query select 'coordinator'::text, v;
    return;
  end if;

  select t.id into v from public.teachers t
   where t.auth_login = l and public._pw_ok(t.auth_password, p_password) and not t.must_change_password limit 1;
  if v is not null then
    return query select 'teacher'::text, v;
    return;
  end if;

  select s.id into v from public.students s
   where s.registration = l and public._pw_ok(s.auth_password, p_password, true) limit 1;
  if v is not null then
    return query select 'student'::text, v;
    return;
  end if;
end
$$;

create or replace function public._mb_student_id(p_login text, p_password text)
returns uuid language sql stable security definer set search_path = public as $$
  select a.actor_id from public._mb_actor(p_login, p_password) a where a.actor_kind = 'student' limit 1
$$;

-- p_flag NULL = sempre estrito (RPC nova). p_flag preenchido = estrito só quando a flag está ligada.
create or replace function public._mb_can_student(p_student_id uuid, p_login text, p_password text, p_flag text)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare a record; ok boolean := false;
begin
  if p_student_id is not null then
    select * into a from public._mb_actor(p_login, p_password) limit 1;
    if a.actor_kind = 'admin' then
      ok := true;
    elsif a.actor_kind = 'student' then
      ok := (a.actor_id = p_student_id);
    elsif a.actor_kind = 'teacher' then
      ok := exists (
        select 1 from public.class_student_enrollments e
        join public.classes c on c.id = e.class_id
        join public.teacher_project_assignments tpa on tpa.project_id = c.project_id and tpa.teacher_id = a.actor_id
        where e.student_id = p_student_id);
    elsif a.actor_kind = 'coordinator' then
      ok := exists (
        select 1 from public.class_student_enrollments e
        join public.classes c on c.id = e.class_id
        join public.coordinator_project_assignments cpa on cpa.project_id = c.project_id and cpa.coordinator_id = a.actor_id
        where e.student_id = p_student_id);
    end if;
  end if;
  if ok then return true; end if;
  return p_flag is not null and not public._sec_enforced(p_flag);
end
$$;

create or replace function public._mb_can_project(p_project_id uuid, p_login text, p_password text, p_flag text, p_kinds text[])
returns boolean language plpgsql stable security definer set search_path = public as $$
declare a record; ok boolean := false;
begin
  if p_project_id is not null then
    select * into a from public._mb_actor(p_login, p_password) limit 1;
    if a.actor_kind is null or not (a.actor_kind = any(p_kinds)) then
      ok := false;
    elsif a.actor_kind = 'admin' then
      ok := true;
    elsif a.actor_kind = 'teacher' then
      ok := exists (select 1 from public.teacher_project_assignments x where x.teacher_id = a.actor_id and x.project_id = p_project_id);
    elsif a.actor_kind = 'coordinator' then
      ok := exists (select 1 from public.coordinator_project_assignments x where x.coordinator_id = a.actor_id and x.project_id = p_project_id);
    elsif a.actor_kind = 'student' then
      ok := exists (
        select 1 from public.class_student_enrollments e join public.classes c on c.id = e.class_id
        where e.student_id = a.actor_id and c.project_id = p_project_id and e.removed_at is null);
    end if;
  end if;
  if ok then return true; end if;
  return p_flag is not null and not public._sec_enforced(p_flag);
end
$$;

revoke execute on function public._sec_enforced(text) from public, anon, authenticated;
revoke execute on function public._mb_actor(text, text) from public, anon, authenticated;
revoke execute on function public._mb_student_id(text, text) from public, anon, authenticated;
revoke execute on function public._mb_can_student(uuid, text, text, text) from public, anon, authenticated;
revoke execute on function public._mb_can_project(uuid, text, text, text, text[]) from public, anon, authenticated;

-- RPCs de aluno com credencial (modo soft) ---------------------------------
insert into _bk.function_defs (sig, def)
select p.oid::regprocedure::text || ' @0081', pg_get_functiondef(p.oid)
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('mode_b_get_student_profile', 'mode_b_student_month_schedule', 'mode_b_set_student_justification',
                    'mode_b_upsert_student_justification', 'mode_b_class_month_justifications',
                    'mode_b_student_self_update', 'enel_report_rows',
                    'list_prestacao_contas_reports', 'save_prestacao_contas_report', 'delete_prestacao_contas_report')
on conflict do nothing;

drop function public.mode_b_get_student_profile(uuid);
create or replace function public.mode_b_get_student_profile(p_student_id uuid, p_login text default null, p_password text default null)
returns setof students language plpgsql security definer set search_path = public as $$
begin
  if not public._mb_can_student(p_student_id, p_login, p_password, 'student_rpc_creds') then
    raise exception 'not_allowed';
  end if;
  if not exists (select 1 from public.students where id = p_student_id) then
    return;
  end if;
  return query
    select s.id, s.registration, s.full_name, s.social_name, s.email, s.cpf, s.birth_date, s.age, s.cell_phone, s.gender, s.race, coalesce(sp.photo, s.photo) AS photo, s.guardian_name, s.guardian_kinship, s.guardian_phone, s.school_type, s.school_name, s.school_other, s.cep, s.street, s.number, s.complement, s.neighborhood, s.city, s.uf, s.enel_client_number, s.blood_type, s.has_allergy, s.allergy_detail, s.has_special_needs, s.special_needs_detail, s.uses_medication, s.medication_detail, s.has_physical_restriction, s.physical_restriction_detail, s.practiced_activity, s.practiced_activity_detail, s.family_heart_history, s.health_problems, s.health_problems_other, s.observations, s.image_authorization, s.docs_delivered, s.registration_date, s.status, s.class, s.guardian_declaration_confirmed, NULL::text AS auth_password, s.family_heart_history_detail, s.education_level
    from public.students s
    left join public.student_photos sp on sp.student_id = s.id
    where s.id = p_student_id;
end;
$$;

drop function public.mode_b_student_month_schedule(uuid, uuid, text);
create or replace function public.mode_b_student_month_schedule(p_project_id uuid, p_student_id uuid, p_month text, p_login text default null, p_password text default null)
returns table(ymd text, class_id uuid, class_name text, start_time text, end_time text, finalized_at timestamptz, status attendance_status, justification_message text, teacher_names text[])
language sql stable security definer set search_path = public as $$
  WITH params AS (SELECT (p_month || '-01')::date AS start_date),
  range AS (SELECT start_date, (start_date + INTERVAL '1 month')::date AS end_date FROM params)
  SELECT
    to_char(s.date, 'YYYY-MM-DD'), s.class_id, c.name, c.start_time, c.end_time, s.finalized_at, r.status, j.message,
    ARRAY(SELECT t.full_name FROM public.class_teachers ct JOIN public.teachers t ON t.id = ct.teacher_id
          WHERE ct.class_id = s.class_id ORDER BY t.full_name)
  FROM public.attendance_sessions s
  JOIN public.classes c ON c.id = s.class_id
  JOIN public.class_student_enrollments e ON e.class_id = s.class_id
  LEFT JOIN public.attendance_records r ON r.session_id = s.id AND r.student_id = p_student_id
  LEFT JOIN public.student_justifications j
    ON j.project_id = s.project_id AND j.class_id = s.class_id AND j.student_id = p_student_id AND j.date = s.date
  CROSS JOIN range rg
  WHERE s.project_id = p_project_id
    AND e.student_id = p_student_id
    AND e.removed_at IS NULL
    AND s.date >= rg.start_date AND s.date < rg.end_date
    AND public._mb_can_student(p_student_id, p_login, p_password, 'student_rpc_creds')
  ORDER BY s.date ASC, c.start_time ASC
$$;

drop function public.mode_b_set_student_justification(uuid, uuid, uuid, date, text);
create or replace function public.mode_b_set_student_justification(p_project_id uuid, p_class_id uuid, p_student_id uuid, p_date date, p_message text, p_login text default null, p_password text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare existing_id uuid; new_id uuid;
begin
  if not public._mb_can_student(p_student_id, p_login, p_password, 'student_rpc_creds') then
    raise exception 'not_allowed';
  end if;
  SELECT id INTO existing_id FROM public.student_justifications
   WHERE project_id = p_project_id AND class_id = p_class_id AND student_id = p_student_id AND date = p_date LIMIT 1;
  IF existing_id IS NOT NULL THEN
    UPDATE public.student_justifications SET message = p_message WHERE id = existing_id;
    RETURN existing_id;
  END IF;
  INSERT INTO public.student_justifications (project_id, class_id, student_id, date, message)
  VALUES (p_project_id, p_class_id, p_student_id, p_date, p_message) RETURNING id INTO new_id;
  RETURN new_id;
end;
$$;

drop function public.mode_b_upsert_student_justification(uuid, uuid, uuid, uuid, date, date, text);
create or replace function public.mode_b_upsert_student_justification(p_id uuid, p_project_id uuid, p_class_id uuid, p_student_id uuid, p_date date, p_end_date date, p_message text, p_login text default null, p_password text default null)
returns uuid language plpgsql security definer set search_path = public as $$
begin
  if not public._mb_can_student(p_student_id, p_login, p_password, 'student_rpc_creds') then
    raise exception 'not_allowed';
  end if;
  INSERT INTO public.student_justifications (id, project_id, class_id, student_id, date, end_date, message)
  VALUES (p_id, p_project_id, p_class_id, p_student_id, p_date, NULLIF(p_end_date, p_date), p_message)
  ON CONFLICT (id) DO UPDATE
    SET date = EXCLUDED.date, end_date = EXCLUDED.end_date, message = EXCLUDED.message
    WHERE public.student_justifications.student_id = p_student_id;
  RETURN p_id;
end;
$$;

drop function public.mode_b_class_month_justifications(uuid, uuid, text);
create or replace function public.mode_b_class_month_justifications(p_project_id uuid, p_class_id uuid, p_month text, p_login text default null, p_password text default null)
returns table(id uuid, student_id uuid, ymd text, end_ymd text, message text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  WITH params AS (SELECT (p_month || '-01')::date AS month_start),
  range AS (SELECT month_start, (month_start + INTERVAL '1 month')::date AS month_end FROM params)
  SELECT j.id, j.student_id, to_char(j.date, 'YYYY-MM-DD'), to_char(COALESCE(j.end_date, j.date), 'YYYY-MM-DD'), j.message, j.created_at
  FROM public.student_justifications j
  CROSS JOIN range rg
  WHERE j.project_id = p_project_id AND j.class_id = p_class_id
    AND j.date < rg.month_end AND COALESCE(j.end_date, j.date) >= rg.month_start
    AND (public._mb_can_project(p_project_id, p_login, p_password, 'student_rpc_creds', array['admin','coordinator','teacher'])
         OR j.student_id = public._mb_student_id(p_login, p_password))
  ORDER BY j.date DESC, j.created_at DESC
$$;

drop function public.mode_b_student_self_update(uuid, text, text, text, text, date, integer, text, text, text, text, text, text, text, boolean, text, text, text, text, text, text, text, text, text, text, text, boolean, text, boolean, text, boolean, text, boolean, text, boolean, text, boolean, text, text[], text, text, text, text, text);
create or replace function public.mode_b_student_self_update(p_student_id uuid, p_full_name text, p_social_name text, p_email text, p_cpf text, p_birth_date date, p_age integer, p_cell_phone text, p_gender text, p_race text, p_photo text, p_guardian_name text, p_guardian_kinship text, p_guardian_phone text, p_guardian_declaration_confirmed boolean, p_school_type text, p_school_name text, p_school_other text, p_cep text, p_street text, p_number text, p_complement text, p_neighborhood text, p_city text, p_uf text, p_blood_type text, p_has_allergy boolean, p_allergy_detail text, p_has_special_needs boolean, p_special_needs_detail text, p_uses_medication boolean, p_medication_detail text, p_has_physical_restriction boolean, p_physical_restriction_detail text, p_practiced_activity boolean, p_practiced_activity_detail text, p_family_heart_history boolean, p_family_heart_history_detail text, p_health_problems text[], p_health_problems_other text, p_observations text, p_image_authorization text, p_enel_client_number text, p_education_level text default null, p_login text default null, p_password text default null)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if not public._mb_can_student(p_student_id, p_login, p_password, 'student_rpc_creds') then
    raise exception 'not_allowed';
  end if;
  IF NOT EXISTS (SELECT 1 FROM public.students WHERE id = p_student_id) THEN
    RETURN false;
  END IF;
  UPDATE public.students SET
    full_name = p_full_name, social_name = p_social_name, email = p_email, cpf = p_cpf, birth_date = p_birth_date,
    age = p_age, cell_phone = p_cell_phone, gender = p_gender, race = p_race, photo = p_photo,
    guardian_name = p_guardian_name, guardian_kinship = p_guardian_kinship, guardian_phone = p_guardian_phone,
    guardian_declaration_confirmed = p_guardian_declaration_confirmed,
    school_type = p_school_type, school_name = p_school_name, school_other = p_school_other,
    cep = p_cep, street = p_street, number = p_number, complement = p_complement,
    neighborhood = p_neighborhood, city = p_city, uf = p_uf, blood_type = p_blood_type,
    has_allergy = p_has_allergy, allergy_detail = p_allergy_detail,
    has_special_needs = p_has_special_needs, special_needs_detail = p_special_needs_detail,
    uses_medication = p_uses_medication, medication_detail = p_medication_detail,
    has_physical_restriction = p_has_physical_restriction, physical_restriction_detail = p_physical_restriction_detail,
    practiced_activity = p_practiced_activity, practiced_activity_detail = p_practiced_activity_detail,
    family_heart_history = p_family_heart_history, family_heart_history_detail = p_family_heart_history_detail,
    health_problems = p_health_problems, health_problems_other = p_health_problems_other,
    observations = p_observations, image_authorization = p_image_authorization,
    enel_client_number = p_enel_client_number,
    education_level = COALESCE(NULLIF(trim(p_education_level), ''), education_level)
  WHERE id = p_student_id;
  RETURN true;
end;
$$;

-- Relatório ENEL e prestação de contas: exigem staff do projeto --------------
drop function public.enel_report_rows(uuid, text, uuid);
create or replace function public.enel_report_rows(p_project_id uuid, p_month text, p_class_id uuid default null, p_login text default null, p_password text default null)
returns table(student_id uuid, full_name text, social_name text, cell_phone text, birth_date date, age integer, cpf text, enel_client_number text, class_name text)
language plpgsql stable security definer set search_path = public as $$
declare
  v_role public.app_role;
  v_start date;
  v_end date;
begin
  if not exists (select 1 from public.projects where id = p_project_id and finalized_at is null) then
    return;
  end if;
  select p.role into v_role from public.profiles p where p.user_id = auth.uid();
  if not (v_role in ('admin', 'coordinator', 'teacher')
          or public._mb_can_project(p_project_id, p_login, p_password, 'staff_rpc_creds', array['admin','coordinator','teacher'])) then
    raise exception 'forbidden';
  end if;
  if p_month !~ '^[0-9]{4}-[0-9]{2}$' then raise exception 'invalid_month'; end if;
  v_start := to_date(p_month || '-01', 'YYYY-MM-DD');
  v_end := (v_start + interval '1 month - 1 day')::date;

  return query
  with enrolled as (
    select distinct on (cse.student_id) cse.student_id, c.id as class_id, c.name as c_name
    from public.class_student_enrollments cse
    join public.classes c on c.id = cse.class_id
    where c.project_id = p_project_id
      and (p_class_id is null or c.id = p_class_id)
      and cse.enrolled_at::date <= v_end
      and (cse.removed_at is null or cse.removed_at::date >= v_start)
    order by cse.student_id, c.name
  )
  select s.id, s.full_name, nullif(trim(s.social_name), ''), coalesce(s.cell_phone, ''), s.birth_date,
         coalesce(date_part('year', age(v_end, s.birth_date))::int, s.age, 0),
         coalesce(s.cpf, ''), coalesce(s.enel_client_number, ''), e.c_name
  from enrolled e join public.students s on s.id = e.student_id
  order by s.full_name;
end;
$$;

drop function public.list_prestacao_contas_reports(uuid);
create or replace function public.list_prestacao_contas_reports(p_project_id uuid, p_login text default null, p_password text default null)
returns setof prestacao_contas_reports language plpgsql security definer set search_path = public as $$
begin
  if not public._mb_can_project(p_project_id, p_login, p_password, 'staff_rpc_creds', array['admin','coordinator','teacher']) then
    raise exception 'not_allowed';
  end if;
  return query select * from public.prestacao_contas_reports where project_id = p_project_id order by updated_at desc;
end;
$$;

drop function public.save_prestacao_contas_report(uuid, uuid, text, text, text, jsonb);
create or replace function public.save_prestacao_contas_report(p_id uuid, p_project_id uuid, p_title text, p_month text, p_text text, p_photos jsonb, p_login text default null, p_password text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not public._mb_can_project(p_project_id, p_login, p_password, 'staff_rpc_creds', array['admin','coordinator','teacher']) then
    raise exception 'not_allowed';
  end if;
  IF p_id IS NOT NULL THEN
    UPDATE public.prestacao_contas_reports
       SET title = p_title, month = p_month, text = p_text, photos = p_photos, updated_at = now()
     WHERE id = p_id AND project_id = p_project_id;
    v_id := p_id;
  ELSE
    INSERT INTO public.prestacao_contas_reports (project_id, title, month, text, photos)
    VALUES (p_project_id, p_title, p_month, p_text, p_photos) RETURNING id INTO v_id;
  END IF;
  RETURN v_id;
end;
$$;

drop function public.delete_prestacao_contas_report(uuid, uuid);
create or replace function public.delete_prestacao_contas_report(p_id uuid, p_project_id uuid, p_login text default null, p_password text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public._mb_can_project(p_project_id, p_login, p_password, 'staff_rpc_creds', array['admin','coordinator','teacher']) then
    raise exception 'not_allowed';
  end if;
  delete from public.prestacao_contas_reports where id = p_id and project_id = p_project_id;
end;
$$;

-- Diretório de professores/coordenadores sem dado sensível ------------------
create or replace function public.mode_b_list_teachers(p_login text, p_password text)
returns setof teachers language plpgsql stable security definer set search_path = public as $$
declare a record; v_projects uuid[];
begin
  select * into a from public._mb_actor(p_login, p_password) limit 1;
  if a.actor_kind is null or a.actor_kind = 'student' then
    raise exception 'not_allowed';
  end if;
  if a.actor_kind = 'coordinator' then
    select coalesce(array_agg(x.project_id), '{}') into v_projects
      from public.coordinator_project_assignments x where x.coordinator_id = a.actor_id;
  end if;
  return query
    select (jsonb_populate_record(null::public.teachers,
      case
        when a.actor_kind = 'admin'
          or (a.actor_kind = 'coordinator' and exists (
                select 1 from public.teacher_project_assignments tpa
                where tpa.teacher_id = t.id and tpa.project_id = any(v_projects)))
        then to_jsonb(t) || '{"auth_password":null,"must_change_password":false}'::jsonb
        else jsonb_build_object('id', t.id, 'full_name', t.full_name, 'photo', t.photo,
                                'status', t.status, 'registration_date', t.registration_date)
      end)).*
    from public.teachers t
    order by t.registration_date desc;
end;
$$;

create or replace function public.mode_b_list_coordinators(p_login text, p_password text)
returns setof coordinators language plpgsql stable security definer set search_path = public as $$
declare a record;
begin
  select * into a from public._mb_actor(p_login, p_password) limit 1;
  if a.actor_kind is null or a.actor_kind = 'student' then
    raise exception 'not_allowed';
  end if;
  return query
    select (jsonb_populate_record(null::public.coordinators,
      case
        when a.actor_kind = 'admin' or (a.actor_kind = 'coordinator' and a.actor_id = c.id)
        then to_jsonb(c) || '{"auth_password":null,"must_change_password":false}'::jsonb
        else jsonb_build_object('id', c.id, 'full_name', c.full_name, 'photo', c.photo,
                                'status', c.status, 'registration_date', c.registration_date)
      end)).*
    from public.coordinators c
    order by c.registration_date desc;
end;
$$;

-- Justificativas (substitui leitura direta da tabela pelo anon) -------------
create or replace function public.mode_b_project_justifications(p_login text, p_password text, p_project_id uuid)
returns setof student_justifications language plpgsql stable security definer set search_path = public as $$
begin
  if not public._mb_can_project(p_project_id, p_login, p_password, null, array['admin','coordinator','teacher']) then
    raise exception 'not_allowed';
  end if;
  return query select * from public.student_justifications where project_id = p_project_id order by created_at desc;
end;
$$;

create or replace function public.mode_b_student_justifications(p_student_id uuid, p_login text, p_password text, p_class_ids uuid[], p_from date, p_to date)
returns setof student_justifications language plpgsql stable security definer set search_path = public as $$
begin
  if not public._mb_can_student(p_student_id, p_login, p_password, null) then
    raise exception 'not_allowed';
  end if;
  return query
    select * from public.student_justifications j
     where j.student_id = p_student_id and j.class_id = any(p_class_ids) and j.date >= p_from and j.date < p_to
     order by j.date desc;
end;
$$;

create or replace function public.mode_b_delete_student_justification(p_id uuid, p_login text, p_password text)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_student uuid;
begin
  select student_id into v_student from public.student_justifications where id = p_id;
  if v_student is null then return false; end if;
  if not public._mb_can_student(v_student, p_login, p_password, null) then
    raise exception 'not_allowed';
  end if;
  delete from public.student_justifications where id = p_id;
  return true;
end;
$$;

-- Oficina (escalas): leitura e escrita só por RPC ------------------------------
create or replace function public.mode_b_oficina_read(p_login text, p_password text, p_mode text, p_project_id uuid default null, p_schedule_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  pid uuid := p_project_id;
  a record;
  v_sched jsonb; v_sess jsonb; v_acts jsonb; v_ids uuid[]; v_sess_ids uuid[];
begin
  if p_mode = 'schedule_full' then
    select s.project_id into pid from public.oficina_schedules s where s.id = p_schedule_id;
    if pid is null then return null; end if;
  end if;
  if not public._mb_can_project(pid, p_login, p_password, null, array['admin','coordinator','teacher']) then
    raise exception 'not_allowed';
  end if;
  select * into a from public._mb_actor(p_login, p_password) limit 1;

  select coalesce(array_agg(s.id), '{}') into v_ids
    from public.oficina_schedules s
   where s.project_id = pid
     and (p_mode <> 'schedule_full' or s.id = p_schedule_id)
     and (p_mode <> 'project_sent' or s.sent_at is not null)
     and (a.actor_kind <> 'teacher' or s.sent_at is not null);

  select coalesce(jsonb_agg(to_jsonb(s) order by s.week_number desc), '[]') into v_sched
    from public.oficina_schedules s where s.id = any(v_ids);
  if p_mode = 'project_all' then
    return jsonb_build_object('schedules', v_sched, 'sessions', '[]'::jsonb, 'activities', '[]'::jsonb);
  end if;

  select coalesce(jsonb_agg(to_jsonb(ss) order by ss.date), '[]'), coalesce(array_agg(ss.id), '{}')
    into v_sess, v_sess_ids from public.oficina_schedule_sessions ss where ss.schedule_id = any(v_ids);
  select coalesce(jsonb_agg(to_jsonb(ac) order by ac.order_index), '[]') into v_acts
    from public.oficina_schedule_activities ac where ac.session_id = any(v_sess_ids);
  return jsonb_build_object('schedules', v_sched, 'sessions', v_sess, 'activities', v_acts);
end;
$$;

create or replace function public.mode_b_oficina_write(p_login text, p_password text, p_op text, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  pid uuid; r jsonb; d jsonb; keep uuid[]; sid uuid; v_out jsonb := '[]'::jsonb; rid uuid;
begin
  case p_op
    when 'create_schedule' then
      pid := (p_payload ->> 'project_id')::uuid;
    when 'delete_schedule', 'send_schedule', 'update_meta' then
      select s.project_id into pid from public.oficina_schedules s where s.id = (p_payload ->> 'id')::uuid;
    when 'create_session' then
      select s.project_id into pid from public.oficina_schedules s where s.id = (p_payload ->> 'schedule_id')::uuid;
    when 'update_holiday', 'delete_session' then
      select s.project_id into pid from public.oficina_schedule_sessions ss
        join public.oficina_schedules s on s.id = ss.schedule_id where ss.id = (p_payload ->> 'id')::uuid;
    when 'save_activities' then
      sid := (p_payload ->> 'session_id')::uuid;
      select s.project_id into pid from public.oficina_schedule_sessions ss
        join public.oficina_schedules s on s.id = ss.schedule_id where ss.id = sid;
    else
      raise exception 'bad_op';
  end case;

  if pid is null or not public._mb_can_project(pid, p_login, p_password, null, array['admin','coordinator']) then
    raise exception 'not_allowed';
  end if;

  case p_op
    when 'create_schedule' then
      insert into public.oficina_schedules (project_id, week_number, week_start_date, created_by)
      values (pid, (p_payload ->> 'week_number')::int, (p_payload ->> 'week_start_date')::date, p_payload ->> 'created_by')
      returning to_jsonb(oficina_schedules.*) into r;
      return r;
    when 'delete_schedule' then
      delete from public.oficina_schedules where id = (p_payload ->> 'id')::uuid;
      return 'null'::jsonb;
    when 'send_schedule' then
      update public.oficina_schedules set sent_at = now() where id = (p_payload ->> 'id')::uuid;
      return 'null'::jsonb;
    when 'update_meta' then
      update public.oficina_schedules
         set week_number = coalesce((p_payload ->> 'week_number')::int, week_number),
             week_start_date = coalesce((p_payload ->> 'week_start_date')::date, week_start_date)
       where id = (p_payload ->> 'id')::uuid;
      return 'null'::jsonb;
    when 'create_session' then
      insert into public.oficina_schedule_sessions (schedule_id, turma_id, date, is_holiday)
      values ((p_payload ->> 'schedule_id')::uuid, (p_payload ->> 'turma_id')::uuid, (p_payload ->> 'date')::date,
              coalesce((p_payload ->> 'is_holiday')::boolean, false))
      returning to_jsonb(oficina_schedule_sessions.*) into r;
      return r;
    when 'update_holiday' then
      update public.oficina_schedule_sessions set is_holiday = (p_payload ->> 'is_holiday')::boolean
       where id = (p_payload ->> 'id')::uuid;
      return 'null'::jsonb;
    when 'delete_session' then
      delete from public.oficina_schedule_sessions where id = (p_payload ->> 'id')::uuid;
      return 'null'::jsonb;
    when 'save_activities' then
      select coalesce(array_agg((x ->> 'id')::uuid) filter (where x ->> 'id' is not null), '{}')
        into keep from jsonb_array_elements(coalesce(p_payload -> 'drafts', '[]')) x;
      delete from public.oficina_schedule_activities where session_id = sid and not (id = any(keep));
      for d in select * from jsonb_array_elements(coalesce(p_payload -> 'drafts', '[]')) loop
        if d ->> 'id' is not null then
          update public.oficina_schedule_activities
             set name = d ->> 'name', duration_minutes = (d ->> 'duration_minutes')::int,
                 order_index = (d ->> 'order_index')::int, teacher_id = d ->> 'teacher_id'
           where id = (d ->> 'id')::uuid and session_id = sid
           returning to_jsonb(oficina_schedule_activities.*) into r;
        else
          insert into public.oficina_schedule_activities (session_id, name, duration_minutes, order_index, teacher_id)
          values (sid, d ->> 'name', (d ->> 'duration_minutes')::int, (d ->> 'order_index')::int, d ->> 'teacher_id')
          returning to_jsonb(oficina_schedule_activities.*) into r;
        end if;
        if r is not null then v_out := v_out || jsonb_build_array(r); end if;
        r := null;
      end loop;
      return v_out;
  end case;
  return null;
end;
$$;

-- Grants: RPCs do Modo B ficam chamáveis por anon/authenticated (credencial vai nos parâmetros).
do $g$
declare r record;
begin
  for r in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'mode_b_get_student_profile', 'mode_b_student_month_schedule', 'mode_b_set_student_justification',
      'mode_b_upsert_student_justification', 'mode_b_class_month_justifications', 'mode_b_student_self_update',
      'enel_report_rows', 'list_prestacao_contas_reports', 'save_prestacao_contas_report',
      'delete_prestacao_contas_report', 'mode_b_list_teachers', 'mode_b_list_coordinators',
      'mode_b_project_justifications', 'mode_b_student_justifications', 'mode_b_delete_student_justification',
      'mode_b_oficina_read', 'mode_b_oficina_write')
  loop
    execute format('revoke execute on function %s from public', r.sig);
    execute format('grant execute on function %s to anon, authenticated', r.sig);
  end loop;
end
$g$;
