"use client";

import React, { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { KeyRound, ShieldCheck } from "lucide-react";
import { showError, showSuccess } from "@/utils/toast";
import { getTeacherSessionLogin, getTeacherSessionPassword, setTeacherSessionPassword } from "@/utils/teacher-auth";
import {
  getCoordinatorSessionLogin,
  getCoordinatorSessionPassword,
  setCoordinatorSessionPassword,
} from "@/utils/coordinator-auth";

type Role = "teacher" | "coordinator";

const CHECKED_KEY = "ecobuzios_pw_checked";

function creds(role: Role): { login: string; password: string } | null {
  const login = role === "teacher" ? getTeacherSessionLogin() : getCoordinatorSessionLogin();
  const password = role === "teacher" ? getTeacherSessionPassword() : getCoordinatorSessionPassword();
  if (!login || !password) return null;
  return { login, password };
}

/**
 * Professor/coordenador com must_change_password=true (migração 0070) só vê a
 * tela "Crie sua senha pessoal" até trocar a senha padrão. Se a checagem
 * falhar (rede, RPC ausente) o acesso NÃO é bloqueado: o banco é quem recusa.
 */
export default function StaffPasswordGate({ role, children }: { role: Role; children: React.ReactNode }) {
  const [state, setState] = useState<"checking" | "must_change" | "ok">("checking");
  const [pw1, setPw1] = useState("");
  const [pw2, setPw2] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    const c = creds(role);
    if (!c || sessionStorage.getItem(CHECKED_KEY) === `${role}:${c.login}`) {
      setState("ok");
      return;
    }
    (async () => {
      try {
        const { data, error } = await supabase.rpc("mode_b_staff_must_change", {
          p_login: c.login,
          p_password: c.password,
        });
        if (!alive) return;
        if (!error && data === true) {
          setState("must_change");
          return;
        }
        if (!error) sessionStorage.setItem(CHECKED_KEY, `${role}:${c.login}`);
      } catch {
        /* segue sem bloquear */
      }
      if (alive) setState("ok");
    })();
    return () => {
      alive = false;
    };
  }, [role]);

  const onSave = async () => {
    const c = creds(role);
    if (!c) return;
    if (pw1.trim().length < 8) {
      showError("A senha deve ter pelo menos 8 caracteres.");
      return;
    }
    if (pw1 !== pw2) {
      showError("As senhas não conferem.");
      return;
    }
    setSaving(true);
    try {
      const { data, error } = await supabase.rpc("mode_b_staff_change_password", {
        p_login: c.login,
        p_old: c.password,
        p_new: pw1,
      });
      if (error) throw error;
      if (data === "weak_password") {
        showError('Escolha outra senha: mínimo de 8 caracteres e diferente da senha padrão e do seu login.');
        return;
      }
      if (data !== "ok") {
        showError("Sua sessão expirou. Entre novamente.");
        return;
      }
      if (role === "teacher") setTeacherSessionPassword(pw1.trim());
      else setCoordinatorSessionPassword(pw1.trim());
      sessionStorage.setItem(CHECKED_KEY, `${role}:${c.login}`);
      showSuccess("Senha criada. Bem-vindo!");
      setState("ok");
    } catch (e: unknown) {
      showError(e instanceof Error ? e.message : "Não foi possível trocar a senha.");
    } finally {
      setSaving(false);
    }
  };

  if (state === "checking") return null;
  if (state === "ok") return <>{children}</>;

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 p-4">
      <Card className="w-full max-w-md border-none shadow-xl shadow-slate-200/40 bg-white rounded-[2.5rem] overflow-hidden">
        <CardHeader className="p-6 bg-primary text-white">
          <CardTitle className="text-xl font-black tracking-tight flex items-center gap-2">
            <ShieldCheck className="h-5 w-5" /> Crie sua senha pessoal
          </CardTitle>
          <p className="mt-1 text-white/85 text-sm font-bold">
            Por segurança, troque a senha padrão antes de continuar. Use essa senha nos próximos acessos.
          </p>
        </CardHeader>
        <CardContent className="p-6 space-y-4">
          <div>
            <Label className="text-xs font-black uppercase tracking-widest text-slate-500 flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-primary" /> Nova senha
            </Label>
            <Input
              type="password"
              autoComplete="new-password"
              value={pw1}
              onChange={(e) => setPw1(e.target.value)}
              placeholder="Mínimo de 8 caracteres"
              className="mt-2 h-12 rounded-2xl border-slate-100 bg-white"
            />
            <Input
              type="password"
              autoComplete="new-password"
              value={pw2}
              onChange={(e) => setPw2(e.target.value)}
              placeholder="Repita a nova senha"
              onKeyDown={(e) => {
                if (e.key === "Enter") void onSave();
              }}
              className="mt-3 h-12 rounded-2xl border-slate-100 bg-white"
            />
          </div>
          <Button onClick={() => void onSave()} disabled={saving} className="w-full h-12 rounded-2xl font-black">
            {saving ? "Salvando..." : "Salvar e continuar"}
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
