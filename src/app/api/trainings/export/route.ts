import { NextRequest, NextResponse } from "next/server";
import * as XLSX from "xlsx";
import { isAuthenticated } from "@/lib/auth";
import { getLocale, t } from "@/lib/locale";
import { db } from "@/lib/db";
import {
  deriveTrainingDisplayStatus,
} from "@/lib/training-status";
import { CourseRunStatus, Prisma, TrainingCity } from "@prisma/client";

function normalize(value: string | null) {
  return value?.trim() || "";
}

export async function GET(request: NextRequest) {
  if (!(await isAuthenticated())) {
    return NextResponse.redirect(new URL("/login", request.url), 303);
  }

  const locale = await getLocale();
  const labels = t(locale);
  const numberLocale = locale === "ar" ? "ar-SA" : "en-US";

  const search = normalize(request.nextUrl.searchParams.get("q"));
  const packageCode = normalize(request.nextUrl.searchParams.get("package"));
  const courseId = normalize(request.nextUrl.searchParams.get("course"));
  const poId = normalize(request.nextUrl.searchParams.get("po"));
  const cityFilter = normalize(request.nextUrl.searchParams.get("city")) as TrainingCity | "";
  const statusFilter = normalize(request.nextUrl.searchParams.get("status")) as CourseRunStatus | "";
  const searchKey = search.toLowerCase();

  const whereClause: Prisma.CourseRunWhereInput = {
    courseId: courseId || undefined,
    projectScopeId: poId || undefined,
    city: cityFilter || undefined,
    course: packageCode
      ? { package: { code: packageCode } }
      : undefined,
    OR: search
      ? [
          { runCode: { contains: search, mode: "insensitive" } },
          { course: { nameAr: { contains: search, mode: "insensitive" } } },
          { course: { nameEn: { contains: search, mode: "insensitive" } } },
          { provider: { nameAr: { contains: search, mode: "insensitive" } } },
          { provider: { nameEn: { contains: search, mode: "insensitive" } } },
        ]
      : undefined,
  };

  const courseRuns = await db.courseRun.findMany({
    where: whereClause,
    include: {
      course: {
        include: {
          package: {
            select: { code: true, nameAr: true, nameEn: true },
          },
        },
      },
      projectScope: true,
      projectScopeCourse: {
        include: { course: true },
      },
      _count: {
        select: { sessions: true, trainingEvaluations: true },
      },
    },
    orderBy: [{ startDate: "asc" }, { createdAt: "desc" }],
  });

  const filteredRuns = statusFilter
    ? courseRuns.filter((run) => {
        const displayStatus = deriveTrainingDisplayStatus({
          status: run.status,
          plannedSeats: run.plannedSeats,
          confirmedSeats: run.confirmedSeats,
          trainingEvaluationCount: run._count.trainingEvaluations,
        });
        return displayStatus === statusFilter;
      })
    : courseRuns;

  const headers = [
    labels.courseRuns.runCode,
    labels.courseRuns.courseName,
    labels.courseRuns.seats,
    labels.projectScopes.actualSeats,
    labels.courseRuns.utilizationPct,
    labels.courseRuns.city,
    labels.courseRuns.daysHeld,
    labels.courseRuns.status,
  ];

  const bodyRows = filteredRuns.map((run) => {
    const courseLabel =
      locale === "ar"
        ? run.course.nameAr || run.course.nameEn || run.course.courseCode
        : run.course.nameEn || run.course.nameAr || run.course.courseCode;
    const locationLabel = run.city
      ? labels.courseRuns.trainingCities[
          run.city as keyof typeof labels.courseRuns.trainingCities
        ]
      : "-";
    const displayStatus = deriveTrainingDisplayStatus({
      status: run.status,
      plannedSeats: run.plannedSeats,
      confirmedSeats: run.confirmedSeats,
      trainingEvaluationCount: run._count.trainingEvaluations,
    });
    const statusLabel = labels.courseRunStatuses[
      displayStatus as keyof typeof labels.courseRunStatuses
    ];
    const estimatedSeats = run.plannedSeats ?? "-";
    const actualSeats = run.confirmedSeats;
    const utilization =
      run.plannedSeats && run.plannedSeats > 0
        ? (run.confirmedSeats / run.plannedSeats) * 100
        : null;
    const daysHeld = run.daysHeld ?? run._count.sessions;

    return [
      run.runCode,
      courseLabel,
      estimatedSeats,
      actualSeats,
      utilization !== null
        ? `${new Intl.NumberFormat(numberLocale, { maximumFractionDigits: 1 }).format(utilization)}%`
        : "-",
      locationLabel,
      daysHeld,
      statusLabel,
    ];
  });

  const workbook = XLSX.utils.book_new();
  const worksheet = XLSX.utils.aoa_to_sheet([headers, ...bodyRows]);
  worksheet["!cols"] = [
    { wch: 16 }, // Training Code
    { wch: 30 }, // Course
    { wch: 16 }, // Estimated Seats
    { wch: 14 }, // Actual Seats
    { wch: 16 }, // Utilization %
    { wch: 18 }, // City
    { wch: 14 }, // Days Held
    { wch: 18 }, // Status
  ];
  XLSX.utils.book_append_sheet(workbook, worksheet, "Trainings");

  const body = new Uint8Array(XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }));
  const fileName = locale === "ar" ? "التدريبات" : "trainings";

  return new Response(body, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(`${fileName}-${new Date().toISOString().slice(0, 10)}.xlsx`)}`,
      "Cache-Control": "no-store",
    },
  });
}