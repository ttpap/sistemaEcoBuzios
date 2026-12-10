-- 0068: fecha as RPCs mobile_* (criadas pelo painel em abr/2026 para o app
-- mobile antigo, nunca publicado). São SECURITY DEFINER e não conferem
-- credencial: qualquer um com a anon key lia ficha de aluno (CPF, saúde),
-- gravava/apagava presença e criava turmas. O web não usa nenhuma delas.
-- O app de gestão novo vai usar RPCs com credencial (ou Supabase Auth).
do $$
declare
  f regprocedure;
begin
  for f in
    select p.oid::regprocedure
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like 'mobile\_%'
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
  end loop;
end $$;
