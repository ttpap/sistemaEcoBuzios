// Rede de segurança da curadoria: descarta item que fale de aula/oficina/treino
// junto com horário ou dia da semana. Eventos públicos (espetáculo às 19h) passam.
// Limites de palavra com \p{L} (o \b do JS não entende acentos: "às", "sábado").
const FALA_DE_AULA = /(?<![\p{L}\d])(aulas?|oficinas?|treinos?|turmas?|ensaios?|treinamentos?)(?![\p{L}\d])/iu;
const FALA_DE_QUANDO = new RegExp(
  [
    String.raw`(?<![\p{L}\d])\d{1,2}\s?(h|:)\s?\d{0,2}(?![\p{L}\d])`, // 14h, 9:30, 8h30
    String.raw`(?<![\p{L}\d])(segunda|ter[çc]a|quarta|quinta|sexta|s[áa]bado|domingo)s?(-feira)?(?![\p{L}\d])`,
    String.raw`(?<![\p{L}\d])[àa]s\s+\d`, // "às 8"
  ].join("|"),
  "iu",
);

export function citaHorarioDeAula(texto: string): boolean {
  return FALA_DE_AULA.test(texto) && FALA_DE_QUANDO.test(texto);
}
