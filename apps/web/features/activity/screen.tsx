"use client";
import styles from "./feature.module.css";
import { Label } from "@/shared/ui/label";
import { Button } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";
import { Input } from "@/shared/ui/input";
import { NativeSelect } from "@/shared/ui/native-select";
import { Table } from "@/shared/ui/table";

import { type FormEvent, useEffect, useRef, useState } from "react";
import { ApiError, localizedError } from "../../shared/api/client";
import { entryKindLabel } from "../../shared/i18n/labels";
import { useActivePortfolio } from "../../workspace/active-portfolio";
import { usePortfolioRead } from "../../workspace/use-portfolio-read";
import { type CreateEntry, listEntries, recordEntry } from "./api";

type EntryKind = CreateEntry["kind"];
type EntryField = "amount" | "instrument" | "quantity" | "unit_price" | "fees";

const entryFieldIds: Record<EntryField, string> = {
  amount: "entry-amount",
  instrument: "entry-instrument",
  quantity: "entry-quantity",
  unit_price: "entry-price",
  fees: "entry-fees",
};

function entryErrorFields(error: unknown): EntryField[] {
  if (!(error instanceof ApiError)) return [];
  const message = error.message.toLowerCase();
  if (message.includes("trades require a positive quantity")) return ["instrument", "quantity", "unit_price"];

  const fields = new Set<EntryField>();
  if (message.includes("amount")) fields.add("amount");
  if (message.includes("instrument")) fields.add("instrument");
  if (message.includes("quantity")) fields.add("quantity");
  if (message.includes("unit_price") || message.includes("price")) fields.add("unit_price");
  if (message.includes("fee")) fields.add("fees");
  return [...fields];
}

export function ActivityScreen({ portfolioId }: { portfolioId: string }) {
  const { portfolio, csrf, assets, copy, dateLabel, moneyLabel, setError, setNotice, expireSession, requestScope, refreshPortfolio } = useActivePortfolio();
  const { result, loading } = usePortfolioRead(portfolioId, listEntries);
  const entries = result?.items ?? [];
  const [entryKind, setEntryKind] = useState<EntryKind>("deposit");
  const [entryPending, setEntryPending] = useState(false);
  const [entryFieldErrors, setEntryFieldErrors] = useState<Partial<Record<EntryField, string>>>({});
  const inFlight = useRef(false);

  useEffect(() => {
    let frame: number | undefined;
    const focusEntry = () => {
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      const entry = document.getElementById(window.location.hash.slice(1));
      if (!entry) return;
      frame = window.requestAnimationFrame(() => {
        if (!entry.isConnected) return;
        entry.focus({ preventScroll: true });
        entry.scrollIntoView({ block: "center" });
      });
    };

    focusEntry();
    window.addEventListener("hashchange", focusEntry);
    return () => {
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      window.removeEventListener("hashchange", focusEntry);
    };
  }, [result]);

  async function createEntry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (portfolio.id !== portfolioId || inFlight.current) return;

    const scope = requestScope();
    const form = event.currentTarget;
    const data = new FormData(form);
    const kind = String(data.get("kind")) as EntryKind;
    const body: CreateEntry = { kind, currency: portfolio.base_currency, fees: String(data.get("fees") || "0") };
    if (kind === "deposit" || kind === "fee") {
      body.amount = String(data.get("amount"));
    } else {
      body.instrument = String(data.get("instrument"));
      body.quantity = String(data.get("quantity"));
      body.unit_price = String(data.get("unit_price"));
    }

    inFlight.current = true;
    setEntryPending(true);
    setError("");
    setNotice("");
    setEntryFieldErrors({});
    try {
      await recordEntry(portfolioId, csrf, body);
      if (scope.isCurrent()) {
        form.reset();
        setEntryKind("deposit");
        setNotice(copy.success);
      }
      if (scope.isSessionCurrent()) await refreshPortfolio(portfolioId, { list: true });
    } catch (reason) {
      if (!scope.isCurrent()) return;
      if (reason instanceof ApiError && reason.status === 401) expireSession();
      setError(localizedError(reason, copy));
      const fields = entryErrorFields(reason);
      const nextErrors = Object.fromEntries(fields.map((field) => [field, copy.fieldError])) as Partial<Record<EntryField, string>>;
      setEntryFieldErrors(nextErrors);
      const focusOrder: EntryField[] = kind === "deposit" || kind === "fee"
        ? ["amount", "fees"]
        : ["instrument", "quantity", "unit_price", "fees"];
      const firstInvalidField = focusOrder.find((field) => nextErrors[field]);
      if (firstInvalidField) {
        window.requestAnimationFrame(() => {
          if (scope.isCurrent()) document.getElementById(entryFieldIds[firstInvalidField])?.focus();
        });
      }
    } finally {
      inFlight.current = false;
      setEntryPending(false);
    }
  }

  return (
    <>
          <Card as="article" className={`panel entry-panel ${styles.scope}`}>
            <h1 id="activity-heading" tabIndex={-1}>{copy.activity}</h1>
            <div id="transaction-form" tabIndex={-1}>
              <h2 id="entry-heading">{copy.recordTransaction}</h2>
              <p id="entry-kind-help" className="supporting-copy">{copy.depositHelp} {copy.tradeHelp}</p>
            </div>
            <form className="stack-form" aria-labelledby="entry-heading" onSubmit={createEntry}>
              <Label htmlFor="entry-kind">{copy.entryType}</Label>
              <NativeSelect id="entry-kind" name="kind" value={entryKind} aria-describedby="entry-kind-help" onChange={(event) => {
                setEntryKind(event.target.value as EntryKind);
                setEntryFieldErrors({});
                setError("");
              }}>
                <option value="deposit">{copy.deposit}</option>
                <option value="purchase">{copy.purchase}</option>
                <option value="sale">{copy.sale}</option>
                <option value="fee">{copy.fee}</option>
              </NativeSelect>
              {(entryKind === "deposit" || entryKind === "fee") && <>
                <Label htmlFor="entry-amount">{copy.amount}</Label>
                <Input id="entry-amount" name="amount" type="number" min="0" step="any" inputMode="decimal" placeholder={copy.amountPlaceholder} required aria-invalid={entryFieldErrors.amount ? true : undefined} aria-describedby={entryFieldErrors.amount ? "entry-amount-error" : undefined} onChange={() => {
                  setEntryFieldErrors((current) => ({ ...current, amount: undefined }));
                  setError("");
                }} />
                {entryFieldErrors.amount && <span id="entry-amount-error" className="field-error">{entryFieldErrors.amount}</span>}
              </>}
              {(entryKind === "purchase" || entryKind === "sale") && <>
                <Label htmlFor="entry-instrument">{copy.instrument}</Label>
                <NativeSelect id="entry-instrument" name="instrument" defaultValue={assets[0]?.symbol ?? ""} required aria-invalid={entryFieldErrors.instrument ? true : undefined} aria-describedby={entryFieldErrors.instrument ? "entry-instrument-error" : assets.length === 0 ? "entry-instrument-help" : undefined} onChange={() => {
                  setEntryFieldErrors((current) => ({ ...current, instrument: undefined }));
                  setError("");
                }}>
                  {assets.length === 0 && <option value="" disabled>{copy.noAssetsAvailable}</option>}
                  {assets.map((asset) => <option key={asset.symbol} value={asset.symbol}>{asset.symbol} · {asset.name}</option>)}
                </NativeSelect>
                {assets.length === 0 && <span id="entry-instrument-help" className="field-help">{copy.noAssetsAvailable}</span>}
                {entryFieldErrors.instrument && <span id="entry-instrument-error" className="field-error">{entryFieldErrors.instrument}</span>}
                <div className="form-two-column">
                  <div>
                    <Label htmlFor="entry-quantity">{copy.quantity}</Label>
                    <Input id="entry-quantity" name="quantity" type="number" min="0" step="any" inputMode="decimal" placeholder={copy.quantityPlaceholder} required aria-invalid={entryFieldErrors.quantity ? true : undefined} aria-describedby={entryFieldErrors.quantity ? "entry-quantity-error" : undefined} onChange={() => {
                      setEntryFieldErrors((current) => ({ ...current, quantity: undefined }));
                      setError("");
                    }} />
                    {entryFieldErrors.quantity && <span id="entry-quantity-error" className="field-error">{entryFieldErrors.quantity}</span>}
                  </div>
                  <div>
                    <Label htmlFor="entry-price">{copy.unitPrice}</Label>
                    <Input id="entry-price" name="unit_price" type="number" min="0" step="any" inputMode="decimal" placeholder={copy.pricePlaceholder} required aria-invalid={entryFieldErrors.unit_price ? true : undefined} aria-describedby={entryFieldErrors.unit_price ? "entry-price-error" : undefined} onChange={() => {
                      setEntryFieldErrors((current) => ({ ...current, unit_price: undefined }));
                      setError("");
                    }} />
                    {entryFieldErrors.unit_price && <span id="entry-price-error" className="field-error">{entryFieldErrors.unit_price}</span>}
                  </div>
                </div>
              </>}
              <Label htmlFor="entry-fees">{copy.fees}</Label>
              <Input id="entry-fees" name="fees" type="number" min="0" step="any" inputMode="decimal" defaultValue="0" aria-invalid={entryFieldErrors.fees ? true : undefined} aria-describedby={entryFieldErrors.fees ? "entry-fees-error" : undefined} onChange={() => {
                setEntryFieldErrors((current) => ({ ...current, fees: undefined }));
                setError("");
              }} />
              {entryFieldErrors.fees && <span id="entry-fees-error" className="field-error">{entryFieldErrors.fees}</span>}
              <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">{entryPending ? copy.savingEntry : ""}</p>
              <Button type="submit" disabled={entryPending || loading}>{entryPending ? copy.savingEntry : copy.save}</Button>
            </form>
          </Card>

          <Card as="article" className="panel history-panel">
            <h2 id="activity-table-heading">{copy.completeActivity}</h2>
            <div className="table-scroll" role="region" aria-label={copy.completeActivity} tabIndex={0}>
              <Table aria-labelledby="activity-table-heading">
                <thead><tr><th scope="col">{copy.effectiveDate}</th><th scope="col">{copy.entryType}</th><th scope="col">{copy.instrument}</th><th scope="col">{copy.quantity}</th><th scope="col">{copy.cashMovement}</th><th scope="col">{copy.fees}</th><th scope="col">{copy.realizedResult}</th><th scope="col">{copy.source}</th></tr></thead>
                <tbody>
                  {entries.length === 0 && <tr><td colSpan={8}>{copy.noActivity}</td></tr>}
                  {entries.map((entry) => <tr id={`entry-${entry.id}`} key={entry.id} tabIndex={-1}>
                    <td>{dateLabel(entry.effective_at)}</td>
                    <td>{entryKindLabel(entry.kind, copy)}</td>
                    <td>{entry.instrument ?? "—"}</td>
                    <td>{entry.quantity ?? "—"}</td>
                    <td>{moneyLabel(entry.cash_delta, entry.currency)}</td>
                    <td>{moneyLabel(entry.fees, entry.currency)}</td>
                    <td>{entry.kind === "sale" ? moneyLabel(entry.realized_pnl, entry.currency) : "—"}</td>
                    <td>{entry.source}</td>
                  </tr>)}
                </tbody>
              </Table>
            </div>
          </Card>
        </>
  );
}
