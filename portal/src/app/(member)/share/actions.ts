"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireViewer } from "@/lib/auth";
import { memberAccessError } from "@/lib/authz";
import { createPost } from "@/lib/posts/mutations";
import { POST_TYPE_NAMES, type PostTypeName } from "@/lib/posts/types";
import { mandateOpportunityMetadataFromForm } from "@/lib/posts/opportunity";
import { attachmentFiles } from "@/lib/attachments/limits";
import { searchMentionableMembers } from "@/lib/posts/queries";
import { ok, err, type ActionResult } from "@/lib/contracts/result";
import type { MemberOption, ShareFormState } from "./form-state";
import { scheduleOutboxDelivery } from "@/lib/notifications/delivery";

// SHARE-01 server actions. The posts kernel re-authorizes everything; this
// file adapts FormData to CreatePostInput. createPost stores the files and
// publishes the post together, or does neither.

function text(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value.trim() : "";
}

function buildMetadata(
  type: PostTypeName,
  formData: FormData,
): { metadata: Record<string, unknown> } | { error: ShareFormState } {
  switch (type) {
    case "opportunity":
      return {
        metadata: mandateOpportunityMetadataFromForm(formData),
      };
    case "job": {
      const industry = text(formData, "industry");
      return {
        metadata: {
          location: text(formData, "location"),
          ...(industry ? { industry } : {}),
        },
      };
    }
    case "knowledge": {
      const category = text(formData, "category");
      return { metadata: category ? { category } : {} };
    }
    case "event": {
      const raw = text(formData, "startsAt");
      const parsed = raw ? new Date(raw) : null;
      if (!parsed || Number.isNaN(parsed.getTime())) {
        return {
          error: {
            status: "error",
            code: "validation",
            message: "Check the highlighted fields.",
            fieldErrors: {
              "metadata.startsAt": ["Enter the event date and time."],
            },
          },
        };
      }
      return {
        metadata: {
          startsAt: parsed.toISOString(),
          location: text(formData, "location"),
          mode: text(formData, "mode"),
        },
      };
    }
  }
}

export async function publishShareAction(
  _prev: ShareFormState,
  formData: FormData,
): Promise<ShareFormState> {
  const viewer = await requireViewer();
  const denied = memberAccessError(viewer);
  if (denied) {
    return {
      status: "error",
      code: denied,
      message: "You cannot publish posts.",
    };
  }

  const typeRaw = text(formData, "type");
  if (!POST_TYPE_NAMES.includes(typeRaw as PostTypeName)) {
    return {
      status: "error",
      code: "validation",
      message: "Choose what you are sharing first.",
      fieldErrors: { type: ["Choose a post type."] },
    };
  }
  const type = typeRaw as PostTypeName;

  const built = buildMetadata(type, formData);
  if ("error" in built) return built.error;

  const taggedUserIds = formData
    .getAll("taggedUserIds")
    .filter((v): v is string => typeof v === "string" && v.length > 0)
    .slice(0, 20);

  const created = await createPost(
    viewer,
    {
      type,
      title: text(formData, "title"),
      body: text(formData, "body"),
      metadata: built.metadata,
      taggedUserIds,
    },
    scheduleOutboxDelivery,
    attachmentFiles(formData),
  );
  if (!created.ok) {
    return {
      status: "error",
      code: created.code,
      message: created.message,
      fieldErrors: created.fieldErrors,
    };
  }
  revalidatePath("/home");
  redirect(`/posts/${created.data.id}`);
}

export async function searchMembersAction(
  q: string,
): Promise<ActionResult<MemberOption[]>> {
  const viewer = await requireViewer();
  const term = q.trim();
  if (!term) return ok([]);

  const result = await searchMentionableMembers(viewer, term);
  if (!result.ok) return err(result.code, result.message);
  return ok(result.data);
}
