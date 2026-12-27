export type SessionTaskState = {
  goal: string;
  latestCorrection: string;
  prohibitions: string[];
  evidenceIds: string[];
  todos: string[];
  updatedAt: string;
};

export type SessionInterruptRecord = {
  runId: string;
  reason: "stopped" | "error" | "disconnected";
  goal: string;
  evidenceVersions: Record<string, string>;
  completedSteps: string[];
  todos: string[];
  receipts: Array<{
    toolCallId: string;
    name: string;
    status: "completed" | "unknown";
  }>;
  interruptedAt: string;
};

export type FailureHint = {
  code:
    | "auth"
    | "model_unavailable"
    | "context_overflow"
    | "timeout"
    | "network"
    | "unknown";
  nextStep: string;
};

export type PrivacyDestinationsResponse = {
  destinations: string[];
  credentialStore: {
    kind: "file";
    path: string;
    recommendation: string;
  };
};
