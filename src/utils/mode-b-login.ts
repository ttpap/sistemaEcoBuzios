import { supabase } from "@/integrations/supabase/client";
import { supabaseAuthService } from "@/services/supabaseAuthService";
import { getActiveProjectId, setActiveProjectId } from "@/utils/projects";
import { DEFAULT_STUDENT_PASSWORD, getStudentLoginFromRegistration, setStudentSessionPassword } from "@/utils/student-auth";
import { mapStudentRowToModel } from "@/integrations/supabase/mappers";
import { readGlobalStudents, writeGlobalStudents } from "@/utils/storage";
import type { StudentRegistration } from "@/types/student";

export type ModeBLoginResult =
  | { ok: true; role: "admin"; redirectTo: string }
  | { ok: true; role: "teacher"; redirectTo: string }
  | { ok: true; role: "coordinator"; redirectTo: string }
  | { ok: true; role: "student"; redirectTo: string }
  | { ok: false; reason: "invalid_credentials" | "not_assigned" | "ambiguous_login" | "network_error" };

function normalizePassword(pw: string) {
  return (pw || "").toLowerCase().replace(/\s+/g, "");
}

// Detecta erros de rede/conexão (DNS, offline, timeout, CORS)
// para que o usuário veja "Problema de conexão" em vez de "Senha inválida".
function isNetworkError(err: any): boolean {
  if (!err) return false;
  if (!navigator.onLine) return true;
  const msg = String(err?.message || err || "").toLowerCase();
  return (
    msg.includes("failed to fetch") ||
    msg.includes("networkerror") ||
    msg.includes("network request failed") ||
    msg.includes("load failed") ||
    msg.includes("timeout") ||
    msg.includes("timed out") ||
    msg.includes("err_name_not_resolved") ||
    msg.includes("err_internet_disconnected") ||
    msg.includes("err_connection") ||
    err?.name === "TypeError" && msg.includes("fetch")
  );
}

function clearModeBSessions() {
  localStorage.removeItem("ecobuzios_teacher_session");
  localStorage.removeItem("ecobuzios_coordinator_session");
  localStorage.removeItem("ecobuzios_student_session");
  localStorage.removeItem("ecobuzios_student_password");
  sessionStorage.removeItem("ecobuzios_student_password");
  sessionStorage.removeItem("ecobuzios_teacher_password");

  sessionStorage.removeItem("ecobuzios_coordinator_password");
  localStorage.removeItem("ecobuzios_teacher_password");
  localStorage.removeItem("ecobuzios_coordinator_password");
}

export async function modeBLogin(input: {
  login: string;
  password: string;
}): Promise<ModeBLoginResult> {
  const loginRaw = (input.login || "").trim();
  const passwordRaw = (input.password || "").trim();

  if (!loginRaw || !passwordRaw) return { ok: false, reason: "invalid_credentials" };

  // Garante que não exista sessão antiga que faça gates liberarem/negarem incorretamente.
  clearModeBSessions();

  // 1) Admin via Supabase Auth (email + senha). A validação de role=admin ocorre via AuthContext/AdminGate.
  if (loginRaw.includes("@")) {
    try {
      const { error } = await supabaseAuthService.signInWithPassword({
        email: loginRaw,
        password: passwordRaw,
      });

      if (!error) {
        return { ok: true, role: "admin", redirectTo: "/" };
      }
      if (isNetworkError(error)) {
        return { ok: false, reason: "network_error" };
      }
      // Admin falhou (credencial inválida) → continua para tentar staff.
    } catch (e: any) {
      if (isNetworkError(e)) return { ok: false, reason: "network_error" };
      // Erro não identificado → continua para tentar staff.
    }
  }

  // 2) Tenta staff (coordenador/professor) via RPC.
  let staff: any = null;
  let staffErr: any = null;
  try {
    const res = await supabase.rpc("mode_b_login_staff", {
      p_login: loginRaw,
      p_password: passwordRaw,
    });
    staff = res.data;
    staffErr = res.error;
  } catch (e: any) {
    if (isNetworkError(e)) return { ok: false, reason: "network_error" };
    staffErr = e;
  }
  if (staffErr && isNetworkError(staffErr)) {
    return { ok: false, reason: "network_error" };
  }

  if (!staffErr && Array.isArray(staff) && staff.length > 0) {
    const row = staff[0] as any;
    const role = String(row.role || "") as "teacher" | "coordinator";
    const personId = String(row.person_id || "");
    const projectIds = Array.from(new Set(((row.project_ids as any[]) || []).map(String))).filter(Boolean);

    // Sem vínculo com projeto → bloqueia o acesso (mesma semântica do login de aluno).
    if (!projectIds.length) {
      return { ok: false, reason: "not_assigned" };
    }

    if (role === "teacher") {
      sessionStorage.setItem("ecobuzios_teacher_password", passwordRaw);
      localStorage.setItem("ecobuzios_teacher_password", passwordRaw);
      localStorage.setItem(
        "ecobuzios_teacher_session",
        JSON.stringify({ teacherId: personId, projectIds, login: loginRaw }),
      );

      const preferred = getActiveProjectId();
      if (projectIds.length === 1) {
        localStorage.setItem(
          "ecobuzios_teacher_session",
          JSON.stringify({ teacherId: personId, projectIds, projectId: projectIds[0], login: loginRaw }),
        );
        setActiveProjectId(projectIds[0]);
        return { ok: true, role: "teacher", redirectTo: "/professor" };
      }

      if (preferred && projectIds.includes(preferred)) {
        localStorage.setItem(
          "ecobuzios_teacher_session",
          JSON.stringify({ teacherId: personId, projectIds, projectId: preferred, login: loginRaw }),
        );
        setActiveProjectId(preferred);
        return { ok: true, role: "teacher", redirectTo: "/professor" };
      }

      return {
        ok: true,
        role: "teacher",
        redirectTo: projectIds.length > 1 ? "/professor/selecionar-projeto" : "/professor",
      };
    }

    if (role === "coordinator") {
      sessionStorage.setItem("ecobuzios_coordinator_password", passwordRaw);
      localStorage.setItem("ecobuzios_coordinator_password", passwordRaw);
      localStorage.setItem(
        "ecobuzios_coordinator_session",
        JSON.stringify({ coordinatorId: personId, projectIds, login: loginRaw }),
      );

      const preferred = getActiveProjectId();
      if (projectIds.length === 1) {
        localStorage.setItem(
          "ecobuzios_coordinator_session",
          JSON.stringify({ coordinatorId: personId, projectIds, projectId: projectIds[0], login: loginRaw }),
        );
        setActiveProjectId(projectIds[0]);
        return { ok: true, role: "coordinator", redirectTo: "/coordenador" };
      }

      if (preferred && projectIds.includes(preferred)) {
        localStorage.setItem(
          "ecobuzios_coordinator_session",
          JSON.stringify({ coordinatorId: personId, projectIds, projectId: preferred, login: loginRaw }),
        );
        setActiveProjectId(preferred);
        return { ok: true, role: "coordinator", redirectTo: "/coordenador" };
      }

      return {
        ok: true,
        role: "coordinator",
        redirectTo: projectIds.length > 1 ? "/coordenador/selecionar-projeto" : "/coordenador",
      };
    }

    // Se retornou algo inesperado
    return { ok: false, reason: "invalid_credentials" };
  }

  // 3) Tenta aluno via RPC. Permite matrícula completa ou só 4 dígitos.
  const registrationOrLast4 = loginRaw.includes("-") ? loginRaw : getStudentLoginFromRegistration(loginRaw);

  // Compat: senha do aluno é fixa, mas deixamos o usuário digitar.
  const studentPw = normalizePassword(passwordRaw);
  if (studentPw !== normalizePassword(DEFAULT_STUDENT_PASSWORD)) {
    return { ok: false, reason: "invalid_credentials" };
  }

  let student: any = null;
  let studentErr: any = null;
  try {
    const res = await supabase.rpc("mode_b_login_student", {
      p_registration_or_last4: registrationOrLast4,
      p_password: DEFAULT_STUDENT_PASSWORD,
    });
    student = res.data;
    studentErr = res.error;
  } catch (e: any) {
    if (isNetworkError(e)) return { ok: false, reason: "network_error" };
    studentErr = e;
  }
  if (studentErr && isNetworkError(studentErr)) {
    return { ok: false, reason: "network_error" };
  }
  if (studentErr || !Array.isArray(student) || student.length === 0) {
    return { ok: false, reason: "invalid_credentials" };
  }

  const srow = student[0] as any;
  if (srow.reason === "ambiguous_login") return { ok: false, reason: "ambiguous_login" };
  if (srow.reason === "invalid_credentials") return { ok: false, reason: "invalid_credentials" };

  const studentId = String(srow.student_id || "");
  const projectIds = Array.from(new Set(((srow.project_ids as any[]) || []).map(String))).filter(Boolean);
  if (!studentId) return { ok: false, reason: "invalid_credentials" };
  if (!projectIds.length) return { ok: false, reason: "not_assigned" };

  localStorage.setItem("ecobuzios_student_session", JSON.stringify({ studentId, projectIds, login: registrationOrLast4 }));
  setStudentSessionPassword(DEFAULT_STUDENT_PASSWORD);
  localStorage.setItem("ecobuzios_student_password", DEFAULT_STUDENT_PASSWORD);

  // Busca e salva os dados do aluno no localStorage para o StudentDashboard
  try {
    const { data: studentRows } = await supabase.rpc("mode_b_get_student_profile", {
      p_student_id: studentId,
      p_login: registrationOrLast4,
      p_password: DEFAULT_STUDENT_PASSWORD,
    });
    if (Array.isArray(studentRows) && studentRows.length > 0) {
      const studentData = mapStudentRowToModel(studentRows[0]);
      const existing = readGlobalStudents<StudentRegistration[]>([]);
      const others = existing.filter((s) => s.id !== studentId);
      writeGlobalStudents([...others, studentData]);
    }
  } catch {
    // Silencioso — o dashboard mostrará erro se necessário
  }

  const preferred = getActiveProjectId();
  if (projectIds.length === 1) {
    localStorage.setItem(
      "ecobuzios_student_session",
      JSON.stringify({ studentId, projectIds, projectId: projectIds[0], login: registrationOrLast4 }),
    );
    return { ok: true, role: "student", redirectTo: "/aluno" };
  }

  if (preferred && projectIds.includes(preferred)) {
    localStorage.setItem(
      "ecobuzios_student_session",
      JSON.stringify({ studentId, projectIds, projectId: preferred, login: registrationOrLast4 }),
    );
    return { ok: true, role: "student", redirectTo: "/aluno" };
  }

  return { ok: true, role: "student", redirectTo: "/aluno/selecionar-projeto" };
}