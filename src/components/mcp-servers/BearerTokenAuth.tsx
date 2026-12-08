import type { ReactNode } from "react";
import { useIntl } from "react-intl";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

const INPUT_CLASS =
  "rounded-md border-neutral-300 px-4 text-sm text-neutral-900 shadow-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-offset-0 placeholder:text-neutral-400 dark:border-neutral-700 dark:text-neutral-100 dark:placeholder:text-neutral-500";

interface BearerTokenAuthProps {
  token: string;
  onTokenChange: (value: string) => void;
  action?: ReactNode;
}

export function BearerTokenAuth({ token, onTokenChange, action }: BearerTokenAuthProps) {
  const intl = useIntl();
  const label = intl.formatMessage({ id: "mcpServer.auth.bearer.label" });

  if (action) {
    return (
      <div className="flex items-center gap-4">
        <Input
          id="bearer-token"
          type="password"
          aria-label={label}
          value={token}
          onChange={(e) => onTokenChange(e.target.value)}
          placeholder={intl.formatMessage({ id: "mcpServer.auth.bearer.placeholder" })}
          className={`flex-1 ${INPUT_CLASS}`}
        />
        {action}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <Field
        id="bearer-token"
        hint={intl.formatMessage({ id: "mcpServer.auth.bearer.description" })}
        labelProps={{ className: "text-neutral-900 dark:text-neutral-100" }}
        label={label}
      >
        {(controlProps) => (
          <Input
            {...controlProps}
            type="password"
            value={token}
            onChange={(e) => onTokenChange(e.target.value)}
            placeholder={intl.formatMessage({ id: "mcpServer.auth.bearer.placeholder" })}
            className="rounded-md border-neutral-300 px-4 text-sm text-neutral-900 shadow-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-offset-0 placeholder:text-neutral-400 dark:border-neutral-700 dark:text-neutral-100 dark:placeholder:text-neutral-500"
          />
        )}
      </Field>
    </div>
  );
}
