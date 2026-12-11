-- 0082: liga a exigência de credencial e fecha a leitura/escrita anon (fase 2 de segurança).
-- Só aplicar com o site da 0081 no ar (commit f20b59f). Reverter: ver o fim do arquivo.
--   * RPCs de aluno, ENEL e prestação de contas passam a recusar chamada sem credencial válida;
--   * anon deixa de ler teachers, coordinators, student_justifications e de ler/escrever oficina_*;
--   * students: anon só mantém INSERT (cadastro público); photographers/teachers/coordinators sem acesso anon.

update public.security_flags set enforced = true, updated_at = now();

drop policy if exists teachers_anon_read on public.teachers;
drop policy if exists coordinators_anon_select on public.coordinators;
drop policy if exists student_justifications_anon_select on public.student_justifications;

-- oficina_*: acesso só pelas RPCs mode_b_oficina_read/write (SECURITY DEFINER).
drop policy if exists "Anon read oficina_activity_templates" on public.oficina_activity_templates;
drop policy if exists "Anon write oficina_activity_templates" on public.oficina_activity_templates;
drop policy if exists "Admin full access on oficina_activity_templates" on public.oficina_activity_templates;
drop policy if exists anon_all on public.oficina_schedule_activities;
drop policy if exists auth_all on public.oficina_schedule_activities;
drop policy if exists "Anon read oficina_schedule_sessions" on public.oficina_schedule_sessions;
drop policy if exists "Anon write oficina_schedule_sessions" on public.oficina_schedule_sessions;
drop policy if exists "Admin full access on oficina_schedule_sessions" on public.oficina_schedule_sessions;
drop policy if exists "Anon read oficina_schedules" on public.oficina_schedules;
drop policy if exists "Anon write oficina_schedules" on public.oficina_schedules;
drop policy if exists "Admin full access on oficina_schedules" on public.oficina_schedules;

revoke all on public.teachers, public.coordinators, public.photographers, public.student_justifications,
  public.oficina_activity_templates, public.oficina_schedule_activities,
  public.oficina_schedule_sessions, public.oficina_schedules from anon;
revoke all on public.students from anon;
grant insert on public.students to anon;

-- Reverter (se algo quebrar): update public.security_flags set enforced = false;
--   e recriar as policies anon removidas acima (create policy ... to anon using (true)).
