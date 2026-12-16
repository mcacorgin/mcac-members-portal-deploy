import type { ErrorCode } from "@/lib/contracts/result";

// Shared types between the SHARE-01 composer (client) and its server actions.

export type ShareFormState =
  | { status: "idle" }
  | {
      status: "error";
      code: ErrorCode;
      message: string;
      fieldErrors?: Record<string, string[]>;
    };

export const SHARE_IDLE: ShareFormState = { status: "idle" };

export type MemberOption = {
  id: string;
  name: string;
  detail: string;
};
