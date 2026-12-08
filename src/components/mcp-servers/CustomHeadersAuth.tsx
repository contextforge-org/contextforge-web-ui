import type { ReactNode } from "react";
import { Plus, Trash2 } from "lucide-react";
import { useIntl } from "react-intl";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface CustomHeader {
  id: string;
  key: string;
  value: string;
}

interface CustomHeadersAuthProps {
  headers: CustomHeader[];
  onHeadersChange: (headers: CustomHeader[]) => void;
  maxHeaders?: number;
  action?: ReactNode;
  compact?: boolean;
  minHeaders?: number;
}

const INPUT_CLASS =
  "rounded-md border-neutral-300 px-4 text-sm text-neutral-900 shadow-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-offset-0 placeholder:text-neutral-400 dark:border-neutral-700 dark:text-neutral-100 dark:placeholder:text-neutral-500";

function HeaderCell({
  id,
  label,
  showLabel,
  type,
  value,
  onChange,
  placeholder,
}: {
  id: string;
  label: string;
  showLabel: boolean;
  type: "text" | "password";
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
}) {
  const shared = {
    type,
    value,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => onChange(e.target.value),
    placeholder,
    className: INPUT_CLASS,
  };

  if (!showLabel) {
    return (
      <div className="flex-1">
        <Input {...shared} id={id} aria-label={label} aria-required />
      </div>
    );
  }

  return (
    <Field
      id={id}
      required
      className="flex-1"
      labelProps={{ className: "text-neutral-900 dark:text-neutral-100" }}
      label={label}
    >
      {(controlProps) => <Input {...controlProps} {...shared} />}
    </Field>
  );
}

export function CustomHeadersAuth({
  headers,
  onHeadersChange,
  maxHeaders,
  action,
  compact = false,
  minHeaders = 0,
}: CustomHeadersAuthProps) {
  const intl = useIntl();
  const keyLabel = intl.formatMessage({ id: "mcpServer.auth.custom.keyLabel" });
  const valueLabel = intl.formatMessage({ id: "mcpServer.auth.custom.valueLabel" });
  const buttonSize = compact ? "xs" : "sm";
  const canRemove = headers.length > minHeaders;

  const addHeader = () => {
    onHeadersChange([...headers, { id: crypto.randomUUID(), key: "", value: "" }]);
  };

  const atLimit = maxHeaders !== undefined && headers.length >= maxHeaders;

  const removeHeader = (index: number) => {
    onHeadersChange(headers.filter((_, i) => i !== index));
  };

  const updateHeader = (index: number, field: "key" | "value", value: string) => {
    const newHeaders = [...headers];
    newHeaders[index] = { ...newHeaders[index], [field]: value };
    onHeadersChange(newHeaders);
  };

  return (
    <div className="space-y-4">
      <p className="text-sm text-neutral-600 dark:text-neutral-400">
        {intl.formatMessage({
          id:
            maxHeaders === 1
              ? "mcpServer.auth.custom.descriptionOne"
              : "mcpServer.auth.custom.descriptionMany",
        })}
      </p>

      <div className="space-y-3">
        {headers.map((header, index) => (
          <div key={header.id} className="flex items-end gap-3">
            <HeaderCell
              id={`header-key-${index}`}
              label={keyLabel}
              showLabel={index === 0}
              type="text"
              value={header.key}
              onChange={(value) => updateHeader(index, "key", value)}
              placeholder={intl.formatMessage({ id: "mcpServer.auth.custom.keyPlaceholder" })}
            />

            <HeaderCell
              id={`header-value-${index}`}
              label={valueLabel}
              showLabel={index === 0}
              type="password"
              value={header.value}
              onChange={(value) => updateHeader(index, "value", value)}
              placeholder={intl.formatMessage({ id: "mcpServer.auth.custom.valuePlaceholder" })}
            />

            {canRemove && (
              <div className="flex h-10 items-center">
                <Button
                  type="button"
                  variant="ghost"
                  size={buttonSize}
                  onClick={() => removeHeader(index)}
                  className={cn(
                    "gap-2 text-red-600 hover:bg-red-50 hover:text-red-700 dark:text-red-400 dark:hover:bg-red-950/50 dark:hover:text-red-300",
                    !compact && "h-10",
                  )}
                >
                  <Trash2 className={compact ? "h-3 w-3" : "h-4 w-4"} />
                  {intl.formatMessage({ id: "common.button.remove" })}
                </Button>
              </div>
            )}
          </div>
        ))}
      </div>

      <div className="flex items-center gap-3">
        <Button
          type="button"
          variant="outline"
          size={buttonSize}
          onClick={addHeader}
          disabled={atLimit}
          className="gap-1.5 border-neutral-200 dark:border-neutral-600"
        >
          <Plus className="h-3.5 w-3.5" />
          {intl.formatMessage({ id: "mcpServer.auth.custom.addHeader" })}
        </Button>
        {action}
      </div>
    </div>
  );
}
