-- 0076: coordenador do projeto (ou admin) lê os relatórios mensais dos professores.
-- Lista todos os professores designados ao projeto, com ou sem relatório no mês.
create or replace function public.app_team_monthly_reports(p_project_id uuid, p_month text)
returns table(
  teacher_id uuid,
  teacher_name text,
  report_id uuid,
  strategy text,
  adaptation text,
  observation text,
  positive_name text,
  reflexive_name text,
  submitted_at timestamptz,
  updated_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
begin
  if p_project_id is null or p_month is null or p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
    raise exception 'invalid_input';
  end if;
  if not exists (select 1 from public.projects pr where pr.id = p_project_id and pr.finalized_at is null) then
    raise exception 'not_allowed';
  end if;
  if not (
    public.is_admin()
    or (public.current_coordinator_id() is not null
        and exists (select 1 from public.coordinator_project_assignments a
                    where a.coordinator_id = public.current_coordinator_id() and a.project_id = p_project_id))
  ) then
    raise exception 'not_allowed';
  end if;

  return query
    select t.id, t.full_name, r.id,
           public._app_html_to_text(r.strategy_html),
           public._app_html_to_text(r.adaptation_html),
           public._app_html_to_text(r.observation_html),
           coalesce(nullif(trim(sp.social_name), ''), sp.full_name),
           coalesce(nullif(trim(sr.social_name), ''), sr.full_name),
           r.submitted_at, r.updated_at
    from public.teacher_project_assignments tpa
    join public.teachers t on t.id = tpa.teacher_id
    left join lateral (
      select m.* from public.monthly_reports m
      where m.teacher_id = t.id and m.project_id = p_project_id and m.month = p_month
      order by m.created_at limit 1
    ) r on true
    left join public.students sp on sp.id = r.positive_student_id
    left join public.students sr on sr.id = r.reflexive_student_id
    where tpa.project_id = p_project_id
    order by t.full_name;
end;
$$;
revoke all on function public.app_team_monthly_reports(uuid, text) from public, anon;
grant execute on function public.app_team_monthly_reports(uuid, text) to authenticated;
