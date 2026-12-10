// Desde a migração 0069 as senhas ficam criptografadas (bcrypt, prefixo "$2")
// no banco. Telas de "entregar credenciais" não podem mostrar o hash.
export function isHashedPassword(pw?: string | null): boolean {
  return !!pw && pw.startsWith("$2");
}

export function shownPassword(pw?: string | null): string {
  if (!pw) return "";
  return isHashedPassword(pw) ? "Criptografada — use Redefinir senha" : pw;
}

export function copyablePassword(pw?: string | null): string {
  return isHashedPassword(pw) ? "" : pw || "";
}
