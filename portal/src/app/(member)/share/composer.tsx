"use client";

import {
  startTransition,
  useActionState,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { type PostTypeName } from "@/lib/posts/types";
import {
  OPPORTUNITY_ROLE_OPTIONS,
  mandateOpportunityMetadataFromForm,
  mandateOpportunityMetadataSchema,
} from "@/lib/posts/opportunity";
import { OpportunityFields } from "./opportunity-fields";
import {
  Button,
  FieldError,
  FormField,
  Input,
  Select,
  cx,
} from "@/components/ui";
import {
  containsMemberMention,
  InlineMemberMentionTextarea,
} from "@/components/inline-member-mention-textarea";
import {
  ALLOWED_ATTACHMENT_MIMES,
  MAX_ATTACHMENT_LABEL,
  attachmentFiles,
  attachmentFilesError,
  shareFormSizeError,
} from "@/lib/attachments/limits";
import { TYPE_LABELS } from "../posts/display";
import { publishShareAction, searchMembersAction } from "./actions";
import { SHARE_IDLE, type MemberOption, type ShareFormState } from "./form-state";
import {
  CHOOSE_TYPE_CUE,
  CONFIDENTIAL_ATTACHMENT_NOTE,
  TYPE_PURPOSES,
} from "./copy";
import { draftFromForm, draftText, type TypeDrafts } from "./type-drafts";

// SHARE-01 composer: neutral type choice, per-type fields, member tagging,
// optional attachments. Submits through publishShareAction, which publishes
// the post with all its files or not at all. Switching type keeps each type's
// details in a draft (see type-drafts.ts).

export type ComposerProps = {
  enabledTypes: PostTypeName[];
};

const MAX_TAGGED = 20;

const PUBLISHING_LABELS: Record<PostTypeName, string> = {
  opportunity: "Publishing opportunity…",
  job: "Publishing job…",
  knowledge: "Publishing knowledge post…",
  event: "Publishing event…",
};

function SubmissionMask({ type }: { type: PostTypeName | "" }) {
  const label = type ? PUBLISHING_LABELS[type] : "Publishing post…";

  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      data-testid="share-processing-mask"
      className="fixed inset-0 z-50 grid place-items-center bg-navy/35 px-4"
    >
      <div className="grid w-full max-w-sm justify-items-center gap-3 rounded-container border border-border bg-surface px-5 py-6 text-center shadow-[0_18px_55px_oklch(0.2_0.03_256/0.22)]">
        <span
          aria-hidden="true"
          className="size-7 animate-spin rounded-full border-[3px] border-navy/20 border-r-navy motion-reduce:animate-none"
        />
        <div>
          <p className="font-semibold text-ink">{label}</p>
          <p className="mt-1 text-sm text-ink-secondary">
            Keep this page open while MCAC saves your post and any attachment.
          </p>
        </div>
      </div>
    </div>
  );
}

function mandateFieldErrors(formData: FormData): Record<string, string[]> {
  const parsed = mandateOpportunityMetadataSchema.safeParse(
    mandateOpportunityMetadataFromForm(formData),
  );
  if (parsed.success) return {};
  const errors: Record<string, string[]> = {};
  for (const issue of parsed.error.issues) {
    const key = ["metadata", ...issue.path.map(String)].join(".");
    (errors[key] ??= []).push(issue.message);
  }
  return errors;
}

export function Composer({ enabledTypes }: ComposerProps) {
  const [state, dispatch, pending] = useActionState<ShareFormState, FormData>(
    publishShareAction,
    SHARE_IDLE,
  );
  const formRef = useRef<HTMLFormElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [type, setType] = useState<PostTypeName | "">("");
  const [drafts, setDrafts] = useState<TypeDrafts>({});
  const [body, setBody] = useState("");
  const [tagged, setTagged] = useState<MemberOption[]>([]);
  const [hasFiles, setHasFiles] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [clientFieldErrors, setClientFieldErrors] = useState<
    Record<string, string[]>
  >({});

  const fieldErrors = {
    ...(state.status === "error" ? (state.fieldErrors ?? {}) : {}),
    ...clientFieldErrors,
  };
  const errFor = (key: string): string | undefined => fieldErrors[key]?.[0];

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    // A request over the limit must not be sent: the host refuses it before
    // our server code can answer with a normal message. Text counts too.
    const sizeError = shareFormSizeError(formData);
    setFileError(sizeError);
    if (sizeError) {
      fileInputRef.current?.focus();
      return;
    }
    if (attachmentFiles(formData).length === 0) formData.delete("attachment");
    if (type === "opportunity") {
      const errors = mandateFieldErrors(formData);
      if (Object.keys(errors).length > 0) {
        setClientFieldErrors(errors);
        return;
      }
    }
    setClientFieldErrors({});
    startTransition(() => dispatch(formData));
  }

  function removeFiles() {
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
      fileInputRef.current.focus();
    }
    setHasFiles(false);
    setFileError(null);
  }

  function chooseType(next: PostTypeName) {
    if (next === type) return;
    const form = formRef.current;
    if (type && form) {
      const draft = draftFromForm(type, new FormData(form));
      setDrafts((current) => ({ ...current, [type]: draft }));
    }
    setClientFieldErrors({});
    setType(next);
  }

  const attachmentError = fileError ?? errFor("attachment");
  const opportunityDraft = drafts.opportunity;
  const jobDraft = drafts.job;
  const knowledgeDraft = drafts.knowledge;
  const eventDraft = drafts.event;

  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      className="grid gap-5"
      aria-busy={pending}
      noValidate
    >
      <fieldset className="grid gap-2">
        <legend className="mb-1.5 block text-[0.8125rem] font-medium text-ink">
          What are you sharing?
        </legend>
        <div className="flex flex-wrap gap-2">
          {enabledTypes.map((t) => (
            <button
              key={t}
              type="button"
              aria-pressed={type === t}
              aria-describedby={`share-type-purpose-${t}`}
              onClick={() => chooseType(t)}
              disabled={pending}
              className={cx(
                "inline-flex min-h-tap cursor-pointer items-center rounded-full border px-3.5 text-sm font-medium transition-[color,background-color,border-color,scale] duration-150 ease-out-strong active:scale-[0.96]",
                type === t
                  ? "border-navy bg-navy text-white"
                  : "border-border-strong bg-surface text-ink-secondary hover:bg-surface-subtle",
              )}
            >
              {TYPE_LABELS[t]}
            </button>
          ))}
        </div>
        {/* Every chip is described by its own purpose line, so a screen
            reader hears what a type is for before choosing it. Only the
            chosen type's line is shown. */}
        {enabledTypes.map((t) => (
          <p
            key={t}
            id={`share-type-purpose-${t}`}
            hidden={type !== t}
            className="text-sm text-ink-secondary"
          >
            {TYPE_PURPOSES[t]}
          </p>
        ))}
        {type ? null : (
          <p id="share-type-cue" className="text-sm text-ink-secondary">
            {CHOOSE_TYPE_CUE}
          </p>
        )}
        <FieldError>{errFor("type")}</FieldError>
        {type ? <input type="hidden" name="type" value={type} /> : null}
      </fieldset>

      {type ? (
        <div className="ui-decision-reveal grid gap-5">
          <FormField
            label="Title (required)"
            htmlFor="share-title"
            error={errFor("title")}
          >
            <Input
              id="share-title"
              name="title"
              maxLength={160}
              disabled={pending}
              aria-invalid={errFor("title") ? "true" : undefined}
              aria-describedby={errFor("title") ? "share-title-error" : undefined}
            />
          </FormField>

          {type === "opportunity" ? (
            <OpportunityFields
              disabled={pending}
              fieldErrors={fieldErrors}
              metadata={opportunityDraft}
              prefix="share"
            />
          ) : null}

          {type === "event" ? (
            <>
              <FormField
                label="Date and time (required)"
                htmlFor="share-starts-at"
                error={errFor("metadata.startsAt")}
              >
                <Input
                  id="share-starts-at"
                  name="startsAt"
                  type="datetime-local"
                  defaultValue={draftText(eventDraft, "startsAt")}
                  disabled={pending}
                  aria-invalid={
                    errFor("metadata.startsAt") ? "true" : undefined
                  }
                  aria-describedby={
                    errFor("metadata.startsAt")
                      ? "share-starts-at-error"
                      : undefined
                  }
                />
              </FormField>
              <FormField
                label="Location (required)"
                htmlFor="share-location"
                error={errFor("metadata.location")}
              >
                <Input
                  id="share-location"
                  name="location"
                  defaultValue={draftText(eventDraft, "location")}
                  disabled={pending}
                  aria-invalid={
                    errFor("metadata.location") ? "true" : undefined
                  }
                  aria-describedby={
                    errFor("metadata.location")
                      ? "share-location-error"
                      : undefined
                  }
                />
              </FormField>
              <FormField
                label="Mode (required)"
                htmlFor="share-mode"
                error={errFor("metadata.mode")}
              >
                <Select
                  id="share-mode"
                  name="mode"
                  defaultValue={draftText(eventDraft, "mode") || "in_person"}
                  disabled={pending}
                >
                  <option value="in_person">In person</option>
                  <option value="virtual">Virtual</option>
                </Select>
              </FormField>
            </>
          ) : null}

          {type === "job" ? (
            <FormField
              label="Location (required)"
              htmlFor="share-location"
              error={errFor("metadata.location")}
            >
              <Input
                id="share-location"
                name="location"
                defaultValue={draftText(jobDraft, "location")}
                disabled={pending}
                aria-invalid={errFor("metadata.location") ? "true" : undefined}
                aria-describedby={
                  errFor("metadata.location")
                    ? "share-location-error"
                    : undefined
                }
              />
            </FormField>
          ) : null}

          {type === "job" ? (
            <FormField
              label="Industry (optional)"
              htmlFor="share-industry"
              error={errFor("metadata.industry")}
            >
              <Input
                id="share-industry"
                name="industry"
                defaultValue={draftText(jobDraft, "industry")}
                disabled={pending}
                aria-invalid={errFor("metadata.industry") ? "true" : undefined}
                aria-describedby={
                  errFor("metadata.industry")
                    ? "share-industry-error"
                    : undefined
                }
              />
            </FormField>
          ) : null}

          {type === "opportunity" ? (
            <FormField
              label="Your role in the business opportunity (required)"
              htmlFor="share-opportunity-role"
              error={errFor("metadata.roleInOpportunity")}
            >
              <Select
                id="share-opportunity-role"
                name="roleInOpportunity"
                defaultValue={draftText(opportunityDraft, "roleInOpportunity")}
                required
                disabled={pending}
                aria-invalid={
                  errFor("metadata.roleInOpportunity") ? "true" : undefined
                }
                aria-describedby={
                  errFor("metadata.roleInOpportunity")
                    ? "share-opportunity-role-error"
                    : undefined
                }
              >
                <option value="" disabled>
                  Select your role
                </option>
                {OPPORTUNITY_ROLE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </FormField>
          ) : null}

          {type === "knowledge" ? (
            <FormField
              label="Category (optional)"
              htmlFor="share-category"
              error={errFor("metadata.category")}
            >
              <Input
                id="share-category"
                name="category"
                defaultValue={draftText(knowledgeDraft, "category")}
                disabled={pending}
                aria-invalid={errFor("metadata.category") ? "true" : undefined}
                aria-describedby={
                  errFor("metadata.category")
                    ? "share-category-error"
                    : undefined
                }
              />
            </FormField>
          ) : null}

          <FormField
            label={
              type === "opportunity"
                ? "Brief (required)"
                : type === "job"
                  ? "Description (required)"
                  : type === "knowledge"
                    ? "Content (required)"
                    : "Description (required)"
            }
            htmlFor="share-body"
            hint="Type @ and a member's name to tag them. Tagged members receive a notification."
            error={errFor("body")}
          >
            <InlineMemberMentionTextarea
              id="share-body"
              name="body"
              value={body}
              selected={tagged}
              onChange={(nextBody) => {
                setBody(nextBody);
                setTagged((members) =>
                  members.filter((member) =>
                    containsMemberMention(nextBody, member.name),
                  ),
                );
              }}
              onMention={(member, nextBody) => {
                setBody(nextBody);
                setTagged((members) =>
                  members.some((item) => item.id === member.id)
                    ? members
                    : [...members, member]
                );
              }}
              searchMembers={searchMembersAction}
              maxMentions={MAX_TAGGED}
              rows={6}
              maxLength={5000}
              disabled={pending}
              invalid={Boolean(errFor("body"))}
              describedBy={errFor("body") ? "share-body-error" : undefined}
              placeholder="Write your post. Type @ to tag a member"
            />
          </FormField>

          {tagged.map((member) => (
            <input
              key={member.id}
              type="hidden"
              name="taggedUserIds"
              value={member.id}
            />
          ))}
          <FieldError>{errFor("taggedUserIds")}</FieldError>

          <FormField
            label="Attachment (optional)"
            htmlFor="share-attachment"
            hint={
              <span id="share-attachment-hint">
                {`PDF, PNG, JPEG, WebP, XLSX, or DOCX · one or more files, up to ${MAX_ATTACHMENT_LABEL} in total.`}
                {type === "opportunity" ? (
                  <span className="mt-1 block text-ink-secondary">
                    {CONFIDENTIAL_ATTACHMENT_NOTE}
                  </span>
                ) : null}
              </span>
            }
            error={attachmentError}
          >
            <input
              id="share-attachment"
              name="attachment"
              ref={fileInputRef}
              type="file"
              multiple
              accept={ALLOWED_ATTACHMENT_MIMES.join(",")}
              disabled={pending}
              aria-invalid={attachmentError ? "true" : undefined}
              aria-describedby={
                attachmentError
                  ? "share-attachment-error"
                  : "share-attachment-hint"
              }
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                setHasFiles(files.length > 0);
                setFileError(attachmentFilesError(files));
              }}
              className="block w-full min-h-tap cursor-pointer rounded-control border border-border-input bg-surface px-3 py-2.5 text-sm text-ink file:mr-3 file:cursor-pointer file:rounded-control file:border-0 file:bg-surface-subtle file:px-3 file:py-1.5 file:font-medium"
            />
          </FormField>
          {hasFiles ? (
            <div>
              <Button
                type="button"
                variant="secondary"
                disabled={pending}
                onClick={removeFiles}
              >
                Remove attachments
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      {state.status === "error" ? (
        <p role="alert" className="text-sm font-medium text-danger">
          {state.code === "section_disabled"
            ? "This share type is not available for your account. Choose another type."
            : state.message}
        </p>
      ) : null}

      <div>
        <Button
          type="submit"
          disabled={pending || !type}
          aria-describedby={type ? undefined : "share-type-cue"}
          size="lg"
        >
          {pending ? "Publishing…" : "Publish"}
        </Button>
      </div>

      {pending ? <SubmissionMask type={type} /> : null}
    </form>
  );
}
