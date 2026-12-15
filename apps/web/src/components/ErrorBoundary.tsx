import { Component, type ReactNode } from "react";
import { AlertIcon, RefreshIcon } from "./Icons";
import { Button, EmptyState } from "./ui";

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

const MAX_MESSAGE_LENGTH = 200;

function toSafeMessage(error: Error): string {
  const message = error.message.replace(/\s+/g, " ").trim();
  if (!message) return "Terjadi kesalahan yang tidak terduga.";
  return message.length > MAX_MESSAGE_LENGTH
    ? `${message.slice(0, MAX_MESSAGE_LENGTH).trimEnd()}…`
    : message;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: Error): void {
    console.error("ErrorBoundary menangkap error render:", error);
  }

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <div className="flex min-h-dvh items-center justify-center bg-canvas p-4">
        <div className="w-full max-w-md">
          <EmptyState
            icon={<AlertIcon size={20} className="text-danger" />}
            title="Terjadi kesalahan saat memuat tampilan"
            description={toSafeMessage(error)}
            action={
              <Button variant="primary" onClick={() => window.location.reload()}>
                <RefreshIcon size={14} />
                <span>Muat Ulang Halaman</span>
              </Button>
            }
          />
        </div>
      </div>
    );
  }
}
