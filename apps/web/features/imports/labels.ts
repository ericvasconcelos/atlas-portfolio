import type { Messages } from "../../shared/i18n/config";
import { entryKindLabel } from "../../shared/i18n/labels";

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

export function importStatus(status: string, copy: Copy) {
  return Object.hasOwn(statuses, status) ? copy[statuses[status]] : status;
}

export function importEntryKind(kind: string, copy: Copy) {
  return entryKindLabel(kind, copy);
}
