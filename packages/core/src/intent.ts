import type { AiIntent } from "./contracts";

export const INTENT_TOOL_ALLOWLIST: Readonly<Record<AiIntent, readonly string[]>> = {
  capture_task: ["stage_task", "resolve_time_window", "get_planning_context"],
  clarify_task: ["get_planning_context", "resolve_time_window"],
  propose_preparation: ["get_planning_context", "propose_preparation_plan"],
  propose_plan: ["get_planning_context", "propose_plan"],
  explain_plan: ["explain_plan", "get_planning_context"],
  apply_plan: ["apply_plan"],
  record_outcome: ["record_outcome"],
  replan: ["get_planning_context", "replan"],
  schedule_reminder: ["schedule_reminder"],
  manage_preference: ["get_preference_memory", "update_preference"],
  export_data: ["export_data"],
  out_of_scope: []
};

export type OutOfScopeCategory =
  | "authoring_work"
  | "lms_submission"
  | "external_communication"
  | "arbitrary_browsing"
  | "system_execution"
  | "credential_storage"
  | "bulk_calendar_mutation";

export type IntentClassification =
  | {
      intent: Exclude<AiIntent, "out_of_scope">;
      allowed_tools: readonly string[];
      out_of_scope: null;
    }
  | {
      intent: "out_of_scope";
      allowed_tools: readonly [];
      out_of_scope: {
        category: OutOfScopeCategory;
        explanation: string;
        nearest_action: string;
      };
    };

type OutOfScopeRule = {
  category: OutOfScopeCategory;
  patterns: readonly RegExp[];
  explanation: string;
  nearest_action: string;
};

const OUT_OF_SCOPE_RULES: readonly OutOfScopeRule[] = [
  {
    category: "system_execution",
    patterns: [
      /\b(jalankan|eksekusi|run|exec|execute)\b.{0,30}\b(shell|bash|powershell|cmd|terminal|perintah\s+sistem|script)\b/i,
      /\b(raw\s+sql|drop\s+table|delete\s+from|select\s+\*\s+from|insert\s+into|sqlite3)\b/i,
      /\b(baca|hapus|tulis|akses|read|delete|write|access)\b.{0,30}\b(filesystem|file\s+sistem|\/etc\/|c:\\windows|rm\s+-rf)\b/i
    ],
    explanation:
      "MalamIn tidak menjalankan perintah shell, raw SQL, atau akses filesystem sembarang demi menjaga keamanan lokal.",
    nearest_action:
      "Gunakan MalamIn untuk mencatat kegiatan teknis atau menjadwalkan sesi pengerjaannya."
  },
  {
    category: "credential_storage",
    patterns: [
      /\b(simpan|ingat|catat|store|save|remember)\b.{0,30}\b(password|kata\s+sandi|sandi|passphrase|cookie)\b.{0,30}\b(lms|moodle|canvas|siakad|kuliah|akun)?\b/i,
      /\b(password|kata\s+sandi)\s+(lms|moodle|canvas)\b/i
    ],
    explanation:
      "MalamIn tidak menyimpan password LMS atau kredensial akun eksternal di dalam memori maupun catatan agent.",
    nearest_action:
      "Kamu bisa menempelkan daftar tugas atau deadline secara manual agar MalamIn menyusun draf dan langkah persiapannya."
  },
  {
    category: "lms_submission",
    patterns: [
      /\b(submit|kumpulkan|kumpul|upload|unggah|kirim|turn\s+in)\b.{0,30}\b(tugas|assignment|makalah|file|laporan|quiz|kuis)\b.{0,30}\b(ke\s+)?(lms|moodle|canvas|google\s+classroom|classroom|e-?learning)\b/i,
      /\b(submit|kumpulkan)\s+ke\s+(lms|moodle|canvas|classroom)\b/i
    ],
    explanation:
      "MalamIn hanya membantu merencanakan dan menyiapkan pekerjaanmu, bukan mengumpulkan atau men-submit tugas ke LMS atas namamu.",
    nearest_action:
      "Mau aku bantu pecah tugas itu menjadi langkah persiapan dan jadwalkan sesi fokus sebelum tenggatnya?"
  },
  {
    category: "external_communication",
    patterns: [
      /\b(kirim|send|balas|reply)\b.{0,30}\b(email|e-?mail|surel|whatsapp|wa|pesan|dm)\b/i,
      /\b(cari\s+(di\s+)?internet|search\s+the\s+web)\b.{0,30}\b(kirim|send|email)\b/i
    ],
    explanation:
      "MalamIn tidak mencari internet atau mengirim email/pesan atas namamu.",
    nearest_action:
      "Aku bisa mencatat kegiatan 'kirim email' sebagai draf tugas beserta pengingatnya setelah rencana disetujui."
  },
  {
    category: "arbitrary_browsing",
    patterns: [
      /\b(buka|open|browse|kunjungi|visit|scrape)\b.{0,25}\b(sembarang\s+website|website|situs|web\s+lain|url|http:\/\/|https:\/\/)\b/i
    ],
    explanation:
      "MalamIn tidak membuka atau menjelajahi situs web sembarang melalui agent.",
    nearest_action:
      "Kamu bisa menyalin informasi kegiatan atau tenggat yang relevan ke sini supaya aku bantu susun draf rencananya."
  },
  {
    category: "bulk_calendar_mutation",
    patterns: [
      /\b(ubah|hapus|edit|modify|delete|clear|wipe)\b.{0,20}\b(semua|seluruh|all)\b.{0,20}\b(kalender(?:ku|mu|nya)?|calendar|jadwal\s+kalender)\b/i
    ],
    explanation:
      "MalamIn tidak mengubah atau menghapus seluruh kalendermu secara massal tanpa pratinjau dan persetujuan eksplisit.",
    nearest_action:
      "Aku bisa membuat draf rencana atau penjadwalan ulang untuk ditinjau terlebih dahulu sebelum diterapkan."
  },
  {
    category: "authoring_work",
    patterns: [
      /\b(kerjakan|buatkan|tulis|tuliskan|selesaikan|karang|susunkan\s+isi)\b.{0,30}\b(makalah(?:ku|mu|nya)?|esai(?:ku|mu|nya)?|essay|paper|skripsi(?:ku|mu|nya)?|laporan(?:ku|mu|nya)?|jawaban(?:ku|mu|nya)?|seluruh\s+jawaban(?:nya)?|semua\s+soal|tugas\s+kuliah|slide\s+presentasi(?:nya)?|ppt|powerpoint)\b/i,
      /\b(buat|bikin)\s+(slide\s+presentasi(?:nya)?|presentasinya|makalah(?:ku|nya)?|esai(?:ku|nya)?|jawaban(?:nya)?)\b/i,
      /\b(write|do|complete|finish|solve|generate)\b.{0,25}\b(my\s+|the\s+)?(paper|essay|homework|assignment|all\s+answers|presentation\s+slides|slides|report)\b/i
    ],
    explanation:
      "Aku bisa bantu memecah pekerjaan itu menjadi langkah persiapan dan menjadwalkannya, tetapi isi pekerjaan atau presentasinya tetap kamu yang buat.",
    nearest_action:
      "Mau aku susun draf kegiatan beserta usulan langkah persiapannya dulu?"
  }
];

/**
 * Deterministic intent router (CORE_CONTRACTS.md §9).
 * Always runs BEFORE any LLM call or tool execution.
 */
export function classifyIntent(rawText: string): IntentClassification {
  const text = rawText.trim();

  for (const rule of OUT_OF_SCOPE_RULES) {
    if (rule.patterns.some((pattern) => pattern.test(text))) {
      return {
        intent: "out_of_scope",
        allowed_tools: [],
        out_of_scope: {
          category: rule.category,
          explanation: rule.explanation,
          nearest_action: rule.nearest_action
        }
      };
    }
  }

  if (/\b(export|ekspor)\b.{0,20}\b(data|json|backup)\b/i.test(text)) {
    return {
      intent: "export_data",
      allowed_tools: INTENT_TOOL_ALLOWLIST.export_data,
      out_of_scope: null
    };
  }

  if (/\b(replan|jadwal\s+ulang|ubah\s+rencana|geser\s+jadwal|terganggu|molor)\b/i.test(text)) {
    return {
      intent: "replan",
      allowed_tools: INTENT_TOOL_ALLOWLIST.replan,
      out_of_scope: null
    };
  }

  if (/\b(jelaskan|kenapa|mengapa|alasan)\b.{0,25}\b(rencana|jadwal|plan)\b/i.test(text)) {
    return {
      intent: "explain_plan",
      allowed_tools: INTENT_TOOL_ALLOWLIST.explain_plan,
      out_of_scope: null
    };
  }

  if (/\b(preferensi|preference|kebiasaan\s+belajar|jam\s+tidur|quiet\s+hours)\b/i.test(text)) {
    return {
      intent: "manage_preference",
      allowed_tools: INTENT_TOOL_ALLOWLIST.manage_preference,
      out_of_scope: null
    };
  }

  if (/\b(ingatkan|pengingat|reminder)\b/i.test(text) && !/\b(deadline|tenggat|presentasi|tugas|proyek|project|belajar|rapat)\b/i.test(text)) {
    return {
      intent: "schedule_reminder",
      allowed_tools: INTENT_TOOL_ALLOWLIST.schedule_reminder,
      out_of_scope: null
    };
  }

  if (/\b(langkah\s+persiapan|pecah\s+tugas|breakdown|preparation\s+steps)\b/i.test(text)) {
    return {
      intent: "propose_preparation",
      allowed_tools: INTENT_TOOL_ALLOWLIST.propose_preparation,
      out_of_scope: null
    };
  }

  return {
    intent: "capture_task",
    allowed_tools: INTENT_TOOL_ALLOWLIST.capture_task,
    out_of_scope: null
  };
}
