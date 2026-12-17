-- Autorização de uso de imagem: comprovante (quando e por onde) de cada vez
-- que um aluno passa a "authorized", e RPC para o aluno/responsável autorizar
-- pela área do aluno (lembrete no painel). Tabela separada de students para
-- não mexer nas RPCs que listam as colunas de students uma a uma.

CREATE TABLE IF NOT EXISTS public.image_authorization_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  student_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  authorized_at timestamptz NOT NULL DEFAULT now(),
  source text NOT NULL,           -- area_aluno | inscricao | cadastro
  previous_value text
);

CREATE INDEX IF NOT EXISTS image_authorization_log_student_idx
  ON public.image_authorization_log (student_id, authorized_at DESC);

ALTER TABLE public.image_authorization_log ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS image_authorization_log_admin_read ON public.image_authorization_log;
CREATE POLICY image_authorization_log_admin_read ON public.image_authorization_log
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = auth.uid() AND p.role = 'admin'));

-- Registra toda passagem para "authorized" (inscrição, edição ou área do aluno).
CREATE OR REPLACE FUNCTION public.students_log_image_authorization()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.image_authorization = 'authorized'
     AND (TG_OP = 'INSERT' OR OLD.image_authorization IS DISTINCT FROM 'authorized') THEN
    INSERT INTO public.image_authorization_log (student_id, source, previous_value)
    VALUES (
      NEW.id,
      coalesce(nullif(current_setting('app.image_auth_source', true), ''),
               CASE WHEN TG_OP = 'INSERT' THEN 'inscricao' ELSE 'cadastro' END),
      CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE OLD.image_authorization END
    );
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_students_log_image_authorization ON public.students;
CREATE TRIGGER trg_students_log_image_authorization
  AFTER INSERT OR UPDATE OF image_authorization ON public.students
  FOR EACH ROW EXECUTE FUNCTION public.students_log_image_authorization();

-- Aluno (ou responsável) autoriza pela área do aluno.
CREATE OR REPLACE FUNCTION public.mode_b_student_authorize_image(
  p_student_id uuid,
  p_login text DEFAULT NULL,
  p_password text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_kind text;
BEGIN
  IF NOT public._mb_can_student(p_student_id, p_login, p_password, 'student_rpc_creds') THEN
    RAISE EXCEPTION 'not_allowed';
  END IF;

  -- Comprovante diz quem autorizou: o próprio aluno/responsável ou a equipe.
  SELECT a.actor_kind INTO v_kind FROM public._mb_actor(p_login, p_password) a LIMIT 1;
  PERFORM set_config('app.image_auth_source',
    CASE WHEN v_kind = 'student' THEN 'area_aluno' ELSE 'equipe_' || coalesce(v_kind, 'desconhecido') END, true);

  UPDATE public.students
  SET image_authorization = 'authorized'
  WHERE id = p_student_id
    AND image_authorization IS DISTINCT FROM 'authorized';

  RETURN true;
END;
$function$;

REVOKE ALL ON FUNCTION public.mode_b_student_authorize_image(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mode_b_student_authorize_image(uuid, text, text) TO anon, authenticated;
