import { useState, type ReactNode } from "react";
import { useIntl } from "react-intl";
import { Info, Loader2 } from "lucide-react";
import { AgentIcon } from "@/components/icons/AgentIcon";
import { Button } from "@/components/ui/button";
import { ExpandableSection } from "@/components/ui/expandable-section";
import { Field } from "@/components/ui/field";
import { FormInput } from "@/components/ui/form-input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

/** The marker a field carries when it must be filled in, as `Field` renders it. */
export function RequiredMark() {
  const intl = useIntl();
  return (
    <>
      <span aria-hidden="true" className="text-destructive">
        {" "}
        *
      </span>
      <span className="sr-only"> {intl.formatMessage({ id: "common.field.required" })}</span>
    </>
  );
}

/**
 * The "Protocol binding" legend, with a note on why HTTP+JSON cannot be chosen. A binding
 * the form shows as read-only asks nothing of the user, so it carries no required marker.
 */
export function BindingLegend({ showNote, required }: { showNote: boolean; required: boolean }) {
  const intl = useIntl();
  const label = intl.formatMessage({ id: "agents.connect.manual.binding.label" });
  return (
    <legend className="mb-2.5 flex items-center gap-1.5 text-sm font-medium text-foreground">
      <span>
        {label}
        {required && <RequiredMark />}
      </span>
      {showNote && (
        <Popover>
          <PopoverTrigger
            type="button"
            aria-label={intl.formatMessage({ id: "common.field.infoTrigger" }, { label })}
            className="rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Info className="size-3.5" aria-hidden="true" />
          </PopoverTrigger>
          <PopoverContent side="right" className="w-auto max-w-xs p-3 text-sm">
            {intl.formatMessage({ id: "agents.connect.manual.binding.httpUnavailable" })}
          </PopoverContent>
        </Popover>
      )}
    </legend>
  );
}

export function StepHeader({ title, badge }: { title: string; badge?: ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <div className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded bg-agent-icon-bg">
        <AgentIcon className="h-3.5 w-3.5 text-black" aria-hidden="true" />
      </div>
      <h2 className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">{title}</h2>
      {badge}
    </div>
  );
}

/** A collapsed section for the optional details of a step. */
export function ViewMore({ children }: { children: ReactNode }) {
  const intl = useIntl();
  const [open, setOpen] = useState(false);
  return (
    <ExpandableSection
      label={intl.formatMessage({ id: "agents.connect.viewMore" })}
      open={open}
      onOpenChange={setOpen}
    >
      {children}
    </ExpandableSection>
  );
}

export function FormActions({
  onCancel,
  onContinue,
  continueLabel,
  isBusy = false,
  continueDisabled = false,
}: {
  onCancel: () => void;
  onContinue: () => void;
  continueLabel: string;
  isBusy?: boolean;
  continueDisabled?: boolean;
}) {
  const intl = useIntl();
  return (
    <div className="flex items-center justify-end gap-3 pt-2">
      <Button type="button" variant="ghost" size="sm" onClick={onCancel} disabled={isBusy}>
        {intl.formatMessage({ id: "common.button.cancel" })}
      </Button>
      <Button
        type="submit"
        size="sm"
        onClick={onContinue}
        disabled={isBusy || continueDisabled}
        aria-busy={isBusy}
      >
        {isBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
        {continueLabel}
      </Button>
    </div>
  );
}

/** A red box for a failure that is not tied to one field, such as a rejected registration. */
export function SubmitError({ message }: { message: string }) {
  return (
    <div
      role="alert"
      aria-live="assertive"
      className="rounded-md border border-red-200 bg-red-50 p-3 dark:border-red-900/50 dark:bg-red-950/50"
    >
      <p className="text-sm text-red-600 dark:text-red-400">{message}</p>
    </div>
  );
}

/** A labelled single-line input with the form's standard styling. */
export function TextField({
  id,
  label,
  value,
  onChange,
  placeholder,
  type = "text",
  required,
  error,
  info,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  type?: string;
  required?: boolean;
  error?: string;
  info?: string;
}) {
  return (
    <Field
      id={id}
      label={label}
      required={required}
      error={error}
      info={info}
      labelProps={info ? { className: "inline-flex items-center gap-0.5" } : undefined}
    >
      {(controlProps) => (
        <FormInput
          {...controlProps}
          type={type}
          autoComplete="off"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
        />
      )}
    </Field>
  );
}
