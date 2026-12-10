// deno test supabase/functions/institucional-api/filtro_test.ts
import { assertEquals } from "https://deno.land/std@0.190.0/testing/asserts.ts";
import { citaHorarioDeAula } from "./filtro.ts";

Deno.test("bloqueia aula com horário ou dia da semana", () => {
  assertEquals(citaHorarioDeAula("Aula de circo toda terça às 14h"), true);
  assertEquals(citaHorarioDeAula("Oficinas na segunda-feira, 9:30"), true);
  assertEquals(citaHorarioDeAula("Treino sábado de manhã"), true);
  assertEquals(citaHorarioDeAula("Turma nova às 8"), true);
});

Deno.test("deixa passar o que não expõe aula", () => {
  assertEquals(citaHorarioDeAula("Espetáculo de fim de ano no sábado às 19h"), false);
  assertEquals(citaHorarioDeAula("Mais de 300 alunos nas oficinas de circo"), false);
  assertEquals(citaHorarioDeAula("Campanha de agasalhos até dia 20"), false);
});
