import { OpenAPIRegistry, OpenApiGeneratorV31, extendZodWithOpenApi } from "@asteasolutions/zod-to-openapi";
import {
  z,
  accountSchema,
  aiModelInfoSchema,
  aiModelsResponseSchema,
  aiConnectionTestRequestSchema,
  aiConnectionTestResponseSchema,
  aiProviderCredentialStatusSchema,
  aiProvidersResponseSchema,
  aiSelectionSchema,
  aiStatusResponseSchema,
  applyPlanRequestSchema,
  applyPlanResponseSchema,
  approvalSchema,
  approveAssistantProposalRequestSchema,
  approveAssistantProposalResponseSchema,
  assistantMessageSchema,
  assistantProposalDiffItemSchema,
  assistantProposalSchema,
  assistantScheduleChangeItemSchema,
  assistantScheduleDiffSchema,
  assistantSessionDetailSchema,
  assistantSessionExportSchema,
  assistantSessionListResponseSchema,
  assistantSessionSummarySchema,
  availabilitySchema,
  bootstrapSchema,
  calendarResponseSchema,
  changePinRequestSchema,
  resetAccountRequestSchema,
  resetAccountResponseSchema,
  captureClarificationQuestionSchema,
  capturePreparationProposalSchema,
  capturePreparationStepSchema,
  commitmentSchema,
  createAssistantSessionRequestSchema,
  createCommitmentSchema,
  createPairingTokenResponseSchema,
  exchangePairingTokenRequestSchema,
  createPlanDraftSchema,
  createPreparationProposalSchema,
  createReplanRequestSchema,
  createTaskDraftSchema,
  deleteAiCredentialResponseSchema,
  deviceSessionListSchema,
  deviceSessionSchema,
  errorEnvelopeSchema,
  finishFocusSessionResponseSchema,
  finishFocusSessionSchema,
  focusSessionListQuerySchema,
  focusSessionListResponseSchema,
  focusSessionSchema,
  loginSchema,
  authStatusResponseSchema,
  outcomeListQuerySchema,
  outcomeListResponseSchema,
  outcomeSchema,
  startFocusSessionSchema,
  pairDeviceSchema,
  pagedSchema,
  pathParamSchema,
  planDecisionRequestSchema,
  planDecisionResponseSchema,
  planDraftSchema,
  planRevisionSchema,
  planSessionSchema,
  preparationProposalSchema,
  preparationStepSchema,
  putAiCredentialRequestSchema,
  registerSchema,
  rejectAssistantProposalResponseSchema,
  reminderSchema,
  reviseAssistantProposalRequestSchema,
  reviseAssistantProposalResponseSchema,
  saveAvailabilitySchema,
  sendAssistantMessageRequestSchema,
  sendAssistantMessageResponseSchema,
  sessionResponseSchema,
  snoozeReminderSchema,
  tagSummarySchema,
  tagsListResponseSchema,
  taskDraftSchema,
  taskSchema,
  todayResponseSchema,
  updateCommitmentSchema,
  updatePreparationStepSchema,
  updateTaskDraftSchema,
  updateTaskSchema,
  undoAssistantProposalResponseSchema,
  type AnyZodType
} from "@malamin/core";
import {
  aiModelsQuerySchema,
  calendarQuerySchema,
  commitmentListQuerySchema,
  planRevisionListQuerySchema,
  reminderListQuerySchema,
  taskDraftListQuerySchema,
  taskListQuerySchema,
  todayQuerySchema
} from "./http/query";

extendZodWithOpenApi(z);

const errorResponses = {
  400: {
    description: "Permintaan tidak valid",
    content: { "application/json": { schema: errorEnvelopeSchema } }
  },
  401: {
    description: "Autentikasi diperlukan atau sesi berakhir",
    content: { "application/json": { schema: errorEnvelopeSchema } }
  },
  404: {
    description: "Resource tidak ditemukan",
    content: { "application/json": { schema: errorEnvelopeSchema } }
  },
  409: {
    description: "Konflik domain atau idempotensi",
    content: { "application/json": { schema: errorEnvelopeSchema } }
  },
  410: {
    description: "Draft rencana kedaluwarsa",
    content: { "application/json": { schema: errorEnvelopeSchema } }
  },
  412: {
    description: "Versi resource tidak cocok",
    content: { "application/json": { schema: errorEnvelopeSchema } }
  },
  422: {
    description: "Validasi gagal",
    content: { "application/json": { schema: errorEnvelopeSchema } }
  },
  429: {
    description: "Terlalu banyak percobaan",
    content: { "application/json": { schema: errorEnvelopeSchema } }
  },
  500: {
    description: "Kesalahan internal atau penyimpanan",
    content: { "application/json": { schema: errorEnvelopeSchema } }
  }
};

const json = (schema: AnyZodType) => ({
  content: { "application/json": { schema } }
});
const params = pathParamSchema;
const bearer = [{ bearerAuth: [] }];

export function buildOpenApiDocument() {
  const registry = new OpenAPIRegistry();

  registry.registerComponent("securitySchemes", "bearerAuth", {
    type: "http",
    scheme: "bearer"
  });

  const schemas: Record<string, AnyZodType> = {
    ErrorEnvelope: errorEnvelopeSchema,
    Account: accountSchema,
    SessionResponse: sessionResponseSchema,
    RegisterRequest: registerSchema,
    LoginRequest: loginSchema,
    ChangePinRequest: changePinRequestSchema,
    ResetAccountRequest: resetAccountRequestSchema,
    ResetAccountResponse: resetAccountResponseSchema,
    AuthStatusResponse: authStatusResponseSchema,
    PairDeviceRequest: pairDeviceSchema,
    DeviceSession: deviceSessionSchema,
    TagSummary: tagSummarySchema,
    TagsListResponse: tagsListResponseSchema,
    TaskDraft: taskDraftSchema,
    CreateTaskDraftRequest: createTaskDraftSchema,
    UpdateTaskDraftRequest: updateTaskDraftSchema,
    UpdateTaskRequest: updateTaskSchema,
    Task: taskSchema,
    Availability: availabilitySchema,
    SaveAvailabilityRequest: saveAvailabilitySchema,
    Commitment: commitmentSchema,
    CreateCommitmentRequest: createCommitmentSchema,
    UpdateCommitmentRequest: updateCommitmentSchema,
    Bootstrap: bootstrapSchema,
    PreparationStep: preparationStepSchema,
    PreparationProposal: preparationProposalSchema,
    CreatePreparationProposalRequest: createPreparationProposalSchema,
    UpdatePreparationStepRequest: updatePreparationStepSchema,
    PlanSession: planSessionSchema,
    PlanDraft: planDraftSchema,
    CreatePlanDraftRequest: createPlanDraftSchema,
    Approval: approvalSchema,
    PlanDecisionRequest: planDecisionRequestSchema,
    PlanDecisionResponse: planDecisionResponseSchema,
    ApplyPlanRequest: applyPlanRequestSchema,
    ApplyPlanResponse: applyPlanResponseSchema,
    CreateReplanRequest: createReplanRequestSchema,
    PlanRevision: planRevisionSchema,
    Reminder: reminderSchema,
    SnoozeReminderRequest: snoozeReminderSchema,
    FocusSession: focusSessionSchema,
    Outcome: outcomeSchema,
    StartFocusSessionRequest: startFocusSessionSchema,
    FinishFocusSessionRequest: finishFocusSessionSchema,
    FinishFocusSessionResponse: finishFocusSessionResponseSchema,
    FocusSessionListResponse: focusSessionListResponseSchema,
    OutcomeListResponse: outcomeListResponseSchema,
    TodayResponse: todayResponseSchema,
    CalendarResponse: calendarResponseSchema,
    AiProviderCredentialStatus: aiProviderCredentialStatusSchema,
    AiSelection: aiSelectionSchema,
    AiStatusResponse: aiStatusResponseSchema,
    AiProvidersResponse: aiProvidersResponseSchema,
    AiModelInfo: aiModelInfoSchema,
    AiModelsResponse: aiModelsResponseSchema,
    AiConnectionTestRequest: aiConnectionTestRequestSchema,
    AiConnectionTestResponse: aiConnectionTestResponseSchema,
    PutAiCredentialRequest: putAiCredentialRequestSchema,
    DeleteAiCredentialResponse: deleteAiCredentialResponseSchema,
    CaptureClarificationQuestion: captureClarificationQuestionSchema,
    CapturePreparationStep: capturePreparationStepSchema,
    CapturePreparationProposal: capturePreparationProposalSchema,
    AssistantProposalDiffItem: assistantProposalDiffItemSchema,
    AssistantScheduleChangeItem: assistantScheduleChangeItemSchema,
    AssistantScheduleDiff: assistantScheduleDiffSchema,
    AssistantProposal: assistantProposalSchema,
    AssistantMessage: assistantMessageSchema,
    AssistantSessionSummary: assistantSessionSummarySchema,
    AssistantSessionListResponse: assistantSessionListResponseSchema,
    AssistantSessionDetail: assistantSessionDetailSchema,
    CreateAssistantSessionRequest: createAssistantSessionRequestSchema,
    SendAssistantMessageRequest: sendAssistantMessageRequestSchema,
    SendAssistantMessageResponse: sendAssistantMessageResponseSchema,
    ApproveAssistantProposalRequest: approveAssistantProposalRequestSchema,
    ApproveAssistantProposalResponse: approveAssistantProposalResponseSchema,
    UndoAssistantProposalResponse: undoAssistantProposalResponseSchema,
    RejectAssistantProposalResponse: rejectAssistantProposalResponseSchema,
    ReviseAssistantProposalRequest: reviseAssistantProposalRequestSchema,
    ReviseAssistantProposalResponse: reviseAssistantProposalResponseSchema,
    AssistantSessionExport: assistantSessionExportSchema
  };
  for (const [name, schema] of Object.entries(schemas)) {
    registry.register(name, schema);
  }

  registry.registerPath({
    method: "get",
    path: "/v1/auth/status",
    tags: ["Auth"],
    summary: "Memeriksa apakah akun lokal sudah dibuat",
    responses: {
      200: { description: "Status akun lokal", ...json(authStatusResponseSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "post",
    path: "/v1/auth/register",
    tags: ["Auth"],
    summary: "Membuat akun lokal tunggal dan sesi awal",
    request: { body: { content: { "application/json": { schema: registerSchema } } } },
    responses: {
      201: { description: "Akun dan sesi dibuat", ...json(sessionResponseSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "post",
    path: "/v1/auth/sessions",
    tags: ["Auth"],
    summary: "Masuk dengan nama dan PIN",
    request: { body: { content: { "application/json": { schema: loginSchema } } } },
    responses: {
      201: { description: "Sesi dibuat", ...json(sessionResponseSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "delete",
    path: "/v1/auth/sessions/current",
    tags: ["Auth"],
    summary: "Mencabut sesi saat ini",
    security: bearer,
    responses: { 204: { description: "Sesi dicabut" }, ...errorResponses }
  });

  registry.registerPath({
    method: "post",
    path: "/v1/auth/change-pin",
    tags: ["Auth"],
    summary: "Mengganti PIN lokal akun (sesi aktif wajib)",
    security: bearer,
    request: { body: { content: { "application/json": { schema: changePinRequestSchema } } } },
    responses: { 204: { description: "PIN diganti" }, ...errorResponses }
  });

  registry.registerPath({
    method: "post",
    path: "/v1/auth/reset-account",
    tags: ["Auth"],
    summary: "Menghapus akun beserta seluruh data dan kredensial BYOK",
    security: bearer,
    request: { body: { content: { "application/json": { schema: resetAccountRequestSchema } } } },
    responses: {
      200: { description: "Akun direset", ...json(resetAccountResponseSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "post",
    path: "/v1/auth/pairing-tokens",
    tags: ["Auth"],
    summary: "Membuat token pairing perangkat sekali pakai",
    security: bearer,
    responses: {
      200: { description: "Token pairing dibuat", ...json(createPairingTokenResponseSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "post",
    path: "/v1/auth/pair",
    tags: ["Auth"],
    summary: "Menukar token pairing menjadi sesi perangkat",
    request: {
      body: { content: { "application/json": { schema: exchangePairingTokenRequestSchema } } }
    },
    responses: {
      201: { description: "Sesi perangkat dibuat", ...json(sessionResponseSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "get",
    path: "/v1/bootstrap",
    tags: ["Auth"],
    summary: "Memuat state awal aplikasi",
    security: bearer,
    responses: {
      200: { description: "State awal", ...json(bootstrapSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "post",
    path: "/v1/onboarding/complete",
    tags: ["Onboarding"],
    summary: "Menandai onboarding selesai",
    security: bearer,
    responses: {
      200: { description: "Akun diperbarui", ...json(accountSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "post",
    path: "/v1/onboarding/restart",
    tags: ["Onboarding"],
    summary: "Mengulang onboarding",
    security: bearer,
    responses: {
      200: { description: "Akun diperbarui", ...json(accountSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "get",
    path: "/v1/tags",
    tags: ["Tags"],
    summary: "Daftar tag yang digunakan pada Task aktif dan TaskDraft terbuka",
    security: bearer,
    responses: {
      200: { description: "Daftar tag terurut berdasarkan jumlah pemakaian", ...json(tagsListResponseSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "get",
    path: "/v1/task-drafts",
    tags: ["Task Drafts"],
    summary: "Daftar TaskDraft",
    security: bearer,
    request: { query: taskDraftListQuerySchema },
    responses: {
      200: { description: "Halaman TaskDraft", ...json(pagedSchema(taskDraftSchema)) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "post",
    path: "/v1/task-drafts",
    tags: ["Task Drafts"],
    summary: "Membuat TaskDraft manual",
    security: bearer,
    request: { body: { content: { "application/json": { schema: createTaskDraftSchema } } } },
    responses: {
      201: { description: "TaskDraft dibuat", ...json(taskDraftSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "get",
    path: "/v1/task-drafts/{id}",
    tags: ["Task Drafts"],
    summary: "Mengambil TaskDraft",
    security: bearer,
    request: { params: params("id") },
    responses: {
      200: { description: "TaskDraft", ...json(taskDraftSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "patch",
    path: "/v1/task-drafts/{id}",
    tags: ["Task Drafts"],
    summary: "Memperbarui TaskDraft",
    security: bearer,
    request: {
      params: params("id"),
      body: { content: { "application/json": { schema: updateTaskDraftSchema } } }
    },
    responses: {
      200: { description: "TaskDraft diperbarui", ...json(taskDraftSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "post",
    path: "/v1/task-drafts/{id}/stage",
    tags: ["Task Drafts"],
    summary: "Mengubah TaskDraft menjadi Task",
    security: bearer,
    request: { params: params("id") },
    responses: {
      201: { description: "Task dibuat", ...json(taskSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "get",
    path: "/v1/tasks",
    tags: ["Tasks"],
    summary: "Daftar Task",
    security: bearer,
    request: { query: taskListQuerySchema },
    responses: {
      200: { description: "Halaman Task", ...json(pagedSchema(taskSchema)) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "get",
    path: "/v1/tasks/{id}",
    tags: ["Tasks"],
    summary: "Mengambil Task",
    security: bearer,
    request: { params: params("id") },
    responses: {
      200: { description: "Task", ...json(taskSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "patch",
    path: "/v1/tasks/{id}",
    tags: ["Tasks"],
    summary: "Memperbarui Task",
    security: bearer,
    request: {
      params: params("id"),
      body: { content: { "application/json": { schema: updateTaskSchema } } }
    },
    responses: {
      200: { description: "Task diperbarui", ...json(taskSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "post",
    path: "/v1/tasks/{id}/archive",
    tags: ["Tasks"],
    summary: "Mengarsipkan Task",
    security: bearer,
    request: { params: params("id") },
    responses: {
      200: { description: "Task diarsipkan", ...json(taskSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "post",
    path: "/v1/tasks/{id}/complete",
    tags: ["Tasks"],
    summary: "Menyelesaikan Task",
    security: bearer,
    request: { params: params("id") },
    responses: {
      200: { description: "Task diselesaikan", ...json(taskSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "get",
    path: "/v1/availability",
    tags: ["Routine"],
    summary: "Mengambil availability dan quiet hours",
    security: bearer,
    responses: {
      200: { description: "Availability atau null", ...json(availabilitySchema.nullable()) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "put",
    path: "/v1/availability",
    tags: ["Routine"],
    summary: "Membuat atau memperbarui availability",
    security: bearer,
    request: {
      body: { content: { "application/json": { schema: saveAvailabilitySchema } } }
    },
    responses: {
      200: { description: "Availability tersimpan", ...json(availabilitySchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "get",
    path: "/v1/commitments",
    tags: ["Routine"],
    summary: "Daftar commitment",
    security: bearer,
    request: { query: commitmentListQuerySchema },
    responses: {
      200: { description: "Halaman commitment", ...json(pagedSchema(commitmentSchema)) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "post",
    path: "/v1/commitments",
    tags: ["Routine"],
    summary: "Membuat commitment",
    security: bearer,
    request: { body: { content: { "application/json": { schema: createCommitmentSchema } } } },
    responses: {
      201: { description: "Commitment dibuat", ...json(commitmentSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "patch",
    path: "/v1/commitments/{id}",
    tags: ["Routine"],
    summary: "Memperbarui commitment",
    security: bearer,
    request: {
      params: params("id"),
      body: { content: { "application/json": { schema: updateCommitmentSchema } } }
    },
    responses: {
      200: { description: "Commitment diperbarui", ...json(commitmentSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "post",
    path: "/v1/commitments/{id}/cancel",
    tags: ["Routine"],
    summary: "Membatalkan commitment",
    security: bearer,
    request: { params: params("id") },
    responses: {
      200: { description: "Commitment dibatalkan", ...json(commitmentSchema) },
      ...errorResponses
    }
  });


  registry.registerPath({
    method: "get",
    path: "/v1/devices",
    tags: ["Devices"],
    summary: "Daftar device session",
    security: bearer,
    responses: {
      200: {
        description: "Device session",
        ...json(deviceSessionListSchema)
      },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "post",
    path: "/v1/devices/pair",
    tags: ["Devices"],
    summary: "Pairing device dengan nama dan PIN",
    request: { body: { content: { "application/json": { schema: pairDeviceSchema } } } },
    responses: {
      201: { description: "Sesi device dibuat", ...json(sessionResponseSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "delete",
    path: "/v1/devices/{deviceSessionId}",
    tags: ["Devices"],
    summary: "Mencabut device session",
    security: bearer,
    request: { params: params("deviceSessionId") },
    responses: { 204: { description: "Device session dicabut" }, ...errorResponses }
  });

  // --- Planning, Approval, Replan, Revisions, Reminders ---

  registry.registerPath({
    method: "post",
    path: "/v1/preparation-proposals",
    tags: ["Planning"],
    summary: "Membuat proposal langkah persiapan editable",
    security: bearer,
    request: {
      body: { content: { "application/json": { schema: createPreparationProposalSchema } } }
    },
    responses: {
      201: { description: "Proposal persiapan dibuat", ...json(preparationProposalSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "patch",
    path: "/v1/preparation-steps/{stepId}",
    tags: ["Planning"],
    summary: "Mengubah langkah persiapan sebelum approval",
    security: bearer,
    request: {
      params: params("stepId"),
      body: { content: { "application/json": { schema: updatePreparationStepSchema } } }
    },
    responses: {
      200: { description: "Langkah persiapan diperbarui", ...json(preparationStepSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "post",
    path: "/v1/plans/drafts",
    tags: ["Planning"],
    summary: "Menghitung PlanDraft deterministik",
    security: bearer,
    request: {
      body: { content: { "application/json": { schema: createPlanDraftSchema } } }
    },
    responses: {
      201: { description: "PlanDraft dibuat", ...json(planDraftSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "get",
    path: "/v1/plans/drafts/{draftId}",
    tags: ["Planning"],
    summary: "Mengambil pratinjau PlanDraft",
    security: bearer,
    request: { params: params("draftId") },
    responses: {
      200: { description: "PlanDraft", ...json(planDraftSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "post",
    path: "/v1/plans/drafts/{draftId}/decision",
    tags: ["Planning"],
    summary: "Menyetujui, meminta perubahan, atau menolak PlanDraft",
    security: bearer,
    request: {
      params: params("draftId"),
      body: { content: { "application/json": { schema: planDecisionRequestSchema } } }
    },
    responses: {
      200: { description: "Keputusan dicatat", ...json(planDecisionResponseSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "post",
    path: "/v1/plans/drafts/{draftId}/apply",
    tags: ["Planning"],
    summary: "Memvalidasi ulang dan menerapkan PlanDraft secara atomik",
    security: bearer,
    request: {
      params: params("draftId"),
      body: { content: { "application/json": { schema: applyPlanRequestSchema } } }
    },
    responses: {
      201: { description: "PlanRevision aktif dibuat", ...json(applyPlanResponseSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "post",
    path: "/v1/replans",
    tags: ["Planning"],
    summary: "Membuat PlanDraft baru untuk penjadwalan ulang",
    security: bearer,
    request: {
      body: { content: { "application/json": { schema: createReplanRequestSchema } } }
    },
    responses: {
      201: { description: "PlanDraft replan dibuat", ...json(planDraftSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "get",
    path: "/v1/plan-revisions",
    tags: ["Planning"],
    summary: "Daftar histori PlanRevision",
    security: bearer,
    request: { query: planRevisionListQuerySchema },
    responses: {
      200: { description: "Halaman PlanRevision", ...json(pagedSchema(planRevisionSchema)) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "get",
    path: "/v1/plan-revisions/{revisionId}",
    tags: ["Planning"],
    summary: "Detail PlanRevision",
    security: bearer,
    request: { params: params("revisionId") },
    responses: {
      200: { description: "PlanRevision", ...json(planRevisionSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "get",
    path: "/v1/reminders",
    tags: ["Reminders"],
    summary: "Daftar reminder turunan dari approved plan",
    security: bearer,
    request: { query: reminderListQuerySchema },
    responses: {
      200: { description: "Halaman Reminder", ...json(pagedSchema(reminderSchema)) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "post",
    path: "/v1/reminders/{reminderId}/snooze",
    tags: ["Reminders"],
    summary: "Menunda reminder tanpa mengubah jadwal",
    security: bearer,
    request: {
      params: params("reminderId"),
      body: { content: { "application/json": { schema: snoozeReminderSchema } } }
    },
    responses: {
      200: { description: "Reminder ditunda", ...json(reminderSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "post",
    path: "/v1/reminders/{reminderId}/dismiss",
    tags: ["Reminders"],
    summary: "Menutup reminder tanpa menyelesaikan Task",
    security: bearer,
    request: { params: params("reminderId") },
    responses: {
      200: { description: "Reminder ditutup", ...json(reminderSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "get",
    path: "/v1/focus-sessions",
    tags: ["Lifecycle"],
    summary: "Daftar sesi fokus",
    security: bearer,
    request: { query: focusSessionListQuerySchema },
    responses: {
      200: { description: "Daftar sesi fokus", ...json(focusSessionListResponseSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "post",
    path: "/v1/focus-sessions",
    tags: ["Lifecycle"],
    summary: "Memulai sesi fokus untuk satu kegiatan",
    security: bearer,
    request: {
      body: { content: { "application/json": { schema: startFocusSessionSchema } } }
    },
    responses: {
      201: { description: "Sesi fokus dimulai", ...json(focusSessionSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "post",
    path: "/v1/focus-sessions/{focusSessionId}/finish",
    tags: ["Lifecycle"],
    summary: "Menyelesaikan sesi fokus dan mencatat outcome",
    security: bearer,
    request: {
      params: params("focusSessionId"),
      body: { content: { "application/json": { schema: finishFocusSessionSchema } } }
    },
    responses: {
      200: { description: "Outcome tercatat", ...json(finishFocusSessionResponseSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "post",
    path: "/v1/focus-sessions/{focusSessionId}/cancel",
    tags: ["Lifecycle"],
    summary: "Membatalkan sesi fokus tanpa outcome",
    security: bearer,
    request: { params: params("focusSessionId") },
    responses: {
      200: { description: "Sesi fokus dibatalkan", ...json(focusSessionSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "get",
    path: "/v1/outcomes",
    tags: ["Lifecycle"],
    summary: "Riwayat outcome",
    security: bearer,
    request: { query: outcomeListQuerySchema },
    responses: {
      200: { description: "Daftar outcome", ...json(outcomeListResponseSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "get",
    path: "/v1/today",
    tags: ["Views"],
    summary: "Ringkasan Hari Ini: prioritas, sesi berikutnya, progres, dan komitmen terdekat",
    security: bearer,
    request: { query: todayQuerySchema },
    responses: {
      200: { description: "Ringkasan Hari Ini", ...json(todayResponseSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "get",
    path: "/v1/calendar",
    tags: ["Views"],
    summary: "Tampilan Kalender: komitmen, sesi terencana, deadline, dan task belum terjadwal",
    security: bearer,
    request: { query: calendarQuerySchema },
    responses: {
      200: { description: "Data Kalender", ...json(calendarResponseSchema) },
      ...errorResponses
    }
  });

  // --- BYOK AI Settings & Natural-Language Capture ---

  registry.registerPath({
    method: "get",
    path: "/v1/ai/status",
    tags: ["AI"],
    summary: "Status provider AI terkonfigurasi dan pilihan aktif (tanpa secret)",
    security: bearer,
    responses: {
      200: { description: "Status AI", ...json(aiStatusResponseSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "get",
    path: "/v1/ai/providers",
    tags: ["AI"],
    summary: "Daftar provider AI dari katalog pi-ai",
    security: bearer,
    responses: {
      200: { description: "Daftar provider", ...json(aiProvidersResponseSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "get",
    path: "/v1/ai/models",
    tags: ["AI"],
    summary: "Daftar model chat untuk provider tertentu",
    security: bearer,
    request: { query: aiModelsQuerySchema },
    responses: {
      200: { description: "Daftar model provider", ...json(aiModelsResponseSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "post",
    path: "/v1/ai/test-connection",
    tags: ["AI"],
    summary: "Menguji kredensial dan akses model dengan permintaan provider minimal",
    security: bearer,
    request: {
      body: { content: { "application/json": { schema: aiConnectionTestRequestSchema } } }
    },
    responses: {
      200: { description: "Hasil uji koneksi tanpa output provider atau secret", ...json(aiConnectionTestResponseSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "put",
    path: "/v1/ai/credentials/{provider}",
    tags: ["AI"],
    summary: "Menyimpan BYOK API key terenkripsi untuk provider (hanya mengembalikan status)",
    security: bearer,
    request: {
      params: params("provider"),
      body: { content: { "application/json": { schema: putAiCredentialRequestSchema } } }
    },
    responses: {
      200: { description: "Status konfigurasi provider", ...json(aiProviderCredentialStatusSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "delete",
    path: "/v1/ai/credentials/{provider}",
    tags: ["AI"],
    summary: "Menghapus BYOK credential dan wrapped key untuk provider",
    security: bearer,
    request: { params: params("provider") },
    responses: {
      200: { description: "Credential dihapus", ...json(deleteAiCredentialResponseSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "put",
    path: "/v1/ai/selection",
    tags: ["AI"],
    summary: "Menetapkan pilihan provider dan model AI aktif",
    security: bearer,
    request: {
      body: { content: { "application/json": { schema: aiSelectionSchema } } }
    },
    responses: {
      200: { description: "Pilihan AI disimpan", ...json(aiSelectionSchema) },
      ...errorResponses
    }
  });


  // --- AI-first capture sessions ---

  const streamQuery = z.object({ stream: z.enum(["true", "false"]).optional() });

  const agentCaptureQuestionSchema = z.object({
    id: z.string(),
    code: z.string(),
    question: z.string(),
    field: z.string(),
    options: z.array(z.string()).optional()
  });
  const agentCaptureProposalSchema = z.object({
    title: z.string(),
    tags: z.array(z.string()),
    deadline: z.string().nullable(),
    start_at: z.string().nullable(),
    end_at: z.string().nullable(),
    estimate_minutes: z.number().nullable(),
    priority: z.string(),
    notes: z.string(),
    assumptions: z.array(z.string()),
    steps: z.array(
      z.object({
        title: z.string(),
        description: z.string().nullable(),
        estimated_minutes: z.number(),
        order: z.number()
      })
    ),
    unified: z.unknown().optional()
  });
  const agentCaptureSessionSchema = z.object({
    session_id: z.string(),
    status: z.enum([
      "waiting_for_user",
      "waiting_for_confirmation",
      "completed",
      "failed",
      "cancelled"
    ]),
    questions: z.array(agentCaptureQuestionSchema),
    proposal: agentCaptureProposalSchema.nullable(),
    result: z.unknown().nullable(),
    error: z.object({ code: z.string().optional(), message: z.string().optional() }).nullable(),
    unified: z.unknown().optional()
  });

  registry.registerPath({
    method: "post",
    path: "/v1/agent/capture-sessions",
    tags: ["Captures"],
    summary: "Mulai sesi capture AI-first; pertanyaan/konfirmasi tampil sebagai popup",
    security: bearer,
    request: {
      query: streamQuery,
      body: {
        content: {
          "application/json": {
            schema: z.object({ text: z.string(), timezone: z.string() })
          }
        }
      }
    },
    responses: {
      200: { description: "Sesi menunggu jawaban atau konfirmasi", ...json(agentCaptureSessionSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "post",
    path: "/v1/agent/capture-sessions/{sessionId}/answers",
    tags: ["Captures"],
    summary: "Kembalikan jawaban popup ke agen AI yang sama",
    security: bearer,
    request: {
      query: streamQuery,
      params: z.object({ sessionId: z.string() }),
      body: {
        content: {
          "application/json": {
            schema: z.object({ answers: z.record(z.string(), z.string()) })
          }
        }
      }
    },
    responses: {
      200: { description: "Agen melanjutkan percakapan", ...json(agentCaptureSessionSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "post",
    path: "/v1/agent/capture-sessions/{sessionId}/confirm",
    tags: ["Captures"],
    summary: "Setujui proposal; penerapan deterministik tanpa memanggil LLM",
    security: bearer,
    request: {
      params: z.object({ sessionId: z.string() }),
      body: {
        content: { "application/json": { schema: z.object({ approved: z.boolean() }) } }
      }
    },
    responses: {
      200: { description: "Hasil penyimpanan oleh agen", ...json(agentCaptureSessionSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "post",
    path: "/v1/agent/capture-sessions/{sessionId}/revise",
    tags: ["Captures"],
    summary: "Revisi proposal dengan konteks percakapan penuh (mendukung SSE stream=true)",
    security: bearer,
    request: {
      query: streamQuery,
      params: z.object({ sessionId: z.string() }),
      body: {
        content: { "application/json": { schema: z.object({ instruction: z.string() }) } }
      }
    },
    responses: {
      200: { description: "Proposal hasil revisi", ...json(agentCaptureSessionSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "post",
    path: "/v1/agent/capture-sessions/{sessionId}/escalate",
    tags: ["Captures"],
    summary: "Lanjutkan sesi Quick Prompt ke Chat dengan transkrip dan usulan aktif",
    security: bearer,
    request: { params: z.object({ sessionId: z.string() }) },
    responses: {
      201: {
        description: "Sesi asisten baru berisi konteks Quick Prompt",
        ...json(
          z.object({
            assistant_session_id: z.string(),
            title: z.string(),
            proposal_ids: z.array(z.string()).optional(),
            pending_tool_call_id: z.string().nullable().optional()
          })
        )
      },
      ...errorResponses
    }
  });


  // --- Assistant Sessions & Diff Approval Cards ---

  registry.registerPath({
    method: "get",
    path: "/v1/assistant/sessions",
    tags: ["Assistant"],
    summary: "Daftar sesi konsultasi asisten milik akun lokal",
    security: bearer,
    responses: {
      200: { description: "Daftar sesi asisten", ...json(assistantSessionListResponseSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "post",
    path: "/v1/assistant/sessions",
    tags: ["Assistant"],
    summary: "Membuat sesi konsultasi asisten baru",
    security: bearer,
    request: {
      body: { content: { "application/json": { schema: createAssistantSessionRequestSchema } } }
    },
    responses: {
      201: { description: "Sesi asisten dibuat", ...json(assistantSessionSummarySchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "get",
    path: "/v1/assistant/sessions/{sessionId}",
    tags: ["Assistant"],
    summary: "Memuat detail sesi asisten beserta riwayat pesan dan kartu usulan",
    security: bearer,
    request: { params: params("sessionId") },
    responses: {
      200: { description: "Detail sesi asisten", ...json(assistantSessionDetailSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "delete",
    path: "/v1/assistant/sessions/{sessionId}",
    tags: ["Assistant"],
    summary: "Menghapus sesi asisten beserta pesan dan usulannya",
    security: bearer,
    request: { params: params("sessionId") },
    responses: {
      204: { description: "Sesi asisten dihapus" },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "get",
    path: "/v1/assistant/sessions/{sessionId}/export",
    tags: ["Assistant"],
    summary: "Ekspor JSON aman sesi asisten tanpa secret",
    security: bearer,
    request: { params: params("sessionId") },
    responses: {
      200: { description: "Ekspor sesi asisten", ...json(assistantSessionExportSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "post",
    path: "/v1/assistant/sessions/{sessionId}/messages",
    tags: ["Assistant"],
    summary: "Mengirim pesan konsultasi ke asisten (mendukung SSE stream=true)",
    security: bearer,
    request: {
      query: z.object({ stream: z.enum(["true", "false"]).optional() }),
      params: params("sessionId"),
      body: { content: { "application/json": { schema: sendAssistantMessageRequestSchema } } }
    },
    responses: {
      200: { description: "Balasan asisten beserta kartu usulan diff", ...json(sendAssistantMessageResponseSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "post",
    path: "/v1/assistant/proposals/{proposalId}/approve",
    tags: ["Assistant"],
    summary: "Menyetujui dan menerapkan kartu usulan asisten secara atomik",
    security: bearer,
    request: {
      params: params("proposalId"),
      body: { content: { "application/json": { schema: approveAssistantProposalRequestSchema } } }
    },
    responses: {
      200: { description: "Usulan diterapkan", ...json(approveAssistantProposalResponseSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "post",
    path: "/v1/assistant/proposals/{proposalId}/undo",
    tags: ["Assistant"],
    summary: "Membatalkan perubahan aman yang masih berlaku dengan Undo",
    security: bearer,
    request: {
      params: params("proposalId")
    },
    responses: {
      200: { description: "Perubahan dibatalkan", ...json(undoAssistantProposalResponseSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "post",
    path: "/v1/assistant/proposals/{proposalId}/reject",
    tags: ["Assistant"],
    summary: "Menolak kartu usulan asisten tanpa mengubah data",
    security: bearer,
    request: {
      params: params("proposalId")
    },
    responses: {
      200: { description: "Usulan ditolak", ...json(rejectAssistantProposalResponseSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "post",
    path: "/v1/assistant/proposals/{proposalId}/revise",
    tags: ["Assistant"],
    summary: "Merevisi waktu jadwal pada kartu usulan jadwal ulang dengan pinned_sessions",
    security: bearer,
    request: {
      params: params("proposalId"),
      body: { content: { "application/json": { schema: reviseAssistantProposalRequestSchema } } }
    },
    responses: {
      200: { description: "Kartu usulan baru hasil revisi dibuat", ...json(reviseAssistantProposalResponseSchema) },
      ...errorResponses
    }
  });

  const document = new OpenApiGeneratorV31(registry.definitions).generateDocument({
    openapi: "3.1.0",
    info: {
      title: "MalamIn API",
      version: "1.0.0",
      description:
        "Kontrak HTTP MalamIn: akun lokal, Tag, TaskDraft, Task, rutinitas, resolusi waktu, device session, deterministic planning, approval, revision, reminder, Hari Ini/Kalender, BYOK AI settings, natural-language capture, dan sesi asisten konsultasi."
    },
    // URL relatif: Swagger UI menyelesaikan request ke origin tempat /docs dibuka,
    // jadi "Try it out" benar di localhost maupun di belakang reverse proxy.
    servers: [{ url: "/" }],
    tags: [
      { name: "Auth" },
      { name: "Onboarding" },
      { name: "Tags" },
      { name: "Task Drafts" },
      { name: "Tasks" },
      { name: "Routine" },
      { name: "Time" },
      { name: "Devices" },
      { name: "Planning" },
      { name: "Reminders" },
      { name: "Lifecycle" },
      { name: "Views" },
      { name: "AI" },
      { name: "Captures" },
      { name: "Assistant" }
    ]
  });

  type HeaderParameter = {
    name: string;
    in: "header";
    required: boolean;
    description: string;
    schema: { type: "string" };
  };
  type OperationLike = {
    operationId?: string;
    "x-order"?: number;
    parameters?: HeaderParameter[];
    responses?: Record<
      string,
      { headers?: Record<string, { description: string; schema: { type: string } }> }
    >;
  };
  type DocumentLike = {
    paths: Record<string, Record<string, OperationLike>>;
  };

  const doc = document as unknown as DocumentLike;
  const tokenIssuingPaths: Record<string, true> = {
    "/v1/auth/register": true,
    "/v1/auth/sessions": true,
    "/v1/devices/pair": true,
    "/v1/auth/pair": true
  };
  const ifMatchSuffixes = [
    "/archive",
    "/stage",
    "/cancel",
    "/onboarding/complete",
    "/onboarding/restart",
    "/snooze",
    "/dismiss",
    "/complete",
    "/finish"
  ];
  // Only operations whose handler actually sets an ETag response header.
  const etagOperations: Record<string, true> = {
    "get /v1/availability": true,
    "put /v1/availability": true,
    "post /v1/commitments": true,
    "patch /v1/commitments/{id}": true,
    "post /v1/commitments/{id}/cancel": true,
    "post /v1/focus-sessions": true,
    "post /v1/focus-sessions/{focusSessionId}/finish": true,
    "post /v1/focus-sessions/{focusSessionId}/cancel": true,
    "get /v1/tasks/{id}": true,
    "patch /v1/tasks/{id}": true,
    "post /v1/tasks/{id}/archive": true,
    "post /v1/tasks/{id}/complete": true,
    "post /v1/task-drafts": true,
    "get /v1/task-drafts/{id}": true,
    "patch /v1/task-drafts/{id}": true,
    "post /v1/task-drafts/{id}/stage": true,
    "post /v1/reminders/{reminderId}/snooze": true,
    "post /v1/reminders/{reminderId}/dismiss": true,
    "post /v1/preparation-proposals": true,
    "patch /v1/preparation-steps/{stepId}": true,
    "post /v1/plans/drafts": true,
    "get /v1/plans/drafts/{draftId}": true,
    "post /v1/plans/drafts/{draftId}/decision": true,
    "post /v1/plans/drafts/{draftId}/apply": true,
    "post /v1/replans": true,
    "get /v1/plan-revisions/{revisionId}": true,
    "post /v1/onboarding/complete": true,
    "post /v1/onboarding/restart": true
  };

  const addParameter = (
    operation: OperationLike,
    name: string,
    required: boolean,
    description: string
  ) => {
    operation.parameters ??= [];
    if (operation.parameters.some((parameter) => parameter.name === name)) return;
    operation.parameters.push({
      name,
      in: "header",
      required,
      description,
      schema: { type: "string" }
    });
  };

  const operationIdFor = (method: string, path: string): string => {
    const name = path
      .split("/")
      .filter(Boolean)
      .filter((segment) => segment !== "v1")
      .map((segment) =>
        segment
          .replace(/[{}]/g, "")
          .split(/[^A-Za-z0-9]+/)
          .filter(Boolean)
          .map((part) => `${part[0]?.toUpperCase() ?? ""}${part.slice(1)}`)
          .join("")
      )
      .join("");
    return `${method}${name}`;
  };

  let flowOrder = 0;
  for (const [path, pathItem] of Object.entries(doc.paths)) {
    for (const [method, operation] of Object.entries(pathItem)) {
      if (!["get", "post", "patch", "put", "delete"].includes(method)) continue;
      operation["x-order"] ??= flowOrder;
      flowOrder += 1;
      operation.operationId ??= operationIdFor(method, path);

      if (
        (["post", "patch", "put"].includes(method) && !tokenIssuingPaths[path]) ||
        (method === "delete" &&
          (path === "/v1/ai/credentials/{provider}" ||
            path === "/v1/assistant/sessions/{sessionId}"))
      ) {
        addParameter(
          operation,
          "Idempotency-Key",
          true,
          "Kunci idempotensi unik untuk replay aman pada mutasi."
        );
      }
      if (path === "/v1/availability" && method === "put") {
        // Create uses If-None-Match: *, update uses If-Match.
        addParameter(
          operation,
          "If-Match",
          false,
          "ETag versi availability terakhir; wajib bila availability sudah ada."
        );
        addParameter(
          operation,
          "If-None-Match",
          false,
          "Gunakan * untuk membuat availability pertama kali."
        );
      } else if (
        (["patch", "put"].includes(method) && !path.startsWith("/v1/ai/")) ||
        (method === "post" && ifMatchSuffixes.some((suffix) => path.endsWith(suffix)))
      ) {
        addParameter(
          operation,
          "If-Match",
          true,
          "ETag versi resource terakhir yang dibaca client."
        );
      }

      for (const [status, response] of Object.entries(operation.responses ?? {})) {
        response.headers ??= {};
        response.headers["X-Request-Id"] = {
          description: "Request ID untuk tracing.",
          schema: { type: "string" }
        };
        if (
          (status === "200" || status === "201") &&
          etagOperations[`${method} ${path}`]
        ) {
          response.headers.ETag = {
            description: "Versi resource terbaru.",
            schema: { type: "string" }
          };
        }
      }
    }
  }

  return document;
}
