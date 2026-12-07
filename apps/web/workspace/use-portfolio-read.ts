"use client";

import { useEffect, useState } from "react";
import { ApiError, localizedError } from "../shared/api/client";
import { useActivePortfolio } from "./active-portfolio";

export function usePortfolioRead<T>(portfolioId: string, read: (portfolioId: string) => Promise<T>) {
  const { copy, expireSession, readRevision, requestScope, setError } = useActivePortfolio();
  const [result, setResult] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    let active = true;
    const scope = requestScope();
    setLoading(true);
    void read(portfolioId).then((value) => {
      if (active && scope.isCurrent()) setResult(value);
    }).catch((error: unknown) => {
      if (!active || !scope.isCurrent()) return;
      if (error instanceof ApiError && error.status === 401) expireSession();
      const message = localizedError(error, copy);
      setError(message, () => {
        setError("");
        setRetryCount((count) => count + 1);
      });
    }).finally(() => {
      if (active && scope.isCurrent()) setLoading(false);
    });

    return () => { active = false; };
  }, [copy, expireSession, portfolioId, read, readRevision, requestScope, retryCount, setError]);

  return { result, loading };
}
