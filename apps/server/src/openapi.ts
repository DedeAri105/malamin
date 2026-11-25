import { OpenAPIRegistry, OpenApiGeneratorV31, extendZodWithOpenApi } from "@asteasolutions/zod-to-openapi";
import {
  z,
  accountSchema,
  areaSchema,
  availabilitySchema,
  bootstrapSchema,
  commitmentSchema,
  createAreaSchema,
  createCommitmentSchema,
  createTaskDraftSchema,
  deviceSessionListSchema,
  deviceSessionSchema,
  errorEnvelopeSchema,
  loginSchema,
  pairDeviceSchema,
  pagedSchema,
  pathParamSchema,
  registerSchema,
  saveAvailabilitySchema,
  sessionResponseSchema,
  taskDraftSchema,
  taskSchema,
  timeResolutionRequestSchema,
  timeResolutionSchema,
  updateAreaSchema,
  updateCommitmentSchema,
  updateTaskDraftSchema,
  type AnyZodType
} from "@malamin/core";
import {
  areaListQuerySchema,
  commitmentListQuerySchema,
  taskDraftListQuerySchema,
  taskListQuerySchema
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
    PairDeviceRequest: pairDeviceSchema,
    DeviceSession: deviceSessionSchema,
    Area: areaSchema,
    CreateAreaRequest: createAreaSchema,
    UpdateAreaRequest: updateAreaSchema,
    TaskDraft: taskDraftSchema,
    CreateTaskDraftRequest: createTaskDraftSchema,
    UpdateTaskDraftRequest: updateTaskDraftSchema,
    Task: taskSchema,
    Availability: availabilitySchema,
    SaveAvailabilityRequest: saveAvailabilitySchema,
    Commitment: commitmentSchema,
    CreateCommitmentRequest: createCommitmentSchema,
    UpdateCommitmentRequest: updateCommitmentSchema,
    TimeResolutionRequest: timeResolutionRequestSchema,
    TimeResolution: timeResolutionSchema,
    Bootstrap: bootstrapSchema
  };
  for (const [name, schema] of Object.entries(schemas)) {
    registry.register(name, schema);
  }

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
    path: "/v1/areas",
    tags: ["Areas"],
    summary: "Daftar Area",
    security: bearer,
    request: { query: areaListQuerySchema },
    responses: {
      200: { description: "Halaman Area", ...json(pagedSchema(areaSchema)) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "post",
    path: "/v1/areas",
    tags: ["Areas"],
    summary: "Membuat Area",
    security: bearer,
    request: { body: { content: { "application/json": { schema: createAreaSchema } } } },
    responses: {
      201: { description: "Area dibuat", ...json(areaSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "patch",
    path: "/v1/areas/{id}",
    tags: ["Areas"],
    summary: "Memperbarui Area",
    security: bearer,
    request: {
      params: params("id"),
      body: { content: { "application/json": { schema: updateAreaSchema } } }
    },
    responses: {
      200: { description: "Area diperbarui", ...json(areaSchema) },
      ...errorResponses
    }
  });

  registry.registerPath({
    method: "post",
    path: "/v1/areas/{id}/archive",
    tags: ["Areas"],
    summary: "Mengarsipkan Area",
    security: bearer,
    request: { params: params("id") },
    responses: {
      200: { description: "Area diarsipkan", ...json(areaSchema) },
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
    method: "post",
    path: "/v1/time-resolutions",
    tags: ["Time"],
    summary: "Menyelesaikan ekspresi waktu deterministik",
    security: bearer,
    request: {
      body: { content: { "application/json": { schema: timeResolutionRequestSchema } } }
    },
    responses: {
      201: { description: "Hasil resolusi waktu", ...json(timeResolutionSchema) },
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

  const document = new OpenApiGeneratorV31(registry.definitions).generateDocument({
    openapi: "3.1.0",
    info: {
      title: "MalamIn API",
      version: "1.0.0",
      description:
        "Kontrak HTTP M1 MalamIn: akun lokal, Area, TaskDraft, Task, rutinitas, resolusi waktu, dan device session."
    },
    servers: [{ url: "http://127.0.0.1:3040" }],
    tags: [
      { name: "Auth" },
      { name: "Onboarding" },
      { name: "Areas" },
      { name: "Task Drafts" },
      { name: "Tasks" },
      { name: "Routine" },
      { name: "Time" },
      { name: "Devices" }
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
    parameters?: HeaderParameter[];
    responses?: Record<
      string,
      { headers?: Record<string, { description: string; schema: { type: "string" } }> }
    >;
  };
  type DocumentLike = {
    paths: Record<string, Record<string, OperationLike>>;
  };

  const doc = document as unknown as DocumentLike;
  const tokenIssuingPaths: Record<string, true> = {
    "/v1/auth/register": true,
    "/v1/auth/sessions": true,
    "/v1/devices/pair": true
  };
  const ifMatchSuffixes = ["/archive", "/stage", "/cancel", "/onboarding/complete", "/onboarding/restart"];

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

  for (const [path, pathItem] of Object.entries(doc.paths)) {
    for (const [method, operation] of Object.entries(pathItem)) {
      if (!["get", "post", "patch", "put", "delete"].includes(method)) continue;

      if (["post", "patch", "put"].includes(method) && !tokenIssuingPaths[path]) {
        addParameter(
          operation,
          "Idempotency-Key",
          true,
          "Kunci idempotensi unik untuk replay aman pada mutasi."
        );
      }
      if (
        ["patch", "put"].includes(method) ||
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
        if (status === "200" || status === "201") {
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
