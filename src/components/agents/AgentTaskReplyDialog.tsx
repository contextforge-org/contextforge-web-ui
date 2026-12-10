/**
 * AgentTaskReplyDialog — answers an A2A task that waits for input or authorization.
 *
 * It shows the task state and the agent's message beside one answer field, and sends the answer
 * to the follow-up message route. On an auth-required task the field is masked, because the
 * answer is a credential. The answer lives only in this component's state: it is never logged,
 * stored or put in a toast.
 *
 * - Sent: the row takes the state the agent's reply names, and the dialog closes.
 * - 409: the task finished first. The row takes the state the gateway holds now, and the dialog closes.
 * - Any other failure: the dialog stays open with the answer in the field.
 */

import { useState, type FormEvent } from "react";
import { useIntl } from "react-intl";
import { toast } from "sonner";

import { agentsApi } from "@/api/agents";
import { ApiError } from "@/api/client";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Loading } from "@/components/ui/loading";
import { Textarea } from "@/components/ui/textarea";
import type { AgentTask } from "@/types/agentTask";
import { extractApiErrorDetail } from "@/utils/errors";

import { agentTaskMessage, isAuthRequiredTask, taskAfterReply } from "./agentTaskStatus";
import { interpretTestResult } from "./agentTestOutcome";

/** The gateway refuses a longer message. */
const MAX_ANSWER_LENGTH = 65536;

interface AgentTaskReplyDialogProps {
  agentId: string;
  /** The task being answered. The dialog is open while this is set. */
  task: AgentTask | null;
  onClose: () => void;
  /** The task as it stands after the answer, or after the gateway reported it finished. */
  onTaskChange: (task: AgentTask) => void;
  /** Redirect focus when the dialog closes, for a row that is gone. */
  onCloseAutoFocus?: (event: Event) => void;
}

export function AgentTaskReplyDialog({
  agentId,
  task,
  onClose,
  onTaskChange,
  onCloseAutoFocus,
}: AgentTaskReplyDialogProps) {
  // Dismissing the dialog while the answer is in flight would hide the outcome.
  const [isBusy, setIsBusy] = useState(false);

  return (
    <Dialog
      open={task !== null}
      onOpenChange={(next) => {
        if (!next && !isBusy) onClose();
      }}
    >
      <DialogContent onCloseAutoFocus={onCloseAutoFocus}>
        {/* Keyed on the task, so a new task starts with an empty answer and no error. */}
        {task && (
          <ReplyForm
            key={task.id}
            agentId={agentId}
            task={task}
            onClose={onClose}
            onTaskChange={onTaskChange}
            onBusyChange={setIsBusy}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

interface ReplyFormProps {
  agentId: string;
  task: AgentTask;
  onClose: () => void;
  onTaskChange: (task: AgentTask) => void;
  onBusyChange: (busy: boolean) => void;
}

function ReplyForm({ agentId, task, onClose, onTaskChange, onBusyChange }: ReplyFormProps) {
  const intl = useIntl();
  const [answer, setAnswer] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);

  const isSecret = isAuthRequiredTask(task);
  const message = agentTaskMessage(task);
  const stateLabel = (state: string) =>
    intl.formatMessage({ id: `agents.details.tasks.state.${state}` });
  const failed = () => intl.formatMessage({ id: "agents.details.tasks.reply.error" });

  // The task finished before the answer arrived: show where it stands now.
  const handleFinished = async () => {
    try {
      const current = await agentsApi.getTask(agentId, task.id);
      onTaskChange(current);
      toast.info(
        intl.formatMessage(
          { id: "agents.details.tasks.reply.finished" },
          { state: stateLabel(current.status.state) },
        ),
      );
    } catch {
      toast.info(intl.formatMessage({ id: "agents.details.tasks.reply.finishedUnknown" }));
    }
    onClose();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (isSending || !answer.trim()) return;
    setIsSending(true);
    onBusyChange(true);
    setError(null);
    try {
      const reply = await agentsApi.replyToTask(agentId, task.id, answer);
      // HTTP 200 does not mean the agent took the answer: its own error rides in the reply.
      const outcome = interpretTestResult(reply);
      if (outcome.kind === "failure" && !outcome.task) {
        setError(outcome.message || failed());
        return;
      }
      onTaskChange(taskAfterReply(task, reply));
      toast.success(intl.formatMessage({ id: "agents.details.tasks.reply.success" }));
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        await handleFinished();
        return;
      }
      setError((err instanceof ApiError && extractApiErrorDetail(err.body)) || failed());
    } finally {
      setIsSending(false);
      onBusyChange(false);
    }
  };

  const fieldLabel = intl.formatMessage({
    id: isSecret ? "agents.details.tasks.reply.answerSecret" : "agents.details.tasks.reply.answer",
  });

  return (
    <form onSubmit={submit} className="contents">
      <DialogHeader>
        <DialogTitle>{intl.formatMessage({ id: "agents.details.tasks.reply.title" })}</DialogTitle>
        <DialogDescription>
          {intl.formatMessage({ id: "agents.details.tasks.reply.stateLabel" })}:{" "}
          <span className="font-medium text-foreground">{stateLabel(task.status.state)}</span>
          <span className="sr-only">
            , {intl.formatMessage({ id: "agents.details.tasks.taskId" }, { id: task.id })}
          </span>
        </DialogDescription>
      </DialogHeader>

      <div className="space-y-4">
        <div className="space-y-1">
          <p className="text-xs font-medium text-muted-foreground">
            {intl.formatMessage({ id: "agents.details.tasks.reply.agentMessage" })}
          </p>
          <p className="rounded-md bg-muted px-3 py-2 text-sm whitespace-pre-wrap text-foreground">
            {message || intl.formatMessage({ id: "agents.details.tasks.noMessage" })}
          </p>
        </div>

        <Field id="agent-task-reply-answer" label={fieldLabel} required>
          {(control) =>
            isSecret ? (
              <Input
                {...control}
                type="password"
                value={answer}
                onChange={(e) => setAnswer(e.target.value)}
                maxLength={MAX_ANSWER_LENGTH}
                autoComplete="new-password"
                spellCheck={false}
                disabled={isSending}
              />
            ) : (
              <Textarea
                {...control}
                value={answer}
                onChange={(e) => setAnswer(e.target.value)}
                maxLength={MAX_ANSWER_LENGTH}
                disabled={isSending}
              />
            )
          }
        </Field>

        {isSecret && (
          <Callout severity="info">
            {intl.formatMessage({ id: "agents.details.tasks.reply.secretNotice" })}
          </Callout>
        )}

        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={isSending}>
          {intl.formatMessage({ id: "agents.details.tasks.reply.cancel" })}
        </Button>
        <Button type="submit" disabled={isSending || !answer.trim()} aria-busy={isSending}>
          {isSending && <Loading variant="inline" />}
          {intl.formatMessage({
            id: isSending
              ? "agents.details.tasks.reply.sending"
              : "agents.details.tasks.reply.send",
          })}
        </Button>
      </DialogFooter>
    </form>
  );
}
