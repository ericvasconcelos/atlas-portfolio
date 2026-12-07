import type { Messages } from "./config";

type Copy = Messages["app"];

const entryKinds: Record<string, keyof Copy> = {
  deposit: "deposit",
  purchase: "purchase",
  sale: "sale",
  fee: "fee",
};

export function entryKindLabel(kind: string, copy: Copy) {
  return Object.hasOwn(entryKinds, kind) ? copy[entryKinds[kind]] : kind;
}
