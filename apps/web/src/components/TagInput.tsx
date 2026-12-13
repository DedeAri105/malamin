import { useId, useMemo, useState, type KeyboardEvent } from "react";
import { CloseIcon } from "./Icons";
import { LABEL_CLASSES } from "./ui";

const TAG_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N} _-]*$/u;

function normalizeValidTag(raw: string): string | null {
  const normalized = raw.trim().toLowerCase();
  if (normalized.length < 1 || normalized.length > 32) return null;
  return TAG_PATTERN.test(normalized) ? normalized : null;
}

export interface TagCommitResult {
  tags: string[];
  rejected: string[];
  error: string | null;
}

/**
 * Splits a comma-separated entry into tags. Valid tokens are kept even when a
 * sibling token is invalid, so one typo never discards the rest of the input.
 */
export function resolveTagCommit(
  tags: readonly string[],
  rawText: string,
  maxTags: number
): TagCommitResult {
  const tokens = rawText
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

  const next = [...tags];
  const rejected: string[] = [];
  let error: string | null = null;

  for (const token of tokens) {
    const normalized = normalizeValidTag(token);
    if (!normalized) {
      rejected.push(token);
      error = "Tag harus diawali huruf/angka (1–32 karakter: huruf, angka, spasi, -, _).";
      continue;
    }
    if (next.includes(normalized)) continue;
    if (next.length >= maxTags) {
      rejected.push(token);
      error = `Maksimal ${maxTags} tag per kegiatan.`;
      continue;
    }
    next.push(normalized);
  }

  return { tags: next, rejected, error };
}

export type TagSuggestion = string | { tag: string; count?: number };

export interface TagInputProps {
  id?: string;
  label?: string;
  tags: string[];
  onChange: (nextTags: string[]) => void;
  availableTags?: TagSuggestion[];
  disabled?: boolean;
  maxTags?: number;
  placeholder?: string;
}

const DEFAULT_MAX_TAGS = 8;

export function TagInput({
  id,
  label,
  tags,
  onChange,
  availableTags = [],
  disabled = false,
  maxTags = DEFAULT_MAX_TAGS,
  placeholder = "Tambah tag (mis. kuliah, penting)"
}: TagInputProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const [inputValue, setInputValue] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);

  const normalizedSuggestions = useMemo(() => {
    const selected = new Set(tags);
    const seen = new Set<string>();
    const list: Array<{ tag: string; count?: number }> = [];
    for (const item of availableTags) {
      const raw = typeof item === "string" ? item : item.tag;
      const normalized = raw.trim().toLowerCase();
      if (!normalized || selected.has(normalized) || seen.has(normalized)) continue;
      seen.add(normalized);
      list.push({
        tag: normalized,
        count: typeof item === "string" ? undefined : item.count
      });
    }
    const query = inputValue.trim().toLowerCase();
    const filtered = query ? list.filter((entry) => entry.tag.includes(query)) : list;
    return filtered.slice(0, 8);
  }, [availableTags, tags, inputValue]);

  const commitTokens = (rawText: string, remainder = "") => {
    const result = resolveTagCommit(tags, rawText, maxTags);

    setValidationError(result.error);
    if (result.tags.length !== tags.length) {
      onChange(result.tags);
    }
    const leftover = [...result.rejected, remainder]
      .map((part) => part.trim())
      .filter((part) => part.length > 0)
      .join(", ");
    setInputValue(leftover);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (disabled) return;
    if (event.key === "Enter" || event.key === ",") {
      if (inputValue.trim().length > 0 || event.key === ",") {
        event.preventDefault();
        commitTokens(inputValue);
      } else if (event.key === "Enter") {
        // Prevent accidental form submission when pressing Enter inside the tag field
        event.preventDefault();
      }
      return;
    }
    if (event.key === "Backspace" && inputValue.length === 0 && tags.length > 0) {
      event.preventDefault();
      setValidationError(null);
      onChange(tags.slice(0, -1));
    }
  };

  const handleInputChange = (value: string) => {
    setValidationError(null);
    if (value.includes(",")) {
      const lastComma = value.lastIndexOf(",");
      commitTokens(value.slice(0, lastComma), value.slice(lastComma + 1));
      return;
    }
    setInputValue(value);
  };

  const handleRemoveTag = (target: string) => {
    if (disabled) return;
    setValidationError(null);
    onChange(tags.filter((item) => item !== target));
  };

  const handleAddSuggestion = (tag: string) => {
    if (disabled) return;
    if (tags.includes(tag)) return;
    if (tags.length >= maxTags) {
      setValidationError(`Maksimal ${maxTags} tag per kegiatan.`);
      return;
    }
    setValidationError(null);
    setInputValue("");
    onChange([...tags, tag]);
  };

  return (
    <div className="space-y-1.5">
      {label && (
        <label htmlFor={inputId} className={LABEL_CLASSES}>
          {label}
        </label>
      )}

      <div
        className={`flex flex-wrap items-center gap-1.5 rounded-lg border bg-canvas px-2.5 py-2 text-sm transition-colors focus-within:border-primary ${
          validationError ? "border-danger" : "border-border"
        } ${disabled ? "opacity-60" : ""}`}
      >
        {tags.map((tag) => (
          <span
            key={tag}
            className="inline-flex max-w-full items-center gap-1 rounded-full border border-primary bg-primary-soft px-2.5 py-0.5 text-xs font-semibold text-ink-teal"
          >
            <span className="truncate">#{tag}</span>
            <button
              type="button"
              onClick={() => handleRemoveTag(tag)}
              disabled={disabled}
              aria-label={`Hapus tag ${tag}`}
              className="rounded-full p-0.5 text-primary hover:bg-surface/70 hover:text-ink-teal cursor-pointer disabled:cursor-not-allowed"
            >
              <CloseIcon size={12} />
            </button>
          </span>
        ))}

        <input
          id={inputId}
          type="text"
          value={inputValue}
          onChange={(e) => handleInputChange(e.target.value)}
          onKeyDown={handleKeyDown}
          onBlur={() => {
            if (inputValue.trim().length > 0) {
              commitTokens(inputValue);
            }
          }}
          disabled={disabled || tags.length >= maxTags}
          placeholder={tags.length >= maxTags ? `Maksimal ${maxTags} tag` : placeholder}
          className="min-w-[140px] flex-1 bg-transparent py-0.5 text-sm text-ink placeholder:text-muted/70 focus:outline-none"
        />
      </div>

      {validationError ? (
        <p role="alert" className="text-[11px] font-medium text-danger">
          {validationError}
        </p>
      ) : (
        <p className="text-[11px] text-muted">
          Tekan Enter atau koma (,) untuk menambah tag. Maksimal {maxTags} tag.
        </p>
      )}

      {normalizedSuggestions.length > 0 && tags.length < maxTags && (
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          <span className="text-[11px] font-semibold text-muted">Saran tag:</span>
          {normalizedSuggestions.map((item) => (
            <button
              key={item.tag}
              type="button"
              disabled={disabled}
              onClick={() => handleAddSuggestion(item.tag)}
              className="rounded-full border border-border bg-sand px-2.5 py-0.5 text-[11px] font-semibold text-ink hover:border-primary hover:bg-primary-soft hover:text-ink-teal cursor-pointer disabled:opacity-50"
            >
              + #{item.tag}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
