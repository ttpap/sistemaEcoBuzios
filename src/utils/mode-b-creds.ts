import { getModeBStaffCreds } from "@/utils/staff-creds";
import { getStudentSessionLogin, getStudentSessionPassword } from "@/utils/student-auth";

// Credencial da sessão atual do Modo B (professor/coordenador ou aluno), ou null
// (admin com JWT é reconhecido no servidor sem credencial).
export function getModeBCreds(): { login: string; password: string } | null {
  const staff = getModeBStaffCreds();
  if (staff) return staff;
  const login = getStudentSessionLogin();
  const password = getStudentSessionPassword();
  if (login && password) return { login, password };
  return null;
}

// Parâmetros p_login/p_password das RPCs que validam quem está chamando.
export function modeBCredParams(): { p_login?: string; p_password?: string } {
  const c = getModeBCreds();
  return c ? { p_login: c.login, p_password: c.password } : {};
}

// Para RPCs em que p_login/p_password são obrigatórios (sem default).
export function modeBCredArgs(): { p_login: string | null; p_password: string | null } {
  const c = getModeBCreds();
  return { p_login: c?.login ?? null, p_password: c?.password ?? null };
}
