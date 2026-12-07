export function rememberLatestJob(portfolioId: string, kind: "simulation" | "report", jobId: string) {
  try {
    window.sessionStorage.setItem(`atlas:portfolio:${portfolioId}:latest-${kind}`, jobId);
  } catch {
    // The job URL remains available when browser storage is unavailable.
  }
}

export function latestJobFromSession(portfolioId: string, kind: "simulation" | "report") {
  try {
    return window.sessionStorage.getItem(`atlas:portfolio:${portfolioId}:latest-${kind}`) ?? "";
  } catch {
    return "";
  }
}
