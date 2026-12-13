import { useState } from "react";
import { Button } from "../ui";
import type { AskUserCardQuestion } from "./types";

export interface AskUserCardProps {
  questions: AskUserCardQuestion[];
  submitting?: boolean;
  error?: string | null;
  /** Controlled summary; when omitted the card summarizes its own submission. */
  submittedAnswers?: Record<string, string> | null;
  onSubmit: (answers: Record<string, string>) => void | boolean | Promise<boolean>;
}

function questionSignature(questions: AskUserCardQuestion[]): string {
  return questions.map((question) => question.id).join("|");
}

export function AskUserCard({
  questions,
  submitting = false,
  error = null,
  submittedAnswers = null,
  onSubmit
}: AskUserCardProps) {
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [custom, setCustom] = useState<Record<string, string>>({});
  const [submitted, setSubmitted] = useState<{
    signature: string;
    answers: Record<string, string>;
  } | null>(null);

  const signature = questionSignature(questions);
  const summary =
    submittedAnswers ??
    (submitted?.signature === signature ? submitted.answers : null);

  if (summary) {
    return (
      <section
        aria-label="Jawaban untuk AI"
        className="rounded-xl border border-primary/40 bg-primary-soft p-4 space-y-2.5"
      >
        <p className="text-xs font-semibold uppercase tracking-wide text-ink-teal">
          Jawaban terkirim
        </p>
        <dl className="space-y-1.5">
          {questions.map((question) => (
            <div key={question.id} className="text-xs leading-5">
              <dt className="font-semibold text-ink">{question.prompt}</dt>
              <dd className="text-ink-teal">{summary[question.id] ?? "—"}</dd>
            </div>
          ))}
        </dl>
      </section>
    );
  }

  const answerFor = (question: AskUserCardQuestion): string => {
    const typed = (custom[question.id] ?? "").trim();
    return typed.length > 0 ? typed : (selected[question.id] ?? "");
  };
  const allAnswered = questions.every((question) => answerFor(question).length > 0);

  const handleSubmit = () => {
    if (!allAnswered || submitting) return;
    const answers: Record<string, string> = {};
    for (const question of questions) {
      answers[question.id] = answerFor(question);
    }
    const accept = () => setSubmitted({ signature, answers });
    const result = onSubmit(answers);
    if (result instanceof Promise) {
      void result.then((accepted) => {
        if (accepted !== false) accept();
      });
      return;
    }
    if (result !== false) accept();
  };

  return (
    <section
      aria-label="AI menanyakan detail"
      className="rounded-xl border border-primary bg-surface p-4 space-y-4"
    >
      <div className="space-y-0.5">
        <p className="text-xs font-semibold uppercase tracking-wide text-primary">
          AI butuh satu klarifikasi
        </p>
        <p className="text-xs leading-5 text-muted">
          Pilih salah satu opsi atau ketik jawabanmu sendiri. Sesi berlanjut setelah semua
          pertanyaan terjawab.
        </p>
      </div>

      {questions.map((question) => {
        const activeOption = selected[question.id] ?? "";
        return (
          <div key={question.id} className="space-y-2">
            <p className="text-sm font-semibold leading-5 text-ink">{question.prompt}</p>
            {question.options && question.options.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {question.options.map((option) => {
                  const isActive =
                    activeOption === option && (custom[question.id] ?? "").trim().length === 0;
                  return (
                    <button
                      key={option}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => {
                        setSelected((prev) => ({ ...prev, [question.id]: option }));
                        setCustom((prev) => ({ ...prev, [question.id]: "" }));
                      }}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                        isActive
                          ? "border-primary bg-primary-soft text-ink-teal"
                          : "border-border bg-canvas text-ink hover:border-primary"
                      }`}
                    >
                      {option}
                    </button>
                  );
                })}
              </div>
            )}
            {question.allowCustom && (
              <input
                type="text"
                value={custom[question.id] ?? ""}
                onChange={(event) => {
                  const value = event.target.value;
                  setCustom((prev) => ({ ...prev, [question.id]: value }));
                }}
                placeholder="Atau ketik sendiri..."
                aria-label={`Jawaban sendiri untuk: ${question.prompt}`}
                className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-ink placeholder:text-muted focus:border-primary focus:outline-none"
              />
            )}
          </div>
        );
      })}

      {error && (
        <p role="alert" className="text-xs leading-5 text-ink-danger">
          {error}
        </p>
      )}

      <div className="flex justify-end">
        <Button
          variant="primary"
          size="sm"
          loading={submitting}
          disabled={!allAnswered}
          onClick={handleSubmit}
        >
          Lanjutkan
        </Button>
      </div>
    </section>
  );
}
