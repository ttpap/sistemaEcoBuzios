import { useState } from "react";
import { Camera } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { modeBCredParams } from "@/utils/mode-b-creds";
import { showError, showSuccess } from "@/utils/toast";
import { IMAGE_TERM_TEXT, IMAGE_TERM_WHY } from "@/constants/image-term";

type Props = {
  studentId: string;
  onAuthorized: () => void;
};

// Lembrete na área do aluno para quem ainda não autorizou o uso de imagem.
// Não bloqueia o painel: explica o motivo e grava a autorização (com data,
// em image_authorization_log) quando o responsável confirma.
export function ImageAuthorizationReminder({ studentId, onAuthorized }: Props) {
  const [open, setOpen] = useState(false);
  const [agree, setAgree] = useState(false);
  const [saving, setSaving] = useState(false);

  const confirm = async () => {
    if (!agree) return;
    setSaving(true);
    try {
      const { error } = await supabase.rpc("mode_b_student_authorize_image", {
        p_student_id: studentId,
        ...modeBCredParams(),
      });
      if (error) throw error;
      showSuccess("Autorização registrada. Obrigado!");
      setOpen(false);
      onAuthorized();
    } catch {
      showError("Não foi possível registrar a autorização. Tente de novo ou fale com a coordenação.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className="rounded-[2rem] border-2 border-amber-300 bg-amber-50 p-5 sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <Camera className="mt-0.5 h-6 w-6 shrink-0 text-amber-600" />
            <div className="space-y-1 text-sm text-amber-900">
              <p className="font-black">Falta a autorização de uso de imagem</p>
              <p>
                {IMAGE_TERM_WHY} Por isso a autorização é necessária para participar do projeto. Qualquer dúvida,
                converse com a coordenação.
              </p>
            </div>
          </div>
          <Button
            type="button"
            onClick={() => { setAgree(false); setOpen(true); }}
            className="shrink-0 rounded-2xl bg-amber-600 font-black hover:bg-amber-700"
          >
            Ler e autorizar
          </Button>
        </div>
      </div>

      <Dialog open={open} onOpenChange={(o) => { if (!saving) setOpen(o); }}>
        <DialogContent className="rounded-[2rem] max-w-lg">
          <DialogHeader>
            <DialogTitle className="font-black">Termo de Autorização de Uso de Imagem</DialogTitle>
          </DialogHeader>
          <p className="text-sm leading-relaxed text-slate-600">{IMAGE_TERM_TEXT}</p>
          <label htmlFor="img-auth-reminder" className="flex cursor-pointer items-start gap-3 rounded-2xl border-2 border-slate-200 bg-slate-50 p-4">
            <Checkbox
              id="img-auth-reminder"
              className="mt-0.5 h-5 w-5"
              checked={agree}
              onCheckedChange={(v) => setAgree(Boolean(v))}
              disabled={saving}
            />
            <span className="text-sm font-black text-slate-800">
              Sou o(a) responsável legal pelo(a) aluno(a) (ou o próprio aluno maior de 18 anos), li o termo e AUTORIZO
              o uso de imagem e voz.
            </span>
          </label>
          <p className="text-xs text-slate-500">Prefere conversar antes? Procure a coordenação do projeto.</p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" className="rounded-2xl font-bold" onClick={() => setOpen(false)} disabled={saving}>
              Agora não
            </Button>
            <Button type="button" className="rounded-2xl font-black" onClick={confirm} disabled={!agree || saving}>
              {saving ? "Registrando..." : "Confirmar autorização"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
