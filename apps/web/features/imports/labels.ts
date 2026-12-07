import type { Messages } from "../../shared/i18n/config";

type Copy = Messages["app"];

const statuses: Record<string, keyof Copy> = {
  preview: "statusPreview",
  queued: "statusQueued",
  processing: "statusProcessing",
  completed: "statusCompleted",
  partial: "statusPartial",
  failed: "statusFailed",
  accepted: "acceptedRows",
  rejected: "rejectedRows",
  pending: "pendingRows",
};

const entryKinds: Record<string, keyof Copy> = {
  deposit: "deposit",
  purchase: "purchase",
  sale: "sale",
  fee: "fee",
};

export function importStatus(status: string, copy: Copy) {
  return Object.hasOwn(statuses, status) ? copy[statuses[status]] : status;
}

export function importEntryKind(kind: string, copy: Copy) {
  return Object.hasOwn(entryKinds, kind) ? copy[entryKinds[kind]] : kind;
}
