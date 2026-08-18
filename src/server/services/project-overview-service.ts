import "server-only";

import { Prisma, ProjectActivityType } from "@prisma/client";
import { db } from "@/lib/db";

export type ProjectSummaryField =
  | "startDate"
  | "expectedEndDate"
  | "totalProjectValue"
  | "totalProjectInvoices"
  | "totalCollectedValue";
//actualProgress ← AUTO-CALCULATED
//remainingUnbilledValue ← AUTO-CALCULATE
//baselineProgress ← AUTO-CALCULATE

function calculateBaselineProgress(
  startDate: Date | null,
  expectedEndDate: Date | null
): Prisma.Decimal {
  if (!startDate || !expectedEndDate) {
    return new Prisma.Decimal(0);
  }

  const now = new Date();
  const start = new Date(startDate);
  const end = new Date(expectedEndDate);

  if (now < start) {
    return new Prisma.Decimal(0);
  }

  if (now > end) {
    return new Prisma.Decimal(100);
  }

  const totalDays = (end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24);
  const daysElapsed = (now.getTime() - start.getTime()) / (1000 * 60 * 60 * 24);

  if (totalDays <= 0) {
    return new Prisma.Decimal(0);
  }

  const progress = (daysElapsed / totalDays) * 100;
  return new Prisma.Decimal(Math.min(progress, 100));
}

const summarySingletonKey = "ACTIVE";

const defaultSummary = {
  singletonKey: summarySingletonKey,
  startDate: new Date("2026-01-01T00:00:00.000Z"),
  expectedEndDate: new Date("2026-12-31T00:00:00.000Z"),
  baselineProgress: new Prisma.Decimal(35),
  actualProgress: new Prisma.Decimal(28),
  totalProjectValue: new Prisma.Decimal(0),
  totalProjectInvoices: new Prisma.Decimal(0),
  totalCollectedValue: new Prisma.Decimal(0),
  remainingUnbilledValue: new Prisma.Decimal(0),
};

export async function getProjectSummary() {
  const summary = await db.projectSummary.upsert({
    where: { singletonKey: summarySingletonKey },
    create: defaultSummary,
    update: {},
  });

  const baselineProgress = calculateBaselineProgress(
    summary.startDate,
    summary.expectedEndDate
  );


  const seatTotals = await db.courseRun.aggregate({
    _sum: {
      plannedSeats: true,
      confirmedSeats: true,
    },
  });

  const totalCommitted = seatTotals._sum.plannedSeats ?? 0;
  const totalDelivered = seatTotals._sum.confirmedSeats ?? 0;

  const actualProgress = totalCommitted > 0
    ? new Prisma.Decimal((totalDelivered / totalCommitted) * 100)
    : new Prisma.Decimal(0);


  const remainingUnbilledValue = summary.totalProjectValue
    .minus(summary.totalProjectInvoices);


  return {
    ...summary,
    baselineProgress,        // ← AUTO-CALCULATED
    actualProgress,          // ← AUTO-CALCULATED
    remainingUnbilledValue,  // ← AUTO-CALCULATED
  };
}
export async function recalculateRemainingUnbilledValue() {
  const summary = await db.projectSummary.findUnique({
    where: { singletonKey: summarySingletonKey },
  });

  if (!summary) {
    throw new Error("Project summary not found");
  }

  const remainingUnbilledValue = summary.totalProjectValue
    .minus(summary.totalProjectInvoices);

  await db.projectSummary.update({
    where: { singletonKey: summarySingletonKey },
    data: {
      remainingUnbilledValue,
    },
  });

  return remainingUnbilledValue;
}

export async function getProjectDetails() {
  const [summary, activities, risks, issues] = await Promise.all([
    getProjectSummary(),
    db.projectActivity.findMany({
      orderBy: [{ type: "asc" }, { createdAt: "asc" }],
    }),
    db.projectRisk.findMany({
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
    }),
    db.projectIssue.findMany({
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
    }),
  ]);

  return { summary, activities, risks, issues };
}

export async function updateProjectSummaryField(input: {
  field: ProjectSummaryField;
  value: string | Date | Prisma.Decimal;
}) {
  await getProjectSummary();

  const result = await db.projectSummary.update({
    where: { singletonKey: summarySingletonKey },
    data: {
      [input.field]: input.value,
    },
  });

  if (input.field === "totalProjectValue" || input.field === "totalProjectInvoices") {
    await recalculateRemainingUnbilledValue();
  }

  return result;
}

export async function createActivity(input: {
  type: ProjectActivityType;
  text: string;
}) {
  return db.projectActivity.create({
    data: input,
  });
}

export async function updateActivity(input: {
  id: string;
  type: ProjectActivityType;
  text: string;
}) {
  return db.projectActivity.update({
    where: { id: input.id },
    data: {
      type: input.type,
      text: input.text,
    },
  });
}

export async function deleteActivity(id: string) {
  return db.projectActivity.delete({
    where: { id },
  });
}

export type RiskInput = {
  description: string;
  date: Date | null;
  impact: string;
  probability: string;
  owner: string;
  responsePlan: string;
  status: string;
  closureDate: Date | null;
};

export async function createRisk(input: RiskInput) {
  return db.projectRisk.create({
    data: input,
  });
}

export async function updateRisk(id: string, input: RiskInput) {
  return db.projectRisk.update({
    where: { id },
    data: input,
  });
}

export async function deleteRisk(id: string) {
  return db.projectRisk.delete({
    where: { id },
  });
}

export type IssueInput = {
  description: string;
  date: Date | null;
  owner: string;
  responsePlan: string;
  status: string;
  closureDate: Date | null;
};

export async function createIssue(input: IssueInput) {
  return db.projectIssue.create({
    data: input,
  });
}

export async function updateIssue(id: string, input: IssueInput) {
  return db.projectIssue.update({
    where: { id },
    data: input,
  });
}

export async function deleteIssue(id: string) {
  return db.projectIssue.delete({
    where: { id },
  });
}
