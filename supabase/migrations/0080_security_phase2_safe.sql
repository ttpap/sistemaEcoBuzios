-- 0080: fase 2 de segurança, parte que NÃO muda comportamento do site.
--   1. convites de professor/coordenador/fotógrafo só para admin logado
--      (antes qualquer anônimo gerava convite e se cadastrava como staff);
--   2. funções internas/gatilhos deixam de ser chamáveis por anon/authenticated;
--   3. admin_local_bootstrap_admin: senha fixa removida do corpo da função;
--   4. cadastro por e-mail/senha no Supabase Auth fechado por gatilho em
--      auth.users (Google e Apple continuam criando conta; contas e-mail que
--      já existem, ex. a de revisão da Apple, continuam logando).
-- Backup das definições antigas em _bk.function_defs (convenção da 0069+).

insert into _bk.function_defs (sig, def)
select p.oid::regprocedure::text || ' @0080', pg_get_functiondef(p.oid)
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('create_staff_public_invite', 'create_photographer_invite', 'admin_local_bootstrap_admin')
on conflict do nothing;

-- 1. convites: só admin ---------------------------------------------------
create or replace function public.create_staff_public_invite(p_role text)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'extensions'
as $$
declare
  v_token text;
  v_expires timestamptz;
begin
  if not coalesce(public.is_admin(), false) then
    raise exception 'forbidden';
  end if;
  if p_role not in ('teacher', 'coordinator') then
    raise exception 'Invalid role: %', p_role;
  end if;

  v_token := encode(gen_random_bytes(32), 'hex');
  v_expires := now() + interval '7 days';

  insert into public.staff_invites (role, token, expires_at)
  values (p_role, v_token, v_expires);

  return jsonb_build_object('ok', true, 'token', v_token, 'expiresAt', v_expires);
end;
$$;

create or replace function public.create_photographer_invite()
returns table(token text, expires_at timestamptz)
language plpgsql
security definer
set search_path to 'public', 'extensions'
as $$
declare
  v_token text;
  v_expires timestamptz;
begin
  if not coalesce(public.is_admin(), false) then
    raise exception 'forbidden';
  end if;
  v_token := encode(gen_random_bytes(24), 'hex');
  v_expires := now() + interval '14 days';

  insert into public.photographer_invites (token, expires_at)
  values (v_token, v_expires);

  return query select v_token, v_expires;
end;
$$;

revoke execute on function public.create_staff_public_invite(text) from public, anon;
revoke execute on function public.create_photographer_invite() from public, anon;
grant execute on function public.create_staff_public_invite(text) to authenticated;
grant execute on function public.create_photographer_invite() to authenticated;

-- 2/3. funções internas e gatilhos ---------------------------------------
create or replace function public.admin_local_bootstrap_admin(p_admin_password text)
returns boolean
language sql
security definer
set search_path to 'public'
as $$ select false $$;

revoke execute on function public.admin_local_bootstrap_admin(text) from public, anon, authenticated;
revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
revoke execute on function public.handle_new_user_profiles() from public, anon, authenticated;
revoke execute on function public.move_student_photo() from public, anon, authenticated;
revoke execute on function public.enqueue_student_welcome() from public, anon, authenticated;
revoke execute on function public.set_updated_at() from public, anon, authenticated;
revoke execute on function public.institucional_acoes_touch() from public, anon, authenticated;

-- 4. fecha cadastro público por e-mail/senha ------------------------------
-- Desligar "Allow new users to sign up" no painel também bloquearia Google/Apple
-- (aluno novo não conseguiria entrar). Por isso o bloqueio é só do provider e-mail.
-- Para criar um usuário e-mail de propósito: set local app.allow_email_signup = '1'.
create or replace function public.block_public_email_signup()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_provider text := coalesce(new.raw_app_meta_data ->> 'provider', 'email');
begin
  if coalesce(new.is_anonymous, false) then
    raise exception 'signup_disabled';
  end if;
  if v_provider = 'email'
     and coalesce(current_setting('app.allow_email_signup', true), '') <> '1' then
    raise exception 'signup_disabled';
  end if;
  return new;
end;
$$;

revoke execute on function public.block_public_email_signup() from public, anon, authenticated;

drop trigger if exists block_public_email_signup on auth.users;
create trigger block_public_email_signup
  before insert on auth.users
  for each row execute function public.block_public_email_signup();
