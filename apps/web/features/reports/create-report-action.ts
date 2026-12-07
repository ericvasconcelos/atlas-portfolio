"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { ApiError, localizedError } from "../../shared/api/client";
import { portfolioPath } from "../../shared/routes/portfolios";
import { useActivePortfolio } from "../../workspace/active-portfolio";
import { rememberLatestJob } from "../../workspace/job-recovery";
import { submitReport } from "./api";

// The simulation result and expired-report screen both create reports from a completed simulation.
export function useReportSubmission(portfolioId: string) {
  const router = useRouter();
  const { copy, csrf, expireSession, requestScope, setError, setNotice } = useActivePortfolio();
  const [submitting, setSubmitting] = useState(false);
  const pending = useRef(false);

  async function createReport(simulationJobId: string) {
    if (pending.current) return;

    const scope = requestScope();
    pending.current = true;
    setSubmitting(true);
    setError("");
    setNotice("");
    try {
      const job = await submitReport(portfolioId, simulationJobId, csrf);
      if (scope.isSessionCurrent()) rememberLatestJob(portfolioId, "report", job.id);
      if (!scope.isCurrent()) return;
      setNotice(copy.reportAccepted);
      router.push(`${portfolioPath(portfolioId, "reports")}/${encodeURIComponent(job.id)}`);
    } catch (reason) {
      if (!scope.isCurrent()) return;
      if (reason instanceof ApiError && reason.status === 401) expireSession();
      setError(localizedError(reason, copy));
    } finally {
      pending.current = false;
      setSubmitting(false);
    }
  }

  return { createReport, submitting };
}
