"use client";

import React, { useEffect, useMemo, useState, useCallback, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { SchoolClass } from "@/types/class";
import { StudentRegistration } from "@/types/student";
import { AttendanceStatus } from "@/types/attendance";
import type { AttendanceSession } from "@/types/attendance";
import { fetchAttendanceSessionsRemote } from "@/services/attendanceService";
import { monthlyReportsService } from "@/services/monthlyReportsService";
import type { MonthlyReport } from "@/types/monthly-report";
import { fetchMeetingMinutes, type MeetingMinute } from "@/services/meetingMinutesService";

import { isStudentEnrolledOn, ensureStudentEnrollments } from "@/utils/class-enrollment";
import { generateAttendancePdf, generateMultiAttendancePdf, AttendanceMatrix } from "@/utils/attendance-pdf";
import { downloadAttendanceXls, downloadMultiAttendanceXls } from "@/utils/attendance-xls";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { Checkbox } from "@/components/ui/checkbox";
import { showError, showSuccess } from "@/utils/toast";
import { confirmDialog } from "@/components/ConfirmDialog";
import { readGlobalStudents, readScoped, writeGlobalStudents, writeScoped } from "@/utils/storage";
import { getActiveProject, getActiveProjectId, saveProjects, setActiveProjectId } from "@/utils/projects";
import { fetchClassesRemoteWithMeta, fetchEnrollmentsRemoteWithMeta, fetchProjectNucleosRemote } from "@/services/classesService";
import { fetchStudentsRemoteWithMeta } from "@/services/studentsService";
import { projectsService } from "@/services/projectsService";

import { getSystemLogo } from "@/utils/system-settings";
import { getAreaBaseFromPathname } from "@/utils/route-base";
import { useAuth } from "@/context/AuthContext";
import { getCoordinatorSessionLogin } from "@/utils/coordinator-auth";
import { Zap } from "lucide-react";

import {
  BarChart3,
  Building2,
  CalendarDays,
  FileDown,
  FileSpreadsheet,
  Printer,
  ClipboardCheck,
  ArrowLeft,
  Layers,
  NotebookPen,
  Users,
  FileText,
  Eye,
  Receipt,
  Save,
  FolderOpen,
  ChevronDown,
  Camera,
} from "lucide-react";

import { supabase } from "@/integrations/supabase/client";
import { modeBCredParams } from "@/utils/mode-b-creds";

const HORAS_POR_AULA = 2;
const HORAS_POR_RELATORIO = 1;
const HORAS_POR_REUNIAO = 1;
const HORAS_POR_PRESTACAO = 1;

const DEFAULT_LOGO = "https://files.dyad.sh/pasted-image-2026-02-19T16-19-18-020Z.png";

function getReportLogoUrl(): string {
  const projectLogo = getActiveProject()?.imageUrl;
  return projectLogo || getSystemLogo() || DEFAULT_LOGO;
}

function getReportProjectName(): string {
  return getActiveProject()?.name || "EcoBúzios";
}

function monthLabel(month: string) {
  const [y, m] = month.split("-");
  const d = new Date(Number(y), Number(m) - 1, 1);
  return new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric" }).format(d);
}

function formatDateCol(ymd: string) {
  const [, m, d] = ymd.split("-");
  return `${d}/${m}`;
}

function displaySocialName(s: StudentRegistration) {
  return s.socialName || s.preferredName || s.fullName;
}

function statusShort(s?: AttendanceStatus) {
  switch (s) {
    case "presente":
      return "P";
    case "atrasado":
      return "A";
    case "falta":
      return "F";
    case "justificada":
      return "J";
    default:
      return "";
  }
}

function statusPill(s?: AttendanceStatus) {
  if (!s) return null;
  const base = "inline-flex h-8 min-w-8 items-center justify-center rounded-2xl px-2 text-xs font-black border";
  switch (s) {
    case "presente":
      return <span className={cn(base, "bg-emerald-600 text-white border-emerald-600")}>P</span>;
    case "atrasado":
      return <span className={cn(base, "bg-amber-600 text-white border-amber-600")}>A</span>;
    case "falta":
      return <span className={cn(base, "bg-rose-600 text-white border-rose-600")}>F</span>;
    case "justificada":
      return <span className={cn(base, "bg-sky-600 text-white border-sky-600")}>J</span>;
    default:
      return null;
  }
}

function printAttendanceReport(matrix: AttendanceMatrix, print = true) {
  const win = window.open("", "_blank");
  if (!win) return;

  const logoUrl = getReportLogoUrl();
  const projectName = getReportProjectName();

  const title = `RELATÓRIO DE CHAMADA`;
  const subtitle = `Turma: ${matrix.className} • ${monthLabel(matrix.month)} • ${matrix.students.length} alunos`;
  const generatedAt = new Date().toLocaleString("pt-BR");

  const html = `
  <html>
    <head>
      <title>Relatório de Chamada</title>
      <style>
        :root {
          --primary: #008ca0;
          --accent: #ffa534;
          --slate: #0f172a;
          --muted: #64748b;
          --border: #e2e8f0;
          --soft: #f8fafc;
        }

        * { box-sizing: border-box; }
        body { font-family: Inter, Arial, sans-serif; font-size: 10px; margin: 18px; color: var(--slate); }

        .sheet-header {
          border: 1px solid var(--border);
          border-radius: 22px;
          background: #fff;
          overflow: hidden;
        }
        .brandbar { height: 8px; background: var(--primary); }
        .header-inner { padding: 14px 16px 12px; }
        .toprow { display:flex; align-items:center; justify-content: space-between; gap: 14px; }
        .brand { display:flex; align-items:center; gap: 12px; min-width: 0; }
        .logo { height: 44px; width: auto; object-fit: contain; display:block; }
        .titlewrap { min-width: 0; }
        .proj { font-size: 10px; font-weight: 900; letter-spacing: .12em; text-transform: uppercase; color: var(--muted); }
        .header { font-weight: 950; font-size: 15px; margin: 3px 0 0; letter-spacing: -0.02em; }
        .sub { font-size: 11px; margin-top: 4px; color: #334155; font-weight: 850; }

        .chip {
          display:inline-flex;
          align-items:center;
          gap: 8px;
          border-radius: 999px;
          padding: 6px 10px;
          font-weight: 900;
          font-size: 10px;
          border: 1px solid rgba(0, 140, 160, 0.22);
          background: rgba(0, 140, 160, 0.08);
          color: var(--primary);
          white-space: nowrap;
        }
        .meta {
          margin-top: 10px;
          display:flex;
          align-items:center;
          justify-content: space-between;
          gap: 10px;
          padding: 10px 12px;
          border-radius: 16px;
          background: var(--soft);
          border: 1px solid var(--border);
          color: #334155;
          font-weight: 800;
        }
        .legend { margin: 12px 2px 12px; font-size: 10px; color: var(--muted); font-weight: 750; }

        table { width: 100%; border-collapse: collapse; }
        th, td { border: 1px solid #0f172a; padding: 5px 6px; vertical-align: top; }
        th { background: #f1f5f9; text-align: center; font-weight: 950; font-size: 9px; text-transform: uppercase; letter-spacing: 0.08em; }
        td.name { width: 260px; }
        .social { font-weight: 950; }
        .full { color: #475569; font-weight: 800; font-size: 9px; margin-top: 2px; }
        .center { text-align: center; font-weight: 950; }

        .toolbar { position:sticky;top:0;z-index:100;display:flex;gap:8px;justify-content:flex-end;padding:10px 16px;background:#fff;border-bottom:1px solid #e2e8f0;margin-bottom:16px; }
        @media print {
          @page { size: landscape; margin: 1cm; }
          .toolbar { display:none !important; }
        }
      </style>
    </head>
    <body>
      <div class="toolbar">
        <button onclick="window.print()" style="display:inline-flex;align-items:center;gap:6px;padding:8px 16px;background:#008ca0;color:#fff;border:none;border-radius:10px;font-weight:800;font-size:12px;cursor:pointer;">🖨️ Imprimir</button>
        <button onclick="window.print()" style="display:inline-flex;align-items:center;gap:6px;padding:8px 16px;background:#059669;color:#fff;border:none;border-radius:10px;font-weight:800;font-size:12px;cursor:pointer;">📄 Salvar PDF</button>
      </div>
      <div class="sheet-header">
        <div class="brandbar"></div>
        <div class="header-inner">
          <div class="toprow">
            <div class="brand">
              <img class="logo" src="${logoUrl}" alt="Logo" />
              <div class="titlewrap">
                <div class="proj">${projectName}</div>
                <p class="header">${title}</p>
                <div class="sub">${subtitle}</div>
              </div>
            </div>
            <div class="chip">EcoBúzios • Chamada</div>
          </div>

          <div class="meta">
            <div>Gerado em <strong>${generatedAt}</strong></div>
            <div>Status: <strong>P</strong>=Presente • <strong>A</strong>=Atrasado • <strong>F</strong>=Falta • <strong>J</strong>=Justificada • <strong>—</strong>=não estava na turma</div>
          </div>
        </div>
      </div>

      <div class="legend">Dica: você pode gerar PDF ou XLS para arquivar mensalmente.</div>

      <table>
        <thead>
          <tr>
            <th style="text-align:left">Aluno</th>
            ${matrix.dates.map((d) => `<th>${formatDateCol(d)}</th>`).join("")}
          </tr>
        </thead>
        <tbody>
          ${matrix.students
            .map((st) => {
              const name = `${st.socialName || st.preferredName || st.fullName}`;
              const full = st.fullName;
              const tds = matrix.dates
                .map((d) => {
                  const isMember = matrix.membershipByStudentByDate[st.id]?.[d];
                  if (!isMember) return `<td class="center">—</td>`;
                  const s = matrix.statusByStudentByDate[st.id]?.[d];
                  return `<td class="center">${statusShort(s)}</td>`;
                })
                .join("");
              return `<tr><td class="name"><div class="social">${name}</div><div class="full">${full}</div></td>${tds}</tr>`;
            })
            .join("")}
        </tbody>
      </table>
    </body>
  </html>`;

  win.document.write(html);
  win.document.close();
  win.focus();
  if (print) setTimeout(() => { win.print(); }, 250);
}

function printMultiAttendanceReport(matrices: AttendanceMatrix[], print = true) {
  const win = window.open("", "_blank");
  if (!win) return;

  const logoUrl = getReportLogoUrl();
  const projectName = getReportProjectName();
  const generatedAt = new Date().toLocaleString("pt-BR");

  const turmaHtml = matrices.map((matrix, idx) => {
    const title = `RELATÓRIO DE CHAMADA`;
    const subtitle = `Turma: ${matrix.className} • ${monthLabel(matrix.month)} • ${matrix.students.length} alunos`;

    return `
      <div class="turma-section" ${idx > 0 ? 'style="page-break-before:always;"' : ''}>
        <div class="sheet-header">
          <div class="brandbar"></div>
          <div class="header-inner">
            <div class="toprow">
              <div class="brand">
                <img class="logo" src="${logoUrl}" alt="Logo" />
                <div class="titlewrap">
                  <div class="proj">${projectName}</div>
                  <p class="header">${title}</p>
                  <div class="sub">${subtitle}</div>
                </div>
              </div>
              <div class="chip">EcoBúzios • Chamada</div>
            </div>

            <div class="meta">
              <div>Gerado em <strong>${generatedAt}</strong></div>
              <div>Status: <strong>P</strong>=Presente • <strong>A</strong>=Atrasado • <strong>F</strong>=Falta • <strong>J</strong>=Justificada • <strong>—</strong>=não estava na turma</div>
            </div>
          </div>
        </div>

        <table>
          <thead>
            <tr>
              <th style="text-align:left">Aluno</th>
              ${matrix.dates.map((d) => `<th>${formatDateCol(d)}</th>`).join("")}
            </tr>
          </thead>
          <tbody>
            ${matrix.students
              .map((st) => {
                const name = `${st.socialName || st.preferredName || st.fullName}`;
                const full = st.fullName;
                const tds = matrix.dates
                  .map((d) => {
                    const isMember = matrix.membershipByStudentByDate[st.id]?.[d];
                    if (!isMember) return `<td class="center">—</td>`;
                    const s = matrix.statusByStudentByDate[st.id]?.[d];
                    return `<td class="center">${statusShort(s)}</td>`;
                  })
                  .join("");
                return `<tr><td class="name"><div class="social">${name}</div><div class="full">${full}</div></td>${tds}</tr>`;
              })
              .join("")}
          </tbody>
        </table>
      </div>
    `;
  }).join("");

  const html = `
  <html>
    <head>
      <title>Relatório de Chamada</title>
      <style>
        :root {
          --primary: #008ca0;
          --accent: #ffa534;
          --slate: #0f172a;
          --muted: #64748b;
          --border: #e2e8f0;
          --soft: #f8fafc;
        }

        * { box-sizing: border-box; }
        body { font-family: Inter, Arial, sans-serif; font-size: 10px; margin: 18px; color: var(--slate); }

        .sheet-header {
          border: 1px solid var(--border);
          border-radius: 22px;
          background: #fff;
          overflow: hidden;
          margin-bottom: 12px;
        }
        .brandbar { height: 8px; background: var(--primary); }
        .header-inner { padding: 14px 16px 12px; }
        .toprow { display:flex; align-items:center; justify-content: space-between; gap: 14px; }
        .brand { display:flex; align-items:center; gap: 12px; min-width: 0; }
        .logo { height: 44px; width: auto; object-fit: contain; display:block; }
        .titlewrap { min-width: 0; }
        .proj { font-size: 10px; font-weight: 900; letter-spacing: .12em; text-transform: uppercase; color: var(--muted); }
        .header { font-weight: 950; font-size: 15px; margin: 3px 0 0; letter-spacing: -0.02em; }
        .sub { font-size: 11px; margin-top: 4px; color: #334155; font-weight: 850; }

        .chip {
          display:inline-flex;
          align-items:center;
          gap: 8px;
          border-radius: 999px;
          padding: 6px 10px;
          font-weight: 900;
          font-size: 10px;
          border: 1px solid rgba(0, 140, 160, 0.22);
          background: rgba(0, 140, 160, 0.08);
          color: var(--primary);
          white-space: nowrap;
        }
        .meta {
          margin-top: 10px;
          display:flex;
          align-items:center;
          justify-content: space-between;
          gap: 10px;
          padding: 10px 12px;
          border-radius: 16px;
          background: var(--soft);
          border: 1px solid var(--border);
          color: #334155;
          font-weight: 800;
        }

        table { width: 100%; border-collapse: collapse; }
        th, td { border: 1px solid #0f172a; padding: 5px 6px; vertical-align: top; }
        th { background: #f1f5f9; text-align: center; font-weight: 950; font-size: 9px; text-transform: uppercase; letter-spacing: 0.08em; }
        td.name { width: 260px; }
        .social { font-weight: 950; }
        .full { color: #475569; font-weight: 800; font-size: 9px; margin-top: 2px; }
        .center { text-align: center; font-weight: 950; }

        .toolbar { position:sticky;top:0;z-index:100;display:flex;gap:8px;justify-content:flex-end;padding:10px 16px;background:#fff;border-bottom:1px solid #e2e8f0;margin-bottom:16px; }
        @media print {
          @page { size: landscape; margin: 1cm; }
          .toolbar { display:none !important; }
        }
      </style>
    </head>
    <body>
      <div class="toolbar">
        <button onclick="window.print()" style="display:inline-flex;align-items:center;gap:6px;padding:8px 16px;background:#008ca0;color:#fff;border:none;border-radius:10px;font-weight:800;font-size:12px;cursor:pointer;">🖨️ Imprimir</button>
        <button onclick="window.print()" style="display:inline-flex;align-items:center;gap:6px;padding:8px 16px;background:#059669;color:#fff;border:none;border-radius:10px;font-weight:800;font-size:12px;cursor:pointer;">📄 Salvar PDF</button>
      </div>
      ${turmaHtml}
    </body>
  </html>`;

  win.document.write(html);
  win.document.close();
  win.focus();
  if (print) setTimeout(() => { win.print(); }, 250);
}

async function downloadClassesYearPdf(
  rows: { classId: string; name: string; period: string; total: number; byMonth: Record<string, number> }[],
  months: string[],
  grandTotal: number,
  periodLabel: string,
) {
  const jsPDF = (await import("jspdf")).default;
  const autoTable = (await import("jspdf-autotable")).default;

  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const pageW = doc.internal.pageSize.getWidth();

  // Load logo
  const logoUrl = getReportLogoUrl();
  let logoDataUrl: string | null = null;
  let logoAspect = 1;
  try {
    await new Promise<void>((resolve) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        try {
          const w = img.naturalWidth || img.width;
          const h = img.naturalHeight || img.height;
          logoAspect = w / h;
          const canvas = document.createElement("canvas");
          canvas.width = w; canvas.height = h;
          const ctx = canvas.getContext("2d");
          if (ctx) { ctx.drawImage(img, 0, 0); logoDataUrl = canvas.toDataURL("image/png"); }
        } catch { /* ignore */ }
        resolve();
      };
      img.onerror = () => resolve();
      img.src = logoUrl;
    });
  } catch { /* ignore */ }

  // Header bar
  doc.setFillColor(0, 140, 160);
  doc.rect(0, 0, pageW, 12, "F");

  // Logo in header area
  const logoH = 14;
  const logoW = logoH * logoAspect;
  const textX = logoDataUrl ? 14 + logoW + 4 : 14;
  if (logoDataUrl) {
    doc.addImage(logoDataUrl, "PNG", 14, 14, logoW, logoH);
  }

  doc.setFontSize(16);
  doc.setTextColor(15, 23, 42);
  doc.setFont("helvetica", "bold");
  doc.text(`AULAS REALIZADAS — ${periodLabel}`, textX, 22);

  doc.setFontSize(9);
  doc.setTextColor(100, 116, 139);
  doc.setFont("helvetica", "normal");
  doc.text(`${getReportProjectName()} · ${grandTotal} aulas · ${grandTotal * 2}h · Gerado em ${new Date().toLocaleString("pt-BR")}`, textX, 29);

  const monthLabels = months.map((m) => {
    const d = new Date(m + "-15");
    return d.toLocaleDateString("pt-BR", { month: "short" }).replace(".", "").toUpperCase();
  });

  const head = [["Turma", "Período", ...monthLabels, "Aulas", "Horas"]];
  const body = rows.map((row) => [
    row.name,
    row.period,
    ...months.map((m) => (row.byMonth[m] ?? "—").toString()),
    row.total.toString(),
    `${row.total * 2}h`,
  ]);
  // Total row
  body.push([
    "TOTAL",
    "",
    ...months.map((m) => (rows.reduce((s, r) => s + (r.byMonth[m] ?? 0), 0) || "—").toString()),
    grandTotal.toString(),
    `${grandTotal * 2}h`,
  ]);

  autoTable(doc, {
    head,
    body,
    startY: 35,
    styles: { fontSize: 8, cellPadding: 3 },
    headStyles: { fillColor: [0, 140, 160], textColor: 255, fontStyle: "bold", halign: "center" },
    columnStyles: {
      0: { halign: "left", cellWidth: 40 },
      1: { halign: "left", cellWidth: 22 },
      [head[0].length - 2]: { halign: "center", fontStyle: "bold" },
      [head[0].length - 1]: { halign: "center", fontStyle: "bold", textColor: [5, 150, 105] },
    },
    didParseCell: (data) => {
      // Style last row (total)
      if (data.row.index === body.length - 1) {
        data.cell.styles.fontStyle = "bold";
        data.cell.styles.fillColor = [241, 245, 249];
      }
    },
  });

  doc.save(`aulas-realizadas-${periodLabel.toLowerCase().replace(/\s+/g, "-")}.pdf`);
}

function printClassesYearReport(
  rows: { classId: string; name: string; period: string; total: number; byMonth: Record<string, number> }[],
  months: string[],
  grandTotal: number,
  periodLabel: string,
) {
  const win = window.open("", "_blank");
  if (!win) return;

  const logoUrl = getReportLogoUrl();
  const projectName = getReportProjectName();
  const generatedAt = new Date().toLocaleString("pt-BR");

  const monthLabels = months.map((m) => {
    const d = new Date(m + "-15");
    return d.toLocaleDateString("pt-BR", { month: "short" }).replace(".", "");
  });

  const headerCols = monthLabels.map((ml) => `<th>${ml.toUpperCase()}</th>`).join("");
  const bodyRows = rows.map((row) => {
    const monthCells = months.map((m) => `<td class="center">${row.byMonth[m] ?? "—"}</td>`).join("");
    return `<tr>
      <td class="name"><div class="cls">${row.name}</div>${row.period ? `<div class="period">${row.period}</div>` : ""}</td>
      ${monthCells}
      <td class="center bold">${row.total}</td>
      <td class="center hours">${row.total * 2}h</td>
    </tr>`;
  }).join("");

  const totalCells = months.map((m) => {
    const sum = rows.reduce((s, r) => s + (r.byMonth[m] ?? 0), 0);
    return `<td class="center bold">${sum || "—"}</td>`;
  }).join("");

  const html = `<html>
    <head>
      <title>Aulas Realizadas ${periodLabel}</title>
      <style>
        :root { --primary: #008ca0; --slate: #0f172a; --muted: #64748b; --border: #e2e8f0; --soft: #f8fafc; }
        * { box-sizing: border-box; }
        body { font-family: Inter, Arial, sans-serif; font-size: 10px; margin: 18px; color: var(--slate); }
        .sheet-header { border: 1px solid var(--border); border-radius: 22px; background: #fff; overflow: hidden; margin-bottom: 16px; }
        .brandbar { height: 8px; background: var(--primary); }
        .header-inner { padding: 14px 16px 12px; }
        .toprow { display:flex; align-items:center; justify-content: space-between; gap: 14px; }
        .brand { display:flex; align-items:center; gap: 12px; }
        .logo { height: 44px; width: auto; object-fit: contain; }
        .proj { font-size: 10px; font-weight: 900; letter-spacing: .12em; text-transform: uppercase; color: var(--muted); }
        .header { font-weight: 950; font-size: 15px; margin: 3px 0 0; letter-spacing: -0.02em; }
        .sub { font-size: 11px; margin-top: 4px; color: #334155; font-weight: 850; }
        .chip { display:inline-flex; align-items:center; border-radius: 999px; padding: 6px 10px; font-weight: 900; font-size: 10px; border: 1px solid rgba(0,140,160,0.22); background: rgba(0,140,160,0.08); color: var(--primary); white-space: nowrap; }
        .meta { margin-top: 10px; display:flex; align-items:center; justify-content: space-between; padding: 10px 12px; border-radius: 16px; background: var(--soft); border: 1px solid var(--border); color: #334155; font-weight: 800; }
        table { width: 100%; border-collapse: collapse; }
        th, td { border: 1px solid #cbd5e1; padding: 6px 8px; vertical-align: middle; }
        th { background: #f1f5f9; text-align: center; font-weight: 950; font-size: 9px; text-transform: uppercase; letter-spacing: 0.08em; }
        th.left { text-align: left; }
        td.name { width: 220px; }
        .cls { font-weight: 900; }
        .period { color: #94a3b8; font-size: 9px; margin-top: 1px; }
        .center { text-align: center; }
        .bold { font-weight: 900; }
        .hours { font-weight: 900; color: #059669; }
        tr.total { background: #f8fafc; border-top: 2px solid #cbd5e1; }
        tr.total td { font-weight: 900; }
        @media print { @page { size: landscape; margin: 1cm; } }
      </style>
    </head>
    <body>
      <div class="sheet-header">
        <div class="brandbar"></div>
        <div class="header-inner">
          <div class="toprow">
            <div class="brand">
              <img class="logo" src="${logoUrl}" alt="Logo" />
              <div>
                <div class="proj">${projectName}</div>
                <p class="header">AULAS REALIZADAS — ${periodLabel}</p>
                <div class="sub">${grandTotal} aulas · ${grandTotal * 2}h no total</div>
              </div>
            </div>
            <div class="chip">EcoBúzios • Relatório Anual</div>
          </div>
          <div class="meta">
            <div>Gerado em <strong>${generatedAt}</strong></div>
            <div>Fonte: aulas finalizadas na chamada</div>
          </div>
        </div>
      </div>
      <table>
        <thead>
          <tr>
            <th class="left">Turma</th>
            ${headerCols}
            <th>Aulas</th>
            <th>Horas</th>
          </tr>
        </thead>
        <tbody>
          ${bodyRows}
          <tr class="total">
            <td class="name bold">TOTAL</td>
            ${totalCells}
            <td class="center bold">${grandTotal}</td>
            <td class="center hours">${grandTotal * 2}h</td>
          </tr>
        </tbody>
      </table>
    </body>
  </html>`;

  win.document.write(html);
  win.document.close();
  win.focus();
  setTimeout(() => { win.print(); win.close(); }, 250);
}

function printPrefeituraReport(data: {
  projectName: string;
  period: string;
  total: number;
  schoolTypes: { label: string; count: number; color: string }[];
  ageGroups: { label: string; count: number }[];
  hoursRows: { name: string; period: string; sessions: number; hours: number }[];
  totalSessions: number;
  totalHours: number;
  students: { fullName: string; socialName?: string; schoolName: string; age: number; birthDate?: string }[];
  freqRate: number | null;
  freqPresent: number;
  freqExpected: number;
  print: boolean;
}) {
  const win = window.open("", "_blank");
  if (!win) return;

  const logoUrl = getReportLogoUrl();
  const generatedAt = new Date().toLocaleString("pt-BR");
  const { projectName, period, total, schoolTypes, ageGroups, hoursRows, totalSessions, totalHours, students, freqRate, freqPresent, freqExpected } = data;

  const schoolBase = schoolTypes.reduce((s, st) => s + st.count, 0);
  const schoolRows = schoolTypes.map((st) => {
    const pct = schoolBase > 0 ? ((st.count / schoolBase) * 100).toFixed(1) : "0.0";
    return `<tr>
      <td style="padding:7px 10px;font-weight:800;color:#1e293b;">${st.label}</td>
      <td style="text-align:center;padding:7px 10px;font-weight:900;color:${st.color};">${pct}%</td>
    </tr>`;
  }).join("");

  const ageRows = ageGroups.filter(g => g.count > 0).map((g) => {
    const pct = total > 0 ? ((g.count / total) * 100).toFixed(1) : "0.0";
    return `<tr>
      <td style="padding:7px 10px;font-weight:800;color:#1e293b;">${g.label}</td>
      <td style="text-align:center;padding:7px 10px;font-weight:900;color:#1e293b;">${g.count}</td>
      <td style="text-align:center;padding:7px 10px;font-weight:900;color:#6366f1;">${pct}%</td>
    </tr>`;
  }).join("");

  const classRows = hoursRows.map((r) => `<tr>
    <td style="padding:7px 10px;font-weight:800;color:#1e293b;">${r.name}${r.period ? ` <span style="color:#94a3b8;font-size:9px;">${r.period}</span>` : ""}</td>
    <td style="text-align:center;padding:7px 10px;font-weight:900;color:#059669;">${r.sessions}</td>
  </tr>`).join("");

  const html = `<html>
  <head>
    <title>Relatório Prefeitura — ${projectName}</title>
    <style>
      :root { --primary: #008ca0; --indigo: #6366f1; --slate: #0f172a; --muted: #64748b; --border: #e2e8f0; --soft: #f8fafc; }
      * { box-sizing: border-box; margin: 0; padding: 0; }
      body { font-family: Inter, Arial, sans-serif; font-size: 10px; margin: 18px; color: var(--slate); }
      .sheet-header { border: 1px solid var(--border); border-radius: 22px; background: #fff; overflow: hidden; margin-bottom: 16px; }
      .brandbar { height: 8px; background: var(--primary); }
      .header-inner { padding: 14px 16px 12px; }
      .toprow { display:flex; align-items:center; justify-content:space-between; gap:14px; }
      .brand { display:flex; align-items:center; gap:12px; }
      .logo { height:44px; width:auto; object-fit:contain; }
      .proj { font-size:10px; font-weight:900; letter-spacing:.12em; text-transform:uppercase; color:var(--muted); }
      .title { font-weight:950; font-size:15px; margin:3px 0 0; letter-spacing:-0.02em; }
      .meta { margin-top:10px; display:flex; align-items:center; justify-content:space-between; padding:10px 12px; border-radius:16px; background:var(--soft); border:1px solid var(--border); color:#334155; font-weight:800; }
      .grid { display:grid; grid-template-columns:1fr 1fr; gap:14px; margin-bottom:14px; }
      .section { border:1px solid var(--border); border-radius:16px; overflow:hidden; background:#fff; }
      .section-title { padding:10px 14px; font-weight:950; font-size:11px; text-transform:uppercase; letter-spacing:.1em; background:var(--soft); border-bottom:1px solid var(--border); color:var(--primary); }
      .total-box { padding:18px 14px; text-align:center; }
      .total-num { font-size:42px; font-weight:950; color:var(--primary); line-height:1; }
      .total-label { font-size:11px; font-weight:800; color:var(--muted); margin-top:4px; }
      table { width:100%; border-collapse:collapse; }
      th { background:#f1f5f9; text-align:center; font-weight:950; font-size:9px; text-transform:uppercase; letter-spacing:.08em; padding:7px 10px; border-bottom:1px solid var(--border); }
      th.left { text-align:left; }
      tr + tr td { border-top:1px solid #f1f5f9; }
      tr.foot td { border-top:2px solid #cbd5e1; font-weight:950; background:#f8fafc; }
      @media print { @page { size: portrait; margin: 1cm; } .toolbar { display:none !important; } }
    </style>
  </head>
  <body>
    <div class="toolbar" style="position:sticky;top:0;z-index:100;display:flex;gap:8px;justify-content:flex-end;padding:10px 16px;background:#fff;border-bottom:1px solid #e2e8f0;margin-bottom:16px;">
      <button onclick="window.print()" style="display:inline-flex;align-items:center;gap:6px;padding:8px 16px;background:#6366f1;color:#fff;border:none;border-radius:10px;font-weight:800;font-size:12px;cursor:pointer;">🖨️ Imprimir</button>
      <button onclick="window.print()" style="display:inline-flex;align-items:center;gap:6px;padding:8px 16px;background:#059669;color:#fff;border:none;border-radius:10px;font-weight:800;font-size:12px;cursor:pointer;">📄 Salvar PDF</button>
    </div>
    <div class="sheet-header">
      <div class="brandbar"></div>
      <div class="header-inner">
        <div class="toprow">
          <div class="brand">
            <img class="logo" src="${logoUrl}" alt="Logo" />
            <div>
              <div class="proj">${projectName}</div>
              <div class="title">RELATÓRIO PREFEITURA</div>
            </div>
          </div>
          <div style="display:inline-flex;align-items:center;border-radius:999px;padding:6px 10px;font-weight:900;font-size:10px;border:1px solid rgba(0,140,160,0.22);background:rgba(0,140,160,0.08);color:var(--primary);">${period}</div>
        </div>
        <div class="meta">
          <div>Gerado em <strong>${generatedAt}</strong></div>
          <div>Total de alunos: <strong>${total}</strong></div>
        </div>
      </div>
    </div>

    <div class="grid">
      <div>
        <div class="section" style="margin-bottom:14px;">
          <div class="section-title">Total de Alunos no Projeto</div>
          <div class="total-box">
            <div class="total-num">${total}</div>
            <div class="total-label">alunos matriculados</div>
          </div>
        </div>

        <div class="section">
          <div class="section-title">Distribuição por Rede de Ensino</div>
          <table>
            <thead><tr><th class="left">Rede</th><th>%</th></tr></thead>
            <tbody>${schoolRows}</tbody>
          </table>
        </div>
      </div>

      <div>
        <div class="section" style="margin-bottom:14px;">
          <div class="section-title">Faixas Etárias</div>
          <table>
            <thead><tr><th class="left">Faixa</th><th>Alunos</th><th>%</th></tr></thead>
            <tbody>${ageRows}</tbody>
          </table>
        </div>

        <div class="section">
          <div class="section-title">Frequência</div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:0;">
            <div style="padding:18px 14px;text-align:center;border-right:1px solid var(--border);">
              <div style="font-size:38px;font-weight:950;color:#059669;line-height:1;">${totalSessions}</div>
              <div style="font-size:11px;font-weight:800;color:var(--muted);margin-top:4px;">aulas dadas</div>
            </div>
            <div style="padding:18px 14px;text-align:center;">
              <div style="font-size:38px;font-weight:950;color:#f59e0b;line-height:1;">${totalHours}</div>
              <div style="font-size:11px;font-weight:800;color:var(--muted);margin-top:4px;">horas de aula</div>
            </div>
          </div>
        </div>
      </div>
    </div>
    <div class="section" style="margin-bottom:14px;">
      <div class="section-title">Taxa de Frequência nas Oficinas</div>
      <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:0;">
        <div style="padding:18px 14px;text-align:center;border-right:1px solid var(--border);">
          <div style="font-size:38px;font-weight:950;color:#10b981;line-height:1;">${freqRate !== null ? freqRate + "%" : "—"}</div>
          <div style="font-size:11px;font-weight:800;color:var(--muted);margin-top:4px;">taxa de frequência</div>
        </div>
        <div style="padding:18px 14px;text-align:center;border-right:1px solid var(--border);">
          <div style="font-size:38px;font-weight:950;color:#008ca0;line-height:1;">${freqPresent}</div>
          <div style="font-size:11px;font-weight:800;color:var(--muted);margin-top:4px;">presenças registradas</div>
        </div>
        <div style="padding:18px 14px;text-align:center;">
          <div style="font-size:38px;font-weight:950;color:#64748b;line-height:1;">${freqExpected}</div>
          <div style="font-size:11px;font-weight:800;color:var(--muted);margin-top:4px;">presenças esperadas</div>
        </div>
      </div>
    </div>

    <div style="page-break-before:always;">
      <div class="section-title" style="border-radius:12px 12px 0 0;margin-bottom:0;">Lista de Alunos Matriculados</div>
      <table style="width:100%;border-collapse:collapse;font-size:9.5px;">
        <thead>
          <tr>
            <th style="background:#f1f5f9;text-align:center;font-weight:950;font-size:9px;text-transform:uppercase;letter-spacing:.08em;padding:7px 8px;border-bottom:1px solid #e2e8f0;width:32px;">#</th>
            <th style="background:#f1f5f9;text-align:left;font-weight:950;font-size:9px;text-transform:uppercase;letter-spacing:.08em;padding:7px 8px;border-bottom:1px solid #e2e8f0;">Nome Completo</th>
            <th style="background:#f1f5f9;text-align:left;font-weight:950;font-size:9px;text-transform:uppercase;letter-spacing:.08em;padding:7px 8px;border-bottom:1px solid #e2e8f0;">Nome Social</th>
            <th style="background:#f1f5f9;text-align:left;font-weight:950;font-size:9px;text-transform:uppercase;letter-spacing:.08em;padding:7px 8px;border-bottom:1px solid #e2e8f0;">Escola</th>
            <th style="background:#f1f5f9;text-align:center;font-weight:950;font-size:9px;text-transform:uppercase;letter-spacing:.08em;padding:7px 8px;border-bottom:1px solid #e2e8f0;">Idade</th>
          </tr>
        </thead>
        <tbody>
          ${[...students].sort((a, b) => a.fullName.localeCompare(b.fullName, "pt-BR")).map((s, i) => {
            let displayAge: string | number = s.age || "—";
            if ((!s.age || s.age === 0) && s.birthDate) {
              const birth = new Date(s.birthDate);
              const today = new Date();
              let calc = today.getFullYear() - birth.getFullYear();
              const m = today.getMonth() - birth.getMonth();
              if (m < 0 || (m === 0 && today.getDate() < birth.getDate())) calc--;
              if (calc > 0) displayAge = calc;
            }
            return `<tr style="${i % 2 === 1 ? "background:#f8fafc;" : ""}">
              <td style="text-align:center;padding:6px 8px;font-weight:900;color:#94a3b8;">${i + 1}</td>
              <td style="padding:6px 8px;font-weight:800;color:#1e293b;">${s.fullName}</td>
              <td style="padding:6px 8px;color:#475569;">${s.socialName || "—"}</td>
              <td style="padding:6px 8px;color:#475569;">${s.schoolName || "—"}</td>
              <td style="text-align:center;padding:6px 8px;font-weight:900;color:#6366f1;">${displayAge}</td>
            </tr>`;
          }).join("")}
        </tbody>
      </table>
    </div>
  </body>
</html>`;

  win.document.write(html);
  win.document.close();
  win.focus();
  if (data.print) setTimeout(() => { win.print(); }, 250);
}

function printPrestacaoContasReport(data: {
  projectName: string;
  title: string;
  month: string;
  text: string;
  photos: { name: string; dataUrl: string }[];
  signerName: string;
  print: boolean;
}) {
  const win = window.open("", "_blank");
  if (!win) return;

  const logoUrl = getReportLogoUrl();
  const generatedAt = new Date().toLocaleString("pt-BR");
  const { projectName, title, month, text, photos, signerName } = data;
  const monthLabel = month
    ? new Date(month + "-02").toLocaleDateString("pt-BR", { month: "long", year: "numeric" })
    : "";

  const photosHtml = photos.length > 0
    ? `<div style="margin-top:20px;">
        <div style="font-size:11px;font-weight:950;text-transform:uppercase;letter-spacing:.1em;color:#008ca0;margin-bottom:12px;">Fotos</div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
          ${photos.map((p) => `
            <div style="border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
              <img src="${p.dataUrl}" alt="${p.name}" style="width:100%;height:200px;object-fit:cover;display:block;" />
              <div style="padding:6px 10px;font-size:9px;font-weight:800;color:#64748b;background:#f8fafc;">${p.name}</div>
            </div>`).join("")}
        </div>
      </div>`
    : "";

  const html = `<html>
  <head>
    <title>Prestação de Contas — ${projectName}</title>
    <style>
      :root { --primary: #008ca0; --slate: #0f172a; --muted: #64748b; --border: #e2e8f0; --soft: #f8fafc; }
      * { box-sizing: border-box; margin: 0; padding: 0; }
      body { font-family: Inter, Arial, sans-serif; font-size: 10px; margin: 18px; color: var(--slate); }
      .sheet-header { border: 1px solid var(--border); border-radius: 22px; background: #fff; overflow: hidden; margin-bottom: 20px; }
      .brandbar { height: 8px; background: var(--primary); }
      .header-inner { padding: 14px 16px 12px; }
      .toprow { display:flex; align-items:center; justify-content:space-between; gap:14px; }
      .brand { display:flex; align-items:center; gap:12px; }
      .logo { height:44px; width:auto; object-fit:contain; }
      .proj { font-size:10px; font-weight:900; letter-spacing:.12em; text-transform:uppercase; color:var(--muted); }
      .report-title { font-weight:950; font-size:15px; margin:3px 0 0; letter-spacing:-0.02em; }
      .meta { margin-top:10px; display:flex; align-items:center; justify-content:space-between; padding:10px 12px; border-radius:16px; background:var(--soft); border:1px solid var(--border); color:#334155; font-weight:800; }
      .section { border:1px solid var(--border); border-radius:16px; overflow:hidden; background:#fff; margin-bottom:16px; }
      .section-title { padding:10px 14px; font-weight:950; font-size:11px; text-transform:uppercase; letter-spacing:.1em; background:var(--soft); border-bottom:1px solid var(--border); color:var(--primary); }
      .section-body { padding:16px 14px; font-size:11px; line-height:1.7; color:#1e293b; font-weight:700; white-space:pre-wrap; }
      .title-text { font-size:18px; font-weight:950; color:var(--slate); padding:16px 14px; }
      @media print { @page { size: portrait; margin: 1cm; } .toolbar { display:none !important; } }
    </style>
  </head>
  <body>
    <div class="toolbar" style="position:sticky;top:0;z-index:100;display:flex;gap:8px;justify-content:flex-end;padding:10px 16px;background:#fff;border-bottom:1px solid #e2e8f0;margin-bottom:16px;">
      <button onclick="window.print()" style="display:inline-flex;align-items:center;gap:6px;padding:8px 16px;background:#d97706;color:#fff;border:none;border-radius:10px;font-weight:800;font-size:12px;cursor:pointer;">🖨️ Imprimir</button>
      <button onclick="window.print()" style="display:inline-flex;align-items:center;gap:6px;padding:8px 16px;background:#059669;color:#fff;border:none;border-radius:10px;font-weight:800;font-size:12px;cursor:pointer;">📄 Salvar PDF</button>
    </div>
    <div class="sheet-header">
      <div class="brandbar"></div>
      <div class="header-inner">
        <div class="toprow">
          <div class="brand">
            <img class="logo" src="${logoUrl}" alt="Logo" />
            <div>
              <div class="proj">${projectName}</div>
              <div class="report-title">PRESTAÇÃO DE CONTAS DE OBJETO</div>
            </div>
          </div>
          <div style="display:inline-flex;align-items:center;border-radius:999px;padding:6px 10px;font-weight:900;font-size:10px;border:1px solid rgba(217,119,6,0.22);background:rgba(217,119,6,0.08);color:#d97706;">Relatório de Objeto</div>
        </div>
        <div class="meta">
          <div>Gerado em <strong>${generatedAt}</strong></div>
          ${monthLabel ? `<div>Referência: <strong>${monthLabel}</strong></div>` : ""}
        </div>
      </div>
    </div>

    <div class="section">
      <div class="section-title">Título do Relatório</div>
      <div class="title-text">${title || "(sem título)"}</div>
    </div>

    <div class="section">
      <div class="section-title">Descrição / Relato</div>
      <div class="section-body">${text || "(sem descrição)"}</div>
    </div>

    ${photosHtml}

    <div style="margin-top:32px;page-break-inside:avoid;">
      <div style="font-size:11px;font-weight:950;text-transform:uppercase;letter-spacing:.1em;color:#008ca0;margin-bottom:16px;">Assinatura</div>
      <div style="display:flex;justify-content:flex-start;">
        <div style="text-align:center;min-width:260px;">
          <div style="border-bottom:2px solid #0f172a;height:48px;margin-bottom:8px;"></div>
          <div style="font-size:11px;font-weight:900;color:#1e293b;">${signerName || "_____________________________"}</div>
          <div style="font-size:9px;font-weight:700;color:#64748b;margin-top:3px;">Responsável pelo relatório</div>
        </div>
      </div>
    </div>
  </body>
</html>`;

  win.document.write(html);
  win.document.close();
  win.focus();
  if (data.print) setTimeout(() => { win.print(); }, 250);
}

export default function Reports() {
  const navigate = useNavigate();
  const location = useLocation();
  const base = useMemo(() => getAreaBaseFromPathname(location.pathname), [location.pathname]);
  const isTeacherArea = useMemo(() => location.pathname.startsWith("/professor"), [location.pathname]);

  const { profile } = useAuth();
  const signerName = profile?.full_name || getCoordinatorSessionLogin() || "";
  const canSeeEnel =
    profile?.role === "admin" ||
    profile?.role === "coordinator" ||
    Boolean(getCoordinatorSessionLogin());

  const locationState = location.state as { teacherId?: string; teacherName?: string } | null;
  const filterTeacherId = locationState?.teacherId ?? null;
  const filterTeacherName = locationState?.teacherName ?? null;

  const [report, setReport] = useState<"home" | "attendance" | "classes-year" | "prefeitura" | "prestacao-contas" | "genero">(
    filterTeacherId ? "attendance" : "home"
  );
  const [genderFilter, setGenderFilter] = useState<string>("todos");
  const [genderClassFilter, setGenderClassFilter] = useState<string>("todas");
  const [pcTitle, setPcTitle] = useState("");
  const [pcMonth, setPcMonth] = useState<string>(`${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, "0")}`);
  const [pcText, setPcText] = useState("");
  const [pcPhotos, setPcPhotos] = useState<{ name: string; dataUrl: string }[]>([]);
  const pcFileInputRef = useRef<HTMLInputElement>(null);
  const [pcSavedReports, setPcSavedReports] = useState<{ id: string; title: string; month: string; text: string; photos: { name: string; dataUrl: string }[]; created_at: string }[]>([]);
  const [pcSaving, setPcSaving] = useState(false);
  const [pcLoadedId, setPcLoadedId] = useState<string | null>(null);
  const [pcShowList, setPcShowList] = useState(false);
  const [classes, setClasses] = useState<SchoolClass[]>([]);
  const [students, setStudents] = useState<StudentRegistration[]>([]);
  const [attendanceSessions, setAttendanceSessions] = useState<AttendanceSession[]>([]);
  const [monthlyReports, setMonthlyReports] = useState<MonthlyReport[]>([]);
  const [meetings, setMeetings] = useState<MeetingMinute[]>([]);

  const ALL = "__all__";
  const [selectedClassIds, setSelectedClassIds] = useState<Set<string>>(new Set([ALL]));

  const now = new Date();
  const defaultMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const [month, setMonth] = useState<string>(defaultMonth);

  useEffect(() => {
    const run = async () => {
      // Primeiro: carrega cache local
      setClasses(readScoped<SchoolClass[]>("classes", []));
      setStudents(readGlobalStudents<StudentRegistration[]>([]));

      // Em domínio novo/localStorage vazio, pode não existir projeto ativo ainda.
      // Para não bloquear relatórios, hidratamos a lista do banco e setamos um projeto padrão.
      if (!getActiveProjectId() || !getActiveProject()) {
        try {
          const prjs = await projectsService.fetchProjectsFromDb();
          if (prjs.length) {
            saveProjects(prjs);
            if (!getActiveProjectId()) setActiveProjectId(prjs[0]!.id);
          }
        } catch {
          // Se falhar, seguimos com cache local; a UI já mostra "Selecione um projeto".
        }
      }

      const activeProjectId = getActiveProject()?.id ?? getActiveProjectId();
      if (activeProjectId) {
        try {
          // Atualiza classes + matrículas + alunos do servidor (necessário no modo B)
          const classRes = await fetchClassesRemoteWithMeta(activeProjectId);
          const parentClasses = classRes.classes.length
            ? classRes.classes
            : readScoped<SchoolClass[]>("classes", []);

          // Núcleos (subturmas) também entram como opção no filtro de relatórios.
          let nucleos: SchoolClass[] = [];
          try {
            nucleos = await fetchProjectNucleosRemote(activeProjectId);
          } catch {
            nucleos = [];
          }
          const baseClasses = [...parentClasses, ...nucleos];

          const enriched: SchoolClass[] = [];
          for (const c of baseClasses) {
            const enr = await fetchEnrollmentsRemoteWithMeta(c.id);

            const studentEnrollments = (enr.enrollments || []).map((e) => ({
              studentId: e.student_id,
              enrolledAt: e.enrolled_at,
              removedAt: e.removed_at ?? undefined,
            }));

            const studentIds = (enr.enrollments || [])
              .filter((e) => !e.removed_at)
              .map((e) => e.student_id);

            enriched.push({ ...c, studentIds, studentEnrollments });
          }

          writeScoped("classes", enriched);
          setClasses(enriched);

          const stuRes = await fetchStudentsRemoteWithMeta(activeProjectId);
          if (stuRes.students.length) {
            writeGlobalStudents(stuRes.students);
            setStudents(stuRes.students);
          }

          const remote = await fetchAttendanceSessionsRemote(activeProjectId);
          setAttendanceSessions(remote);

          try {
            const reports = await monthlyReportsService.fetchReports(activeProjectId);
            setMonthlyReports(reports);
          } catch {
            setMonthlyReports([]);
          }

          try {
            const mtgs = await fetchMeetingMinutes(activeProjectId);
            setMeetings(mtgs);
          } catch {
            setMeetings([]);
          }

          try {
            const { data } = await supabase.rpc("list_prestacao_contas_reports", { p_project_id: activeProjectId, ...modeBCredParams() });
            if (data) setPcSavedReports(data as typeof pcSavedReports);
          } catch {
            setPcSavedReports([]);
          }
        } catch (e: any) {
          showError(e?.message || "Não foi possível carregar os dados do relatório.");
          setAttendanceSessions([]);
          setMonthlyReports([]);
          setMeetings([]);
        }
      } else {
        setAttendanceSessions([]);
        setMonthlyReports([]);
        setMeetings([]);
      }
    };

    void run();
  }, []);

  useEffect(() => {
    if (!filterTeacherId || classes.length === 0) return;
    const teacherClassIds = classes
      .filter((c) => c.teacherIds?.includes(filterTeacherId))
      .map((c) => c.id);
    if (teacherClassIds.length > 0) {
      setSelectedClassIds(new Set(teacherClassIds));
    }
  }, [filterTeacherId, classes]);

  const monthParts = month.split("-");
  const selectedYear = monthParts[0] || String(now.getFullYear());
  const selectedMonthPart = monthParts[1] || String(now.getMonth() + 1).padStart(2, "0");

  const sessionsForClass = useCallback(
    (classId: string) => attendanceSessions.filter((s) => s.classId === classId),
    [attendanceSessions],
  );

  const classesWithCounts = useMemo(() => {
    return classes
      .map((c) => ensureStudentEnrollments(c))
      .map((c) => {
        const enrolled = c.studentIds?.length || 0;
        const sessionsInMonth = sessionsForClass(c.id).filter((s) => s.date.startsWith(month));
        const dates = Array.from(new Set(sessionsInMonth.map((s) => s.date))).sort((a, b) => a.localeCompare(b));
        return {
          cls: c,
          studentsCount: enrolled,
          callDaysCount: dates.length,
        };
      })
      .sort((a, b) => a.cls.name.localeCompare(b.cls.name, "pt-BR"));
  }, [classes, month, sessionsForClass]);

  const totalStudentsInClasses = useMemo(() => {
    const ids = new Set<string>();
    for (const c of classes) for (const sid of c.studentIds || []) ids.add(sid);
    return ids.size;
  }, [classes]);

  const resolvedClassIds = useMemo(() => {
    if (selectedClassIds.has(ALL)) return classes.map(c => c.id);
    return Array.from(selectedClassIds);
  }, [selectedClassIds, classes]);

  const firstSelectedId = resolvedClassIds[0] || null;

  const toggleClass = useCallback((id: string) => {
    setSelectedClassIds(prev => {
      const next = new Set(prev);
      if (id === ALL) {
        if (next.has(ALL)) {
          next.clear();
        } else {
          next.clear();
          next.add(ALL);
        }
      } else {
        next.delete(ALL);
        if (next.has(id)) {
          next.delete(id);
        } else {
          next.add(id);
        }
        if (next.size === classes.length) {
          next.clear();
          next.add(ALL);
        }
      }
      if (next.size === 0) {
        next.add(ALL);
      }
      return next;
    });
  }, [classes.length]);

  const selectedClass = useMemo(() => {
    if (!firstSelectedId) return null;
    const c = classes.find((x) => x.id === firstSelectedId);
    return c ? ensureStudentEnrollments(c) : null;
  }, [classes, firstSelectedId]);

  const matrix = useMemo((): AttendanceMatrix | null => {
    if (!selectedClass || !month) return null;

    const sessions = sessionsForClass(selectedClass.id).filter((s) => s.date.startsWith(month));
    const dates = Array.from(new Set(sessions.map((s) => s.date))).sort((a, b) => a.localeCompare(b));
    if (dates.length === 0)
      return {
        className: selectedClass.name,
        month,
        dates: [],
        students: [],
        statusByStudentByDate: {},
        membershipByStudentByDate: {},
      };

    const everIds = new Set<string>([
      ...(selectedClass.studentEnrollments || []).map((e) => e.studentId),
      ...(selectedClass.studentIds || []),
    ]);

    const allStudents = students.filter((s) => everIds.has(s.id));

    const membershipByStudentByDate: AttendanceMatrix["membershipByStudentByDate"] = {};
    const statusByStudentByDate: AttendanceMatrix["statusByStudentByDate"] = {};

    for (const st of allStudents) {
      membershipByStudentByDate[st.id] = {};
      statusByStudentByDate[st.id] = {};

      for (const date of dates) {
        const isMember = isStudentEnrolledOn(selectedClass, st.id, date);
        membershipByStudentByDate[st.id][date] = isMember;

        if (!isMember) {
          statusByStudentByDate[st.id][date] = undefined;
          continue;
        }

        const sess = sessions.find((x) => x.date === date);
        statusByStudentByDate[st.id][date] = sess?.records?.[st.id];
      }
    }

    const studentsInMonth = allStudents
      .filter((st) => dates.some((d) => membershipByStudentByDate[st.id]?.[d]))
      .sort((a, b) => displaySocialName(a).localeCompare(displaySocialName(b), "pt-BR"));

    return {
      className: selectedClass.name,
      month,
      dates,
      students: studentsInMonth.map((s) => ({
        id: s.id,
        fullName: s.fullName,
        socialName: s.socialName,
        preferredName: s.preferredName,
      })),
      statusByStudentByDate,
      membershipByStudentByDate,
    };
  }, [
    selectedClass?.id,
    selectedClass?.studentIds?.join(","),
    selectedClass?.studentEnrollments?.length,
    month,
    students,
  ]);

  const matrices = useMemo((): AttendanceMatrix[] => {
    if (!month) return [];
    const ids = resolvedClassIds;
    const result: AttendanceMatrix[] = [];
    for (const cid of ids) {
      const cls = classes.find(c => c.id === cid);
      if (!cls) continue;
      const enriched = ensureStudentEnrollments(cls);
      const sessions = sessionsForClass(enriched.id).filter(s => s.date.startsWith(month));
      const dates = Array.from(new Set(sessions.map(s => s.date))).sort();
      if (dates.length === 0) continue;

      const everIds = new Set<string>([
        ...(enriched.studentEnrollments || []).map(e => e.studentId),
        ...(enriched.studentIds || []),
      ]);
      const allStudents = students.filter(s => everIds.has(s.id));

      const membershipByStudentByDate: AttendanceMatrix["membershipByStudentByDate"] = {};
      const statusByStudentByDate: AttendanceMatrix["statusByStudentByDate"] = {};
      for (const st of allStudents) {
        membershipByStudentByDate[st.id] = {};
        statusByStudentByDate[st.id] = {};
        for (const date of dates) {
          const isMember = isStudentEnrolledOn(enriched, st.id, date);
          membershipByStudentByDate[st.id][date] = isMember;
          if (!isMember) { statusByStudentByDate[st.id][date] = undefined; continue; }
          const sess = sessions.find(x => x.date === date);
          statusByStudentByDate[st.id][date] = sess?.records?.[st.id];
        }
      }
      const studentsInMonth = allStudents
        .filter(st => dates.some(d => membershipByStudentByDate[st.id]?.[d]))
        .sort((a, b) => displaySocialName(a).localeCompare(displaySocialName(b), "pt-BR"));

      result.push({
        className: enriched.name,
        month,
        dates,
        students: studentsInMonth.map(s => ({ id: s.id, fullName: s.fullName, socialName: s.socialName, preferredName: s.preferredName })),
        statusByStudentByDate,
        membershipByStudentByDate,
      });
    }
    return result;
  }, [resolvedClassIds, classes, month, students, attendanceSessions]);

  const yearOptions = useMemo(() => {
    const y = now.getFullYear();
    return [y - 1, y, y + 1].map(String);
  }, []);

  const monthOptions = useMemo(
    () =>
      Array.from({ length: 12 }).map((_, i) => {
        const m = String(i + 1).padStart(2, "0");
        return {
          value: m,
          label: new Intl.DateTimeFormat("pt-BR", { month: "long" }).format(new Date(2020, i, 1)),
        };
      }),
    [],
  );

  // Comprime imagem via Canvas antes de salvar (max 1200px, qualidade 0.75)
  const compressImage = (file: File): Promise<{ name: string; dataUrl: string }> =>
    new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        const img = new Image();
        img.onload = () => {
          const MAX = 1200;
          let { width, height } = img;
          if (width > MAX || height > MAX) {
            if (width > height) { height = Math.round(height * MAX / width); width = MAX; }
            else { width = Math.round(width * MAX / height); height = MAX; }
          }
          const canvas = document.createElement("canvas");
          canvas.width = width; canvas.height = height;
          canvas.getContext("2d")!.drawImage(img, 0, 0, width, height);
          resolve({ name: file.name, dataUrl: canvas.toDataURL("image/jpeg", 0.75) });
        };
        img.src = e.target?.result as string;
      };
      reader.readAsDataURL(file);
    });

  const loadSavedReports = async () => {
    const activeProjectId = getActiveProject()?.id ?? getActiveProjectId();
    if (!activeProjectId) return;
    const { data, error } = await supabase.rpc("list_prestacao_contas_reports", { p_project_id: activeProjectId, ...modeBCredParams() });
    if (error) { console.error("Erro ao carregar relatórios:", error.message); return; }
    if (data) setPcSavedReports(data as typeof pcSavedReports);
  };

  const saveReport = async () => {
    const activeProjectId = getActiveProject()?.id ?? getActiveProjectId();
    if (!activeProjectId) { showError("Nenhum projeto ativo encontrado. Selecione um projeto e tente de novo."); return; }
    setPcSaving(true);
    const { data, error } = await supabase.rpc("save_prestacao_contas_report", {
      p_id: pcLoadedId ?? null,
      p_project_id: activeProjectId,
      p_title: pcTitle,
      p_month: pcMonth,
      p_text: pcText,
      p_photos: pcPhotos,
      ...modeBCredParams(),
    });
    if (error) {
      showError("Não foi possível salvar o relatório: " + error.message);
    } else {
      showSuccess("Relatório salvo.");
      if (!pcLoadedId && data) setPcLoadedId(data as string);
      await loadSavedReports();
    }
    setPcSaving(false);
  };

  const deleteReport = async (id: string) => {
    const activeProjectId = getActiveProject()?.id ?? getActiveProjectId();
    await supabase.rpc("delete_prestacao_contas_report", { p_id: id, p_project_id: activeProjectId, ...modeBCredParams() });
    if (pcLoadedId === id) {
      setPcLoadedId(null);
      setPcTitle("");
      setPcMonth(`${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, "0")}`);
      setPcText("");
      setPcPhotos([]);
    }
    await loadSavedReports();
  };

  const loadReport = (r: typeof pcSavedReports[0]) => {
    setPcTitle(r.title);
    setPcMonth(r.month);
    setPcText(r.text);
    setPcPhotos(r.photos);
    setPcLoadedId(r.id);
    setPcShowList(false);
  };

  useEffect(() => {
    if (report === "prestacao-contas") {
      void loadSavedReports();
    }
  }, [report]);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-black text-primary tracking-tight">Relatórios</h1>
          <p className="text-slate-500 font-medium">Visão consolidada para conferência e impressão.</p>
        </div>
      </div>

      {report === "home" ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card
            className="border-none shadow-xl shadow-slate-200/50 bg-white rounded-[2.5rem] overflow-hidden cursor-pointer group"
            onClick={() => setReport("attendance")}
          >
            <CardContent className="p-8">
              <div className="flex items-center gap-4">
                <div className="h-14 w-14 rounded-3xl bg-primary/10 text-primary flex items-center justify-center border border-primary/15 group-hover:scale-110 transition-transform">
                  <FileText className="h-7 w-7" />
                </div>
                <div>
                  <p className="text-xs font-black uppercase tracking-widest text-slate-500">Relatório</p>
                  <p className="text-lg font-black text-primary">Relatório de chamada</p>
                  <p className="text-sm font-bold text-slate-500 mt-1">
                    Gere um relatório com todas as datas registradas no mês e o status de cada aluno.
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card
            className="border-none shadow-xl shadow-slate-200/50 bg-white rounded-[2.5rem] overflow-hidden cursor-pointer group"
            onClick={() => setReport("classes-year")}
          >
            <CardContent className="p-8">
              <div className="flex items-center gap-4">
                <div className="h-14 w-14 rounded-3xl bg-emerald-50 text-emerald-700 flex items-center justify-center border border-emerald-200 group-hover:scale-110 transition-transform">
                  <BarChart3 className="h-7 w-7" />
                </div>
                <div>
                  <p className="text-xs font-black uppercase tracking-widest text-slate-500">Relatório</p>
                  <p className="text-lg font-black text-primary">Aulas Dadas no Projeto</p>
                  <p className="text-sm font-bold text-slate-500 mt-1">
                    Total de aulas realizadas por turma no projeto inteiro, com carga horária (2h por aula).
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>

          {canSeeEnel ? (
            <Card
              className="border-none shadow-xl shadow-slate-200/50 bg-white rounded-[2.5rem] overflow-hidden cursor-pointer group"
              onClick={() => navigate(`${base}/relatorios/enel`)}
            >
              <CardContent className="p-8">
                <div className="flex items-center gap-4">
                  <div className="h-14 w-14 rounded-3xl bg-amber-50 text-amber-800 flex items-center justify-center border border-amber-200 group-hover:scale-110 transition-transform">
                    <Zap className="h-7 w-7" />
                  </div>
                  <div>
                    <p className="text-xs font-black uppercase tracking-widest text-slate-500">Relatório</p>
                    <p className="text-lg font-black text-primary">Relatório ENEL</p>
                    <p className="text-sm font-bold text-slate-500 mt-1">
                      Lista mensal de alunos matriculados nas turmas do projeto, com CPF e Nº ENEL.
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>
          ) : null}

          <Card
            className="border-none shadow-xl shadow-slate-200/50 bg-white rounded-[2.5rem] overflow-hidden cursor-pointer group"
            onClick={() => setReport("prefeitura")}
          >
            <CardContent className="p-8">
              <div className="flex items-center gap-4">
                <div className="h-14 w-14 rounded-3xl bg-indigo-50 text-indigo-700 flex items-center justify-center border border-indigo-200 group-hover:scale-110 transition-transform">
                  <Building2 className="h-7 w-7" />
                </div>
                <div>
                  <p className="text-xs font-black uppercase tracking-widest text-slate-500">Relatório</p>
                  <p className="text-lg font-black text-primary">Relatório Prefeitura</p>
                  <p className="text-sm font-bold text-slate-500 mt-1">
                    Total de alunos, distribuição por rede de ensino, faixas etárias e horas-aula dadas.
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card
            className="border-none shadow-xl shadow-slate-200/50 bg-white rounded-[2.5rem] overflow-hidden cursor-pointer group"
            onClick={() => setReport("genero")}
          >
            <CardContent className="p-8">
              <div className="flex items-center gap-4">
                <div className="h-14 w-14 rounded-3xl bg-violet-50 text-violet-700 flex items-center justify-center border border-violet-200 group-hover:scale-110 transition-transform">
                  <Users className="h-7 w-7" />
                </div>
                <div>
                  <p className="text-xs font-black uppercase tracking-widest text-slate-500">Relatório</p>
                  <p className="text-lg font-black text-primary">Relatório de Gênero</p>
                  <p className="text-sm font-bold text-slate-500 mt-1">
                    Quantos alunos de cada gênero no projeto, com filtro por gênero e turma.
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>

          {canSeeEnel ? (
            <Card
              className="border-none shadow-xl shadow-slate-200/50 bg-white rounded-[2.5rem] overflow-hidden cursor-pointer group"
              onClick={() => setReport("prestacao-contas")}
            >
              <CardContent className="p-8">
                <div className="flex items-center gap-4">
                  <div className="h-14 w-14 rounded-3xl bg-amber-50 text-amber-700 flex items-center justify-center border border-amber-200 group-hover:scale-110 transition-transform">
                    <Receipt className="h-7 w-7" />
                  </div>
                  <div>
                    <p className="text-xs font-black uppercase tracking-widest text-slate-500">Relatório</p>
                    <p className="text-lg font-black text-primary">Prestação de Contas</p>
                    <p className="text-sm font-bold text-slate-500 mt-1">
                      Relatório de objeto com fotos e descrição.
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>
          ) : null}

          {canSeeEnel ? (
            <Card
              className="border-none shadow-xl shadow-slate-200/50 bg-white rounded-[2.5rem] overflow-hidden cursor-pointer group"
              onClick={() => navigate(`${base}/relatorios/fotos`)}
            >
              <CardContent className="p-8">
                <div className="flex items-center gap-4">
                  <div className="h-14 w-14 rounded-3xl bg-rose-50 text-rose-700 flex items-center justify-center border border-rose-200 group-hover:scale-110 transition-transform">
                    <Camera className="h-7 w-7" />
                  </div>
                  <div>
                    <p className="text-xs font-black uppercase tracking-widest text-slate-500">Relatório</p>
                    <p className="text-lg font-black text-primary">Fotos</p>
                    <p className="text-sm font-bold text-slate-500 mt-1">
                      Links de fotos enviados pelos fotógrafos, agrupados por ano e mês.
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>
          ) : null}
        </div>
      ) : report === "classes-year" ? (
        /* ── Relatório: Aulas Dadas — Total do Projeto ── */
        <div className="space-y-6">
          <div className="flex items-center justify-between flex-wrap gap-3">
            <Button
              variant="ghost"
              className="rounded-2xl w-fit px-4 font-black text-slate-600 hover:bg-slate-100"
              onClick={() => setReport("home")}
            >
              <ArrowLeft className="h-4 w-4 mr-2" /> Voltar
            </Button>
          </div>

          {(() => {
            const filtered = attendanceSessions.filter((s) => s.finalizedAt);

            // Months present in filtered data
            const months = [...new Set(filtered.map((s) => s.date.slice(0, 7)))].sort();

            // Build rows: per class
            const classIds = [...new Set(filtered.map((s) => s.classId))];
            const rows = classIds.map((classId) => {
              const cls = classes.find((c) => c.id === classId);
              const bySessions = filtered.filter((s) => s.classId === classId);
              const total = bySessions.length;
              const byMonth: Record<string, number> = {};
              for (const s of bySessions) {
                const m = s.date.slice(0, 7);
                byMonth[m] = (byMonth[m] ?? 0) + 1;
              }
              return { classId, name: cls?.name ?? classId, period: cls?.period ?? "", total, byMonth };
            }).sort((a, b) => a.name.localeCompare(b.name));

            const grandTotal = rows.reduce((sum, r) => sum + r.total, 0);
            const reportsTotal = monthlyReports.filter((r) => r.submittedAt).length;
            const meetingsCount = meetings.length;
            const horasAulas = grandTotal * HORAS_POR_AULA;
            const horasRelatorios = reportsTotal * HORAS_POR_RELATORIO;
            const horasReunioes = meetingsCount * HORAS_POR_REUNIAO;
            const totalHorasGeral = +(horasAulas + horasRelatorios + horasReunioes).toFixed(1);
            const totalUnidades = grandTotal + reportsTotal + meetingsCount;
            const periodoLabel = "Total do projeto";

            if (rows.length === 0 && reportsTotal === 0 && meetingsCount === 0) return (
              <div className="text-center py-16 text-slate-500">
                Nenhuma aula finalizada, relatório ou reunião encontrada no projeto.
              </div>
            );

            return (
              <Card className="border-none shadow-xl shadow-slate-200/40 bg-white rounded-[2.5rem] overflow-hidden">
                <div className="p-6 border-b border-slate-100 bg-slate-50/50 flex items-center justify-between">
                  <div>
                    <h2 className="text-lg font-black text-slate-800">Aulas Realizadas — Total do Projeto</h2>
                    <p className="text-sm text-slate-500 mt-0.5">
                      {totalUnidades} registros · {totalHorasGeral}h no total
                      <span className="text-xs text-slate-500 ml-2">
                        ({grandTotal} aulas + {reportsTotal} relatórios + {meetingsCount} reuniões)
                      </span>
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      className="rounded-2xl font-bold gap-2 border-emerald-200 text-emerald-700 hover:bg-emerald-50"
                      onClick={() => printClassesYearReport(rows, months, grandTotal, periodoLabel)}
                    >
                      <Printer className="h-4 w-4" /> Imprimir
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="rounded-2xl font-bold gap-2 border-emerald-200 text-emerald-700 hover:bg-emerald-50"
                      onClick={() => void downloadClassesYearPdf(rows, months, grandTotal, periodoLabel)}
                    >
                      <FileDown className="h-4 w-4" /> PDF
                    </Button>
                  </div>
                </div>
                {/* Mobile: cards por turma */}
                <div className="md:hidden divide-y divide-slate-100">
                  {rows.map((row) => (
                    <div key={row.classId} className="p-4">
                      <div className="flex items-start justify-between gap-3 mb-2">
                        <div className="min-w-0">
                          <p className="font-bold text-slate-800 truncate">{row.name}</p>
                          {row.period && <p className="text-xs text-slate-500">{row.period}</p>}
                        </div>
                        <div className="text-right shrink-0">
                          <p className="text-xs text-slate-500 font-bold uppercase">Total</p>
                          <p className="font-black text-slate-800">{row.total} <span className="text-xs text-emerald-600">/ {row.total * 2}h</span></p>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {months.map((m) => {
                          const v = row.byMonth[m] ?? 0;
                          if (!v) return null;
                          return (
                            <span key={m} className="inline-flex items-center gap-1 rounded-lg bg-slate-50 border border-slate-100 px-2 py-0.5 text-xs">
                              <span className="text-slate-500 font-bold">{new Date(m + "-15").toLocaleDateString("pt-BR", { month: "short" }).replace(".", "")}</span>
                              <span className="font-bold text-slate-700">{v}</span>
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                  <div className="p-4 bg-slate-50 flex items-center justify-between">
                    <span className="font-black text-slate-700">AULAS</span>
                    <span className="font-black text-emerald-700">{grandTotal} / {grandTotal * 2}h</span>
                  </div>
                  <div className="p-4 bg-slate-50 flex items-center justify-between border-t border-slate-100">
                    <span className="font-black text-slate-700">RELATÓRIOS MENSAIS</span>
                    <span className="font-black text-emerald-700">{reportsTotal} / {horasRelatorios}h</span>
                  </div>
                  <div className="p-4 bg-slate-50 flex items-center justify-between border-t border-slate-100">
                    <span className="font-black text-slate-700">REUNIÕES</span>
                    <span className="font-black text-emerald-700">{meetingsCount} / {horasReunioes}h</span>
                  </div>
                  <div className="p-4 bg-emerald-50 flex items-center justify-between border-t-2 border-emerald-200">
                    <span className="font-black text-emerald-800">TOTAL GERAL</span>
                    <span className="font-black text-emerald-800">{totalUnidades} / {totalHorasGeral}h</span>
                  </div>
                </div>

                {/* Desktop: tabela */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-slate-100">
                        <th className="text-left px-6 py-3 font-medium text-slate-500 text-xs uppercase tracking-wide">Turma</th>
                        {months.map((m) => (
                          <th key={m} className="text-center px-4 py-3 font-medium text-slate-500 text-xs uppercase tracking-wide whitespace-nowrap">
                            {new Date(m + "-15").toLocaleDateString("pt-BR", { month: "short" }).replace(".", "")}
                          </th>
                        ))}
                        <th className="text-center px-4 py-3 font-medium text-slate-500 text-xs uppercase tracking-wide">Aulas</th>
                        <th className="text-center px-4 py-3 font-semibold text-emerald-700 text-xs uppercase tracking-wide">Horas</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-50">
                      {rows.map((row) => (
                        <tr key={row.classId} className="hover:bg-slate-50/50">
                          <td className="px-6 py-3">
                            <p className="font-semibold text-slate-800">{row.name}</p>
                            {row.period && <p className="text-xs text-slate-500">{row.period}</p>}
                          </td>
                          {months.map((m) => (
                            <td key={m} className="text-center px-4 py-3 text-slate-600">
                              {row.byMonth[m] ?? <span className="text-slate-200">—</span>}
                            </td>
                          ))}
                          <td className="text-center px-4 py-3 font-semibold text-slate-700">{row.total}</td>
                          <td className="text-center px-4 py-3 font-bold text-emerald-600">{row.total * 2}h</td>
                        </tr>
                      ))}
                      {/* Total row */}
                      <tr className="bg-slate-50 border-t-2 border-slate-200">
                        <td className="px-6 py-3 font-bold text-slate-700">TOTAL AULAS</td>
                        {months.map((m) => (
                          <td key={m} className="text-center px-4 py-3 font-semibold text-slate-700">
                            {rows.reduce((sum, r) => sum + (r.byMonth[m] ?? 0), 0) || <span className="text-slate-200">—</span>}
                          </td>
                        ))}
                        <td className="text-center px-4 py-3 font-bold text-slate-800">{grandTotal}</td>
                        <td className="text-center px-4 py-3 font-black text-emerald-700">{grandTotal * 2}h</td>
                      </tr>
                      <tr className="bg-slate-50">
                        <td className="px-6 py-3 font-bold text-slate-700">RELATÓRIOS MENSAIS</td>
                        <td colSpan={months.length} className="text-center px-4 py-3 text-xs text-slate-500">
                          1h por relatório enviado
                        </td>
                        <td className="text-center px-4 py-3 font-bold text-slate-800">{reportsTotal}</td>
                        <td className="text-center px-4 py-3 font-black text-emerald-700">{horasRelatorios}h</td>
                      </tr>
                      <tr className="bg-slate-50 border-b-2 border-slate-200">
                        <td className="px-6 py-3 font-bold text-slate-700">REUNIÕES</td>
                        <td colSpan={months.length} className="text-center px-4 py-3 text-xs text-slate-500">
                          duração registrada por ata
                        </td>
                        <td className="text-center px-4 py-3 font-bold text-slate-800">{meetingsCount}</td>
                        <td className="text-center px-4 py-3 font-black text-emerald-700">{horasReunioes}h</td>
                      </tr>
                      <tr className="bg-emerald-50">
                        <td className="px-6 py-3 font-black text-emerald-800">TOTAL GERAL</td>
                        <td colSpan={months.length} className="text-center px-4 py-3"></td>
                        <td className="text-center px-4 py-3 font-black text-emerald-800">{totalUnidades}</td>
                        <td className="text-center px-4 py-3 font-black text-emerald-800">{totalHorasGeral}h</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </Card>
            );
          })()}
        </div>
      ) : report === "prefeitura" ? (
        (() => {
          // ── Cálculos do Relatório Prefeitura ──
          // Filtra apenas alunos matriculados no projeto ativo (via classes carregadas)
          const enrolledInProject = new Set(classes.flatMap((c) => c.studentIds || []));
          const projectStudents = students.filter((s) => enrolledInProject.has(s.id));
          const total = projectStudents.length;

          const sc = { publica: 0, particular: 0, superior: 0, naoEstuda: 0, outros: 0 };
          for (const s of projectStudents) {
            const raw = (s.schoolType || "").toLowerCase().trim();
            if (raw === "municipal" || raw === "state") sc.publica++;
            else if (raw === "private") sc.particular++;
            else if (raw === "higher") sc.superior++;
            else if (raw === "none") sc.naoEstuda++;
            else sc.outros++;
          }
          const schoolTypes = [
            { label: "Rede Pública", count: sc.publica, color: "#008ca0" },
            { label: "Particular", count: sc.particular, color: "#f59e0b" },
            { label: "Ensino Superior", count: sc.superior, color: "#6366f1" },
          ].filter((d) => d.count > 0);
          const schoolBase = schoolTypes.reduce((s, st) => s + st.count, 0);

          const ageGroups = [
            { label: "Até 9 anos", min: 0, max: 9, count: 0 },
            { label: "10–12 anos", min: 10, max: 12, count: 0 },
            { label: "13–15 anos", min: 13, max: 15, count: 0 },
            { label: "16–18 anos", min: 16, max: 18, count: 0 },
            { label: "19–25 anos", min: 19, max: 25, count: 0 },
            { label: "26+ anos", min: 26, max: 999, count: 0 },
          ];
          for (const s of projectStudents) {
            const age = s.age ?? 0;
            for (const g of ageGroups) {
              if (age >= g.min && age <= g.max) { g.count++; break; }
            }
          }

          const periodoLabel = "Total do projeto";

          const hoursRows = classes
            .map((c) => {
              const sess = attendanceSessions.filter((s) => s.classId === c.id && s.finalizedAt).length;
              return { name: c.name, period: c.period || "", sessions: sess, hours: +(sess * HORAS_POR_AULA).toFixed(1) };
            })
            .filter((r) => r.sessions > 0)
            .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));

          const baseSessions = hoursRows.reduce((s, r) => s + r.sessions, 0);
          const baseHours = hoursRows.reduce((s, r) => s + r.hours, 0);
          const submittedReportsTotal = monthlyReports.filter((r) => r.submittedAt).length;
          const meetingsCount = meetings.length;
          const prestacaoContasCount = pcSavedReports.length;
          const totalSessions = baseSessions + submittedReportsTotal + meetingsCount + prestacaoContasCount;
          const totalHours = +(
            baseHours
            + submittedReportsTotal * HORAS_POR_RELATORIO
            + meetingsCount * HORAS_POR_REUNIAO
            + prestacaoContasCount * HORAS_POR_PRESTACAO
          ).toFixed(1);

          const projectSessions = attendanceSessions.filter((s) => s.finalizedAt);
          let freqPresent = 0;
          let freqExpected = 0;
          for (const s of projectSessions) {
            const snapshotIds = s.studentIds?.length
              ? s.studentIds
              : (classes.find((c) => c.id === s.classId)?.studentIds ?? []);
            for (const sid of snapshotIds) {
              const st = s.records[sid];
              if (st !== undefined) {
                freqExpected++;
                if (st === "presente" || st === "atrasado" || st === "justificada") freqPresent++;
              }
            }
          }
          const freqRate = freqExpected > 0 ? +((freqPresent / freqExpected) * 100).toFixed(1) : null;

          return (
            <div className="space-y-6">
              {/* Cabeçalho */}
              <div className="flex items-center justify-between flex-wrap gap-3">
                <Button
                  variant="ghost"
                  className="rounded-2xl w-fit px-4 font-black text-slate-600 hover:bg-slate-100"
                  onClick={() => setReport("home")}
                >
                  <ArrowLeft className="h-4 w-4 mr-2" /> Voltar
                </Button>
                <div className="flex items-center gap-3">
                  <Button
                    variant="outline"
                    size="sm"
                    className="rounded-2xl font-bold gap-2 border-slate-200 text-slate-700 hover:bg-slate-50"
                    onClick={() =>
                      printPrefeituraReport({
                        projectName: getReportProjectName(),
                        period: periodoLabel,
                        total,
                        schoolTypes,
                        ageGroups,
                        hoursRows,
                        totalSessions,
                        totalHours,
                        students: projectStudents.map(s => ({ fullName: s.fullName, socialName: s.socialName, schoolName: s.schoolName, age: s.age, birthDate: s.birthDate })),
                        freqRate,
                        freqPresent,
                        freqExpected,
                        print: false,
                      })
                    }
                  >
                    <Eye className="h-4 w-4" /> Visualizar
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="rounded-2xl font-bold gap-2 border-indigo-200 text-indigo-700 hover:bg-indigo-50"
                    onClick={() =>
                      printPrefeituraReport({
                        projectName: getReportProjectName(),
                        period: periodoLabel,
                        total,
                        schoolTypes,
                        ageGroups,
                        hoursRows,
                        totalSessions,
                        totalHours,
                        students: projectStudents.map(s => ({ fullName: s.fullName, socialName: s.socialName, schoolName: s.schoolName, age: s.age, birthDate: s.birthDate })),
                        freqRate,
                        freqPresent,
                        freqExpected,
                        print: true,
                      })
                    }
                  >
                    <Printer className="h-4 w-4" /> Imprimir
                  </Button>
                </div>
              </div>

              {/* Título */}
              <Card className="border-none shadow-xl shadow-slate-200/40 bg-white rounded-[2.5rem] overflow-hidden">
                <CardContent className="p-8">
                  <div className="flex items-center gap-4">
                    <div className="h-14 w-14 rounded-3xl bg-indigo-50 text-indigo-700 flex items-center justify-center border border-indigo-200">
                      <Building2 className="h-7 w-7" />
                    </div>
                    <div>
                      <p className="text-xs font-black uppercase tracking-widest text-slate-500">Relatório</p>
                      <p className="text-2xl font-black text-primary mt-0.5">Relatório Prefeitura</p>
                      <p className="text-slate-500 font-medium mt-1">Dados consolidados do projeto ativo.</p>
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* Linha 1: Total de alunos + Rede de ensino */}
              <div className="grid gap-6 lg:grid-cols-3">
                {/* Total */}
                <Card className="border-none shadow-xl shadow-slate-200/40 bg-white rounded-[2.5rem] overflow-hidden">
                  <div className="p-5 border-b border-slate-100 bg-slate-50/50">
                    <p className="text-xs font-black uppercase tracking-widest text-slate-500">Total</p>
                    <p className="text-base font-black text-slate-700 mt-0.5">Alunos no Projeto</p>
                  </div>
                  <CardContent className="p-8 flex flex-col items-center justify-center gap-2">
                    <span className="text-6xl font-black text-primary leading-none">{total}</span>
                    <span className="text-sm font-bold text-slate-500">alunos matriculados</span>
                  </CardContent>
                </Card>

                {/* Rede de ensino */}
                <Card className="border-none shadow-xl shadow-slate-200/40 bg-white rounded-[2.5rem] overflow-hidden lg:col-span-2">
                  <div className="p-5 border-b border-slate-100 bg-slate-50/50">
                    <p className="text-xs font-black uppercase tracking-widest text-slate-500">Distribuição</p>
                    <p className="text-base font-black text-slate-700 mt-0.5">Rede de Ensino</p>
                  </div>
                  <CardContent className="p-6 space-y-4">
                    {schoolTypes.length === 0 ? (
                      <p className="text-slate-500 text-sm font-medium text-center py-4">Nenhum dado disponível.</p>
                    ) : (
                      schoolTypes.map((st) => {
                        const pct = schoolBase > 0 ? (st.count / schoolBase) * 100 : 0;
                        return (
                          <div key={st.label} className="space-y-1.5">
                            <div className="flex items-center justify-between">
                              <span className="text-sm font-black text-slate-700">{st.label}</span>
                              <div className="flex items-center gap-3">
                                <span className="text-sm font-black w-12 text-right" style={{ color: st.color }}>{pct.toFixed(1)}%</span>
                              </div>
                            </div>
                            <div className="h-2.5 rounded-full bg-slate-100 overflow-hidden">
                              <div
                                className="h-full rounded-full transition-all duration-500"
                                style={{ width: `${pct}%`, backgroundColor: st.color }}
                              />
                            </div>
                          </div>
                        );
                      })
                    )}
                  </CardContent>
                </Card>
              </div>

              {/* Linha 2: Faixas etárias + Horas-aula */}
              <div className="grid gap-6 lg:grid-cols-2">
                {/* Faixas etárias */}
                <Card className="border-none shadow-xl shadow-slate-200/40 bg-white rounded-[2.5rem] overflow-hidden">
                  <div className="p-5 border-b border-slate-100 bg-slate-50/50">
                    <p className="text-xs font-black uppercase tracking-widest text-slate-500">Perfil</p>
                    <p className="text-base font-black text-slate-700 mt-0.5">Faixas Etárias</p>
                  </div>
                  <CardContent className="p-6 space-y-4">
                    {ageGroups.filter((g) => g.count > 0).length === 0 ? (
                      <p className="text-slate-500 text-sm font-medium text-center py-4">Nenhum dado disponível.</p>
                    ) : (
                      ageGroups.filter((g) => g.count > 0).map((g) => {
                        const pct = total > 0 ? (g.count / total) * 100 : 0;
                        return (
                          <div key={g.label} className="space-y-1.5">
                            <div className="flex items-center justify-between">
                              <span className="text-sm font-black text-slate-700">{g.label}</span>
                              <div className="flex items-center gap-3">
                                <span className="text-sm font-bold text-slate-500">{g.count}</span>
                                <span className="text-sm font-black text-indigo-600 w-12 text-right">{pct.toFixed(1)}%</span>
                              </div>
                            </div>
                            <div className="h-2.5 rounded-full bg-slate-100 overflow-hidden">
                              <div className="h-full rounded-full bg-indigo-500 transition-all duration-500" style={{ width: `${pct}%` }} />
                            </div>
                          </div>
                        );
                      })
                    )}
                  </CardContent>
                </Card>

                {/* Aulas dadas */}
                <Card className="border-none shadow-xl shadow-slate-200/40 bg-white rounded-[2.5rem] overflow-hidden">
                  <div className="p-5 border-b border-slate-100 bg-slate-50/50">
                    <p className="text-xs font-black uppercase tracking-widest text-slate-500">Frequência</p>
                    <p className="text-base font-black text-slate-700 mt-0.5">Aulas e Horas Dadas</p>
                  </div>
                  <CardContent className="p-8 grid grid-cols-2 gap-6">
                    <div className="flex flex-col items-center justify-center gap-1">
                      <span className="text-5xl font-black text-emerald-600 leading-none">{totalSessions}</span>
                      <span className="text-sm font-bold text-slate-500 mt-1">aulas dadas</span>
                    </div>
                    <div className="flex flex-col items-center justify-center gap-1 border-l border-slate-100">
                      <span className="text-5xl font-black text-primary leading-none">{totalHours}</span>
                      <span className="text-sm font-bold text-slate-500 mt-1">horas de aula</span>
                    </div>
                  </CardContent>
                </Card>
              </div>

              {/* Taxa de frequência */}
              <Card className="border-none shadow-xl shadow-slate-200/40 bg-white rounded-[2.5rem] overflow-hidden">
                <div className="p-5 border-b border-slate-100 bg-slate-50/50">
                  <p className="text-xs font-black uppercase tracking-widest text-slate-500">Participação</p>
                  <p className="text-base font-black text-slate-700 mt-0.5">Taxa de Frequência nas Oficinas</p>
                </div>
                <CardContent className="p-8 grid grid-cols-3 gap-6">
                  <div className="flex flex-col items-center justify-center gap-1">
                    {freqRate !== null ? (
                      <span className="text-5xl font-black text-emerald-600 leading-none">{freqRate}%</span>
                    ) : (
                      <span className="text-3xl font-black text-slate-300 leading-none">—</span>
                    )}
                    <span className="text-sm font-bold text-slate-500 mt-1">taxa de frequência</span>
                  </div>
                  <div className="flex flex-col items-center justify-center gap-1 border-l border-slate-100">
                    <span className="text-5xl font-black text-primary leading-none">{freqPresent}</span>
                    <span className="text-sm font-bold text-slate-500 mt-1">presenças registradas</span>
                  </div>
                  <div className="flex flex-col items-center justify-center gap-1 border-l border-slate-100">
                    <span className="text-5xl font-black text-slate-500 leading-none">{freqExpected}</span>
                    <span className="text-sm font-bold text-slate-500 mt-1">presenças esperadas</span>
                  </div>
                </CardContent>
              </Card>
            </div>
          );
        })()
      ) : report === "genero" ? (
        (() => {
          const GENDER_ORDER = ["Mulher cis", "Homem cis", "Mulher trans", "Homem trans", "Não-binário", "Outro", "Não informado"];
          const GENDER_COLORS: Record<string, string> = {
            "Mulher cis": "#e11d74",
            "Homem cis": "#2563eb",
            "Mulher trans": "#db2777",
            "Homem trans": "#0ea5e9",
            "Não-binário": "#8b5cf6",
            "Outro": "#f59e0b",
            "Não informado": "#94a3b8",
          };
          const genderOf = (s: StudentRegistration) => (s.gender || "").trim() || "Não informado";

          const classesOfStudent = new Map<string, string[]>();
          for (const c of classes) {
            for (const sid of c.studentIds || []) {
              const list = classesOfStudent.get(sid) || [];
              list.push(c.name);
              classesOfStudent.set(sid, list);
            }
          }

          const inScope = (s: StudentRegistration) => {
            if (genderClassFilter === "todas") return classesOfStudent.has(s.id);
            const cls = classes.find((c) => c.id === genderClassFilter);
            return Boolean(cls?.studentIds?.includes(s.id));
          };
          const scoped = students.filter(inScope);

          const counts = new Map<string, number>();
          for (const s of scoped) counts.set(genderOf(s), (counts.get(genderOf(s)) || 0) + 1);
          const genderRows = [
            ...GENDER_ORDER.filter((g) => counts.has(g)),
            ...[...counts.keys()].filter((g) => !GENDER_ORDER.includes(g)).sort(),
          ].map((g) => ({ label: g, count: counts.get(g) || 0, color: GENDER_COLORS[g] || "#64748b" }));
          const total = scoped.length;

          const listed = scoped
            .filter((s) => genderFilter === "todos" || genderOf(s) === genderFilter)
            .sort((a, b) => a.fullName.localeCompare(b.fullName, "pt-BR"));

          const className = genderClassFilter === "todas"
            ? "Todas as turmas"
            : classes.find((c) => c.id === genderClassFilter)?.name || "";
          const genderLabel = genderFilter === "todos" ? "Todos os gêneros" : genderFilter;

          const printGenderReport = () => {
            const w = window.open("", "_blank");
            if (!w) return;
            const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
            const summary = genderRows
              .map((r) => `<tr><td>${esc(r.label)}</td><td class="n">${r.count}</td><td class="n">${total ? ((r.count / total) * 100).toFixed(1) : "0.0"}%</td></tr>`)
              .join("");
            const rows = listed
              .map((s, i) => `<tr><td class="n">${i + 1}</td><td>${esc(s.fullName)}</td><td>${esc(genderOf(s) === "Outro" && s.genderOther ? `Outro (${s.genderOther})` : genderOf(s))}</td><td>${esc((classesOfStudent.get(s.id) || []).join(", "))}</td></tr>`)
              .join("");
            w.document.write(`<html><head><title>Relatório de Gênero</title><style>
              body{font-family:Arial,sans-serif;font-size:11px;margin:22px;color:#111827}
              h1{font-size:16px;margin:0 0 2px} .meta{color:#4b5563;font-weight:700;margin-bottom:12px}
              table{width:100%;border-collapse:collapse;margin-bottom:16px}
              th,td{border:1px solid #d1d5db;padding:5px 7px;text-align:left}
              th{background:#f3f4f6;font-size:9px;text-transform:uppercase;letter-spacing:.06em}
              .n{text-align:right;width:60px}
            </style></head><body>
              <h1>RELATÓRIO DE GÊNERO</h1>
              <div class="meta">Projeto: ${esc(getReportProjectName())} • ${esc(className)} • ${total} aluno(s)</div>
              <table><thead><tr><th>Gênero</th><th class="n">Alunos</th><th class="n">%</th></tr></thead><tbody>${summary}</tbody></table>
              <div class="meta">Lista: ${esc(genderLabel)} — ${listed.length} aluno(s)</div>
              <table><thead><tr><th class="n">#</th><th>Nome</th><th>Gênero</th><th>Turma(s)</th></tr></thead><tbody>${rows}</tbody></table>
            </body></html>`);
            w.document.close();
            w.focus();
            setTimeout(() => w.print(), 200);
          };

          return (
            <div className="space-y-6">
              <div className="flex items-center justify-between flex-wrap gap-3">
                <Button
                  variant="ghost"
                  className="rounded-2xl w-fit px-4 font-black text-slate-600 hover:bg-slate-100"
                  onClick={() => setReport("home")}
                >
                  <ArrowLeft className="h-4 w-4 mr-2" /> Voltar
                </Button>
                <div className="flex items-center gap-2 flex-wrap">
                  <Select value={genderClassFilter} onValueChange={setGenderClassFilter}>
                    <SelectTrigger className="rounded-2xl h-11 min-w-[220px] bg-white border-slate-200 font-bold">
                      <SelectValue placeholder="Turma" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="todas">Todas as turmas</SelectItem>
                      {[...classes].sort((a, b) => a.name.localeCompare(b.name, "pt-BR")).map((c) => (
                        <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button
                    variant="outline"
                    className="rounded-2xl h-11 font-black gap-2"
                    disabled={!listed.length}
                    onClick={printGenderReport}
                  >
                    <Printer className="h-4 w-4" /> Imprimir
                  </Button>
                </div>
              </div>

              <Card className="border-none shadow-xl shadow-slate-200/40 bg-white rounded-[2.5rem] overflow-hidden">
                <div className="p-6 border-b border-slate-100 bg-slate-50/50">
                  <h2 className="text-lg font-black text-slate-800">Relatório de Gênero</h2>
                  <p className="text-sm text-slate-500 mt-0.5">
                    {className} · {total} aluno(s) matriculado(s)
                  </p>
                </div>
                <CardContent className="p-6 space-y-3">
                  {total === 0 ? (
                    <p className="text-sm font-bold text-slate-500 text-center py-8">Nenhum aluno matriculado.</p>
                  ) : (
                    genderRows.map((r) => {
                      const pct = total ? (r.count / total) * 100 : 0;
                      const active = genderFilter === r.label;
                      return (
                        <button
                          key={r.label}
                          type="button"
                          onClick={() => setGenderFilter(active ? "todos" : r.label)}
                          className={cn(
                            "w-full text-left rounded-2xl border px-4 py-3 transition-colors",
                            active ? "border-primary bg-primary/5" : "border-slate-100 hover:bg-slate-50",
                          )}
                        >
                          <div className="flex items-center justify-between gap-3">
                            <span className="text-sm font-black text-slate-800">{r.label}</span>
                            <span className="text-sm font-black text-slate-700 tabular-nums">
                              {r.count} <span className="text-slate-500 font-bold">({pct.toFixed(1)}%)</span>
                            </span>
                          </div>
                          <div className="mt-2 h-2 rounded-full bg-slate-100 overflow-hidden">
                            <div className="h-full rounded-full" style={{ width: `${pct}%`, background: r.color }} />
                          </div>
                        </button>
                      );
                    })
                  )}
                  <p className="text-xs font-bold text-slate-500">Clique num gênero para filtrar a lista abaixo.</p>
                </CardContent>
              </Card>

              <Card className="border-none shadow-xl shadow-slate-200/40 bg-white rounded-[2.5rem] overflow-hidden">
                <div className="p-6 border-b border-slate-100 bg-slate-50/50 flex items-center justify-between flex-wrap gap-3">
                  <div>
                    <h2 className="text-lg font-black text-slate-800">Alunos — {genderLabel}</h2>
                    <p className="text-sm text-slate-500 mt-0.5">{listed.length} aluno(s)</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {["todos", ...genderRows.map((r) => r.label)].map((g) => (
                      <button
                        key={g}
                        type="button"
                        onClick={() => setGenderFilter(g)}
                        className={cn(
                          "rounded-full px-3 py-1.5 text-xs font-black border transition-colors",
                          genderFilter === g
                            ? "bg-primary text-white border-primary"
                            : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50",
                        )}
                      >
                        {g === "todos" ? "Todos" : g}
                      </button>
                    ))}
                  </div>
                </div>
                <CardContent className="p-0">
                  {listed.length === 0 ? (
                    <p className="text-sm font-bold text-slate-500 text-center py-10">Nenhum aluno para este filtro.</p>
                  ) : (
                    <div className="divide-y divide-slate-50">
                      {listed.map((s, i) => (
                        <div key={s.id} className="px-6 py-3 flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-sm font-black text-slate-800 truncate">
                              <span className="text-slate-500 font-bold mr-2 tabular-nums">{i + 1}.</span>
                              {s.fullName}
                            </p>
                            <p className="text-xs font-bold text-slate-500 truncate">
                              {(classesOfStudent.get(s.id) || []).join(", ")}
                            </p>
                          </div>
                          <Badge
                            variant="outline"
                            className="rounded-full font-black shrink-0"
                            style={{ borderColor: GENDER_COLORS[genderOf(s)] || "#cbd5e1", color: GENDER_COLORS[genderOf(s)] || "#475569" }}
                          >
                            {genderOf(s) === "Outro" && s.genderOther ? `Outro (${s.genderOther})` : genderOf(s)}
                          </Badge>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          );
        })()
      ) : report === "prestacao-contas" ? (
        <div className="space-y-6">
          {/* Cabeçalho */}
          <div className="flex items-center justify-between flex-wrap gap-3">
            <Button
              variant="ghost"
              className="rounded-2xl w-fit px-4 font-black text-slate-600 hover:bg-slate-100"
              onClick={() => setReport("home")}
            >
              <ArrowLeft className="h-4 w-4 mr-2" /> Voltar
            </Button>
            <div className="flex items-center gap-2 flex-wrap">
              <Button
                variant="outline"
                size="sm"
                className="rounded-2xl font-bold gap-2 border-indigo-200 text-indigo-700 hover:bg-indigo-50"
                onClick={() => void saveReport()}
                disabled={pcSaving}
              >
                {pcSaving ? (
                  <span className="h-4 w-4 rounded-full border-2 border-indigo-400 border-t-transparent animate-spin inline-block" />
                ) : (
                  <Save className="h-4 w-4" />
                )}
                {pcLoadedId ? "Atualizar" : "Salvar"}
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="rounded-2xl font-bold gap-2 border-slate-200 text-slate-600 hover:bg-slate-100"
                onClick={() => setPcShowList((v) => !v)}
              >
                <FolderOpen className="h-4 w-4" /> Relatórios Salvos
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="rounded-2xl font-bold gap-2 border-slate-200 text-slate-600 hover:bg-slate-50"
                onClick={() =>
                  printPrestacaoContasReport({
                    projectName: getReportProjectName(),
                    title: pcTitle,
                    month: pcMonth,
                    text: pcText,
                    photos: pcPhotos,
                    signerName,
                    print: false,
                  })
                }
              >
                <Eye className="h-4 w-4" /> Visualizar
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="rounded-2xl font-bold gap-2 border-emerald-200 text-emerald-700 hover:bg-emerald-50"
                onClick={() =>
                  printPrestacaoContasReport({
                    projectName: getReportProjectName(),
                    title: pcTitle,
                    month: pcMonth,
                    text: pcText,
                    photos: pcPhotos,
                    signerName,
                    print: true,
                  })
                }
              >
                <FileDown className="h-4 w-4" /> Salvar PDF
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="rounded-2xl font-bold gap-2 border-amber-300 text-amber-800 hover:bg-amber-50"
                onClick={() =>
                  printPrestacaoContasReport({
                    projectName: getReportProjectName(),
                    title: pcTitle,
                    month: pcMonth,
                    text: pcText,
                    photos: pcPhotos,
                    signerName,
                    print: true,
                  })
                }
              >
                <Printer className="h-4 w-4" /> Imprimir
              </Button>
            </div>
          </div>

          {/* Lista de relatórios salvos */}
          {pcShowList && (
            <Card className="border border-slate-200 shadow-sm bg-white rounded-[2rem] overflow-hidden">
              <CardContent className="p-6">
                <div className="flex items-center gap-3 mb-4">
                  <div className="h-10 w-10 rounded-2xl bg-slate-50 text-slate-500 flex items-center justify-center border border-slate-100">
                    <FolderOpen className="h-5 w-5" />
                  </div>
                  <div>
                    <p className="text-xs font-black uppercase tracking-widest text-slate-500">Banco de Dados</p>
                    <p className="text-lg font-black text-slate-700">Relatórios Salvos</p>
                  </div>
                </div>
                {pcSavedReports.length === 0 ? (
                  <p className="text-sm text-slate-500 font-medium text-center py-6">Nenhum relatório salvo ainda.</p>
                ) : (
                  <div className="space-y-2">
                    {pcSavedReports.map((r) => (
                      <div
                        key={r.id}
                        className={`flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 ${pcLoadedId === r.id ? "border-indigo-200 bg-indigo-50/50" : "border-slate-100 bg-slate-50/50 hover:bg-slate-50"}`}
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-black text-slate-700 truncate">{r.title || "(sem título)"}</p>
                          <p className="text-xs font-medium text-slate-500 mt-0.5">
                            {r.month ? monthLabel(r.month) : "—"} &middot; Criado em {new Date(r.created_at).toLocaleDateString("pt-BR")}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <Button
                            variant="outline"
                            size="sm"
                            className="rounded-xl font-bold text-xs border-indigo-200 text-indigo-700 hover:bg-indigo-50 h-8 px-3"
                            onClick={() => loadReport(r)}
                          >
                            Carregar
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            className="rounded-xl font-bold text-xs border-rose-200 text-rose-600 hover:bg-rose-50 h-8 px-3"
                            onClick={async () => {
                              const ok = await confirmDialog({
                                title: "Excluir este relatório?",
                                description: `"${r.title || "(sem título)"}" será excluído. Esta ação não pode ser desfeita.`,
                                confirmText: "Excluir relatório",
                                destructive: true,
                              });
                              if (ok) void deleteReport(r.id);
                            }}
                          >
                            Excluir
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {/* Card principal */}
          <Card className="border-none shadow-xl shadow-slate-200/40 bg-white rounded-[2.5rem] overflow-hidden">
            <CardContent className="p-8">
              <div className="flex items-center gap-4 mb-8">
                <div className="h-14 w-14 rounded-3xl bg-amber-50 text-amber-700 flex items-center justify-center border border-amber-200">
                  <Receipt className="h-7 w-7" />
                </div>
                <div>
                  <p className="text-xs font-black uppercase tracking-widest text-slate-500">Relatório</p>
                  <p className="text-2xl font-black text-primary mt-0.5">Prestação de Contas de Objeto</p>
                  <p className="text-slate-500 font-medium mt-1">Preencha o título, descrição e adicione fotos.</p>
                </div>
              </div>

              <div className="space-y-6">
                {/* Título */}
                <div className="space-y-2">
                  <label className="text-xs font-black uppercase tracking-widest text-slate-500">
                    Título do Relatório
                  </label>
                  <input
                    type="text"
                    value={pcTitle}
                    onChange={(e) => setPcTitle(e.target.value)}
                    placeholder="Ex: Reforma da Sede — Março 2026"
                    className="w-full h-12 rounded-2xl border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-amber-300"
                  />
                </div>

                {/* Mês de referência */}
                <div className="space-y-2">
                  <label className="text-xs font-black uppercase tracking-widest text-slate-500">
                    Mês de Referência
                  </label>
                  <input
                    type="month"
                    value={pcMonth}
                    onChange={(e) => setPcMonth(e.target.value)}
                    className="h-12 rounded-2xl border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-amber-300"
                  />
                </div>

                {/* Texto/Descrição */}
                <div className="space-y-2">
                  <label className="text-xs font-black uppercase tracking-widest text-slate-500">
                    Descrição / Relato
                  </label>
                  <textarea
                    value={pcText}
                    onChange={(e) => setPcText(e.target.value)}
                    placeholder="Descreva os itens adquiridos, serviços executados ou ações realizadas..."
                    rows={6}
                    className="w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-amber-300 resize-none"
                  />
                </div>

                {/* Upload de fotos */}
                <div className="space-y-3">
                  <label className="text-xs font-black uppercase tracking-widest text-slate-500">
                    Fotos
                  </label>
                  <div>
                    <Button
                      variant="outline"
                      className="rounded-2xl font-bold gap-2 border-amber-200 text-amber-700 hover:bg-amber-50"
                      onClick={() => pcFileInputRef.current?.click()}
                      type="button"
                    >
                      <FileDown className="h-4 w-4" /> Adicionar Fotos
                    </Button>
                    <input
                      ref={pcFileInputRef}
                      type="file"
                      accept="image/*"
                      multiple
                      className="hidden"
                      onChange={async (e) => {
                        const files = Array.from(e.target.files || []);
                        const compressed = await Promise.all(files.map(compressImage));
                        setPcPhotos((prev) => [...prev, ...compressed]);
                        e.target.value = "";
                      }}
                    />
                  </div>

                  {pcPhotos.length > 0 && (
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                      {pcPhotos.map((photo, idx) => (
                        <div key={idx} className="relative group rounded-2xl overflow-hidden border border-slate-100 bg-slate-50">
                          <img
                            src={photo.dataUrl}
                            alt={photo.name}
                            className="w-full h-32 object-cover"
                          />
                          <div className="px-2 py-1 text-xs font-bold text-slate-500 truncate bg-white border-t border-slate-100">
                            {photo.name}
                          </div>
                          <button
                            type="button"
                            onClick={() => setPcPhotos((prev) => prev.filter((_, i) => i !== idx))}
                            className="absolute top-1.5 right-1.5 h-6 w-6 rounded-full bg-rose-600 text-white text-xs font-black flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                          >
                            ×
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      ) : (
        <div className="space-y-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <Button
              variant="ghost"
              className="rounded-2xl w-fit px-4 font-black text-slate-600 hover:bg-slate-100"
              onClick={() => setReport("home")}
            >
              <ArrowLeft className="h-4 w-4 mr-2" /> Voltar
            </Button>

            <div className="flex items-center gap-2">
              <Badge className="rounded-full bg-slate-900/5 text-slate-700 border-none font-black">Legenda:</Badge>
              <span className="text-xs font-black text-emerald-700">P</span>
              <span className="text-xs font-black text-amber-700">A</span>
              <span className="text-xs font-black text-rose-700">F</span>
              <span className="text-xs font-black text-sky-700">J</span>
              <span className="text-xs font-bold text-slate-500">(em branco = não estava na turma)</span>
            </div>
          </div>

          {filterTeacherName && (
            <div className="flex items-center gap-3 rounded-[1.5rem] border border-primary/20 bg-primary/5 px-5 py-3">
              <ClipboardCheck className="h-4 w-4 text-primary shrink-0" />
              <p className="text-sm font-black text-primary">
                Filtrando por professor: <span className="font-black">{filterTeacherName}</span>
              </p>
            </div>
          )}

          <Card className="border-none shadow-xl shadow-slate-200/40 bg-white rounded-[2.5rem] overflow-hidden">
            <div className="p-6 md:p-8 border-b border-slate-100 bg-slate-50/50">
              <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
                <div>
                  <p className="text-xs font-black uppercase tracking-widest text-slate-500">Relatório</p>
                  <p className="text-2xl font-black text-primary mt-1">Chamada</p>
                  <p className="text-slate-500 font-medium mt-1">
                    Primeiro você pode ver o resumo de todas as turmas. Se quiser, escolha uma turma específica.
                  </p>
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="space-y-2">
                    <p className="text-xs font-black uppercase tracking-widest text-slate-500">Turma</p>
                    <Popover>
                      <PopoverTrigger asChild>
                        <Button variant="outline" className="h-12 w-full rounded-2xl border-slate-200 bg-white justify-between text-left font-medium text-sm">
                          <span className="truncate">
                            {selectedClassIds.has(ALL)
                              ? "Todas as turmas"
                              : resolvedClassIds.length === 1
                                ? (classes.find(c => c.id === resolvedClassIds[0])?.name || "1 turma")
                                : `${resolvedClassIds.length} turmas`}
                          </span>
                          <ChevronDown className="h-4 w-4 shrink-0 opacity-50" />
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent className="w-64 p-2 max-h-72 overflow-y-auto" align="start">
                        <label className="flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-slate-50 cursor-pointer">
                          <Checkbox
                            checked={selectedClassIds.has(ALL)}
                            onCheckedChange={() => toggleClass(ALL)}
                          />
                          <span className="text-sm font-bold">Todas as turmas</span>
                        </label>
                        <div className="my-1 border-t border-slate-100" />
                        {classes.map((c) => {
                          const parent = c.parentClassId
                            ? classes.find((p) => p.id === c.parentClassId)
                            : null;
                          const label = parent ? `${parent.name} > ${c.name}` : c.name;
                          const isChecked = selectedClassIds.has(ALL) || selectedClassIds.has(c.id);
                          return (
                            <label key={c.id} className="flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-slate-50 cursor-pointer">
                              <Checkbox
                                checked={isChecked}
                                onCheckedChange={() => toggleClass(c.id)}
                              />
                              <span className="text-sm font-medium truncate">{label}</span>
                            </label>
                          );
                        })}
                      </PopoverContent>
                    </Popover>
                  </div>

                  <div className="space-y-2">
                    <p className="text-xs font-black uppercase tracking-widest text-slate-500">Mês</p>
                    <Select value={selectedMonthPart} onValueChange={(m) => setMonth(`${selectedYear}-${m}`)}>
                      <SelectTrigger className="h-12 rounded-2xl border-slate-200 bg-white">
                        <SelectValue placeholder="Mês" />
                      </SelectTrigger>
                      <SelectContent>
                        {monthOptions.map((m) => (
                          <SelectItem key={m.value} value={m.value}>
                            {m.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-2">
                    <p className="text-xs font-black uppercase tracking-widest text-slate-500">Ano</p>
                    <Select value={selectedYear} onValueChange={(y) => setMonth(`${y}-${selectedMonthPart}`)}>
                      <SelectTrigger className="h-12 rounded-2xl border-slate-200 bg-white">
                        <SelectValue placeholder="Ano" />
                      </SelectTrigger>
                      <SelectContent>
                        {yearOptions.map((y) => (
                          <SelectItem key={y} value={y}>
                            {y}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </div>

              <div className="mt-5 flex flex-wrap gap-3 items-center justify-between">
                <div className="flex items-center gap-2 text-slate-500">
                  <CalendarDays className="h-4 w-4" />
                  <span className="text-sm font-bold">{monthLabel(month)}</span>
                </div>

                <div className="flex flex-wrap gap-2">
                  <Badge className="rounded-full bg-primary/10 text-primary border border-primary/15 font-black">
                    <Users className="h-4 w-4 mr-2" />
                    {selectedClassIds.has(ALL) || resolvedClassIds.length > 1
                      ? `Alunos (geral nas turmas): ${totalStudentsInClasses}`
                      : `Alunos na turma: ${selectedClass?.studentIds?.length || 0}`}
                  </Badge>

                  {matrices.length > 1 && (
                    <Badge className="rounded-full bg-amber-50 text-amber-700 border border-amber-200 font-black">
                      <Layers className="h-4 w-4 mr-1" />
                      {matrices.length} turmas no documento
                    </Badge>
                  )}

                  <Button
                    variant="outline"
                    className="rounded-2xl gap-2 h-11 font-black border-slate-200"
                    onClick={() => {
                      if (matrices.length === 0) return;
                      if (matrices.length === 1) {
                        printAttendanceReport(matrices[0], false);
                      } else {
                        printMultiAttendanceReport(matrices, false);
                      }
                    }}
                    disabled={matrices.length === 0}
                  >
                    <Eye className="h-4 w-4" />
                    Visualizar
                  </Button>

                  <Button
                    variant="outline"
                    className="rounded-2xl gap-2 h-11 font-black border-slate-200"
                    onClick={() => {
                      if (matrices.length === 0) return;
                      if (matrices.length === 1) {
                        printAttendanceReport(matrices[0]);
                      } else {
                        printMultiAttendanceReport(matrices);
                      }
                    }}
                    disabled={matrices.length === 0}
                  >
                    <Printer className="h-4 w-4" />
                    Imprimir
                  </Button>

                  <Button
                    variant="outline"
                    className="rounded-2xl gap-2 h-11 font-black border-slate-200"
                    onClick={async () => {
                      if (matrices.length === 0) return;
                      try {
                        if (matrices.length === 1) {
                          await downloadAttendanceXls(matrices[0]);
                        } else {
                          await downloadMultiAttendanceXls(matrices);
                        }
                      } catch {
                        showError("Não foi possível gerar o XLS.");
                      }
                    }}
                    disabled={matrices.length === 0}
                  >
                    <FileSpreadsheet className="h-4 w-4" />
                    Gerar XLS
                  </Button>

                  <Button
                    className="rounded-2xl gap-2 h-11 font-black shadow-lg shadow-primary/20"
                    onClick={async () => {
                      if (matrices.length === 0) return;
                      try {
                        if (matrices.length === 1) {
                          await generateAttendancePdf(matrices[0]);
                        } else {
                          await generateMultiAttendancePdf(matrices);
                        }
                      } catch {
                        showError("Não foi possível gerar o PDF.");
                      }
                    }}
                    disabled={matrices.length === 0}
                  >
                    <FileDown className="h-4 w-4" />
                    Gerar PDF
                  </Button>
                </div>
              </div>
            </div>

            <div className="p-0">
              {matrices.length === 0 ? (
                <div className="p-10 text-center bg-white">
                  <ClipboardCheck className="h-12 w-12 text-slate-200 mx-auto mb-3" />
                  <p className="text-sm font-bold text-slate-500">Nenhuma chamada registrada neste mês para as turmas selecionadas.</p>
                  <p className="text-xs text-slate-500 mt-1">Crie chamadas na aba "Chamada" da turma.</p>
                </div>
              ) : !matrix ? (
                <div className="p-10 text-center bg-white">
                  <BarChart3 className="h-12 w-12 text-slate-200 mx-auto mb-3" />
                  <p className="text-sm font-bold text-slate-500">Selecione turma e mês.</p>
                </div>
              ) : matrix.dates.length === 0 ? (
                <div className="p-10 text-center bg-white">
                  <ClipboardCheck className="h-12 w-12 text-slate-200 mx-auto mb-3" />
                  <p className="text-sm font-bold text-slate-500">Nenhuma chamada registrada neste mês.</p>
                  <p className="text-xs text-slate-500 mt-1">Crie chamadas na aba "Chamada" da turma.</p>
                </div>
              ) : (
                <div className="p-6 md:p-8 space-y-6">
                  <div className="grid gap-4 md:grid-cols-3">
                    <Card className="border border-slate-100 rounded-[2rem] shadow-sm">
                      <div className="p-5">
                        <p className="text-xs font-black uppercase tracking-widest text-slate-500">Resumo</p>
                        <p className="text-xl font-black text-primary mt-1">{matrix.className}</p>
                        <div className="mt-4 space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="text-sm font-bold text-slate-600">Alunos no mês</span>
                            <span className="text-sm font-black text-slate-900">{matrix.students.length}</span>
                          </div>
                          <div className="flex items-center justify-between">
                            <span className="text-sm font-bold text-slate-600">Dias com chamada</span>
                            <span className="text-sm font-black text-slate-900">{matrix.dates.length}</span>
                          </div>
                          <div className="flex items-center justify-between">
                            <span className="text-sm font-bold text-slate-600">Mês</span>
                            <span className="text-sm font-black text-slate-900">{monthLabel(month)}</span>
                          </div>
                        </div>
                      </div>
                    </Card>

                    <Card className="border border-slate-100 rounded-[2rem] shadow-sm md:col-span-2">
                      <div className="p-5 flex items-center justify-between">
                        <div>
                          <p className="text-xs font-black uppercase tracking-widest text-slate-500">Legenda</p>
                          <div className="mt-2 flex flex-wrap gap-2">
                            {statusPill("presente")} <span className="text-xs font-bold self-center">Presente</span>
                            {statusPill("atrasado")} <span className="text-xs font-bold self-center">Atrasado</span>
                            {statusPill("falta")} <span className="text-xs font-bold self-center">Falta</span>
                            {statusPill("justificada")} <span className="text-xs font-bold self-center">Justificada</span>
                            <span className="text-xs font-bold text-slate-500 self-center">— = não estava na turma</span>
                          </div>
                        </div>
                        <NotebookPen className="h-6 w-6 text-slate-300 shrink-0" />
                      </div>
                    </Card>
                  </div>

                  <div>
                    <p className="text-xs font-black uppercase tracking-widest text-slate-500 mb-3">Pré-visualização</p>

                    {/* Mobile: cards por aluno */}
                    <div className="md:hidden space-y-2">
                      {matrix.students.map((st) => (
                        <div key={st.id} className="rounded-2xl border border-slate-100 p-3 bg-white">
                          <p className="font-bold text-slate-800 text-sm">{st.socialName || st.preferredName || st.fullName}</p>
                          {(st.socialName || st.preferredName) && (
                            <p className="text-xs text-slate-500 font-bold">{st.fullName}</p>
                          )}
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {matrix.dates.map((d) => {
                              const isMember = matrix.membershipByStudentByDate[st.id]?.[d];
                              if (!isMember) return null;
                              return (
                                <div key={d} className="flex flex-col items-center">
                                  <span className="text-xs text-slate-500 font-bold">{formatDateCol(d)}</span>
                                  {statusPill(matrix.statusByStudentByDate[st.id]?.[d])}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="hidden md:block overflow-x-auto rounded-2xl border border-slate-100">
                      <table className="min-w-full text-xs">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-100">
                            <th className="text-left px-4 py-3 font-black text-slate-500 uppercase tracking-wider whitespace-nowrap sticky left-0 bg-slate-50">Aluno</th>
                            {matrix.dates.map((d) => (
                              <th key={d} className="text-center px-3 py-3 font-black text-slate-500 uppercase tracking-wider whitespace-nowrap">
                                {formatDateCol(d)}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-50">
                          {matrix.students.map((st) => (
                            <tr key={st.id} className="hover:bg-slate-50/60 transition-colors">
                              <td className="px-4 py-3 sticky left-0 bg-white hover:bg-slate-50/60">
                                <p className="font-bold text-slate-800 whitespace-nowrap">{st.socialName || st.preferredName || st.fullName}</p>
                                {(st.socialName || st.preferredName) && (
                                  <p className="text-xs text-slate-500 font-bold whitespace-nowrap">{st.fullName}</p>
                                )}
                              </td>
                              {matrix.dates.map((d) => {
                                const isMember = matrix.membershipByStudentByDate[st.id]?.[d];
                                if (!isMember) return <td key={d} className="text-center px-3 py-3 text-slate-300 font-bold">—</td>;
                                return (
                                  <td key={d} className="text-center px-3 py-2">
                                    {statusPill(matrix.statusByStudentByDate[st.id]?.[d])}
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}