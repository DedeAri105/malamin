import { dlopen, FFIType, ptr, toArrayBuffer, type Pointer } from "bun:ffi";

/**
 * Key-wrapping abstraction for BYOK credential storage.
 * On Windows, the default implementation uses native Windows DPAPI
 * (`CryptProtectData` / `CryptUnprotectData` in `crypt32.dll`) scoped to the
 * current Windows user with `CRYPTPROTECT_UI_FORBIDDEN`.
 */
export interface KeyProtector {
  protect(plaintext: Uint8Array): Uint8Array;
  unprotect(ciphertext: Uint8Array): Uint8Array;
}

const CRYPTPROTECT_UI_FORBIDDEN = 0x00000001;
const DPAPI_ENTROPY = new TextEncoder().encode("malamin-byok-credential-store-v1");

type DpapiSymbols = {
  CryptProtectData: (
    dataIn: Pointer,
    description: Pointer | null,
    optionalEntropy: Pointer | null,
    reserved: Pointer | null,
    promptStruct: Pointer | null,
    flags: number,
    dataOut: Pointer
  ) => number;
  CryptUnprotectData: (
    dataIn: Pointer,
    descriptionOut: Pointer | null,
    optionalEntropy: Pointer | null,
    reserved: Pointer | null,
    promptStruct: Pointer | null,
    flags: number,
    dataOut: Pointer
  ) => number;
};

type Kernel32Symbols = {
  LocalFree: (mem: Pointer) => Pointer | null;
};

let cachedDpapi: { crypt32: DpapiSymbols; kernel32: Kernel32Symbols } | null = null;

function loadWindowsDpapi(): { crypt32: DpapiSymbols; kernel32: Kernel32Symbols } {
  if (cachedDpapi) return cachedDpapi;
  if (process.platform !== "win32") {
    throw new Error("Windows DPAPI hanya tersedia pada sistem operasi Windows.");
  }

  const crypt32 = dlopen("crypt32.dll", {
    CryptProtectData: {
      args: [
        FFIType.ptr,
        FFIType.ptr,
        FFIType.ptr,
        FFIType.ptr,
        FFIType.ptr,
        FFIType.u32,
        FFIType.ptr
      ],
      returns: FFIType.i32
    },
    CryptUnprotectData: {
      args: [
        FFIType.ptr,
        FFIType.ptr,
        FFIType.ptr,
        FFIType.ptr,
        FFIType.ptr,
        FFIType.u32,
        FFIType.ptr
      ],
      returns: FFIType.i32
    }
  });

  const kernel32 = dlopen("kernel32.dll", {
    LocalFree: {
      args: [FFIType.ptr],
      returns: FFIType.ptr
    }
  });

  cachedDpapi = {
    crypt32: crypt32.symbols as unknown as DpapiSymbols,
    kernel32: kernel32.symbols as unknown as Kernel32Symbols
  };
  return cachedDpapi;
}

/**
 * Builds a Win32 CRYPTOAPI_BLOB (16 bytes on x64: uint32 cbData, 4-byte pad, uint64 pbData).
 * Keeps a reference to `data` so it stays pinned for the duration of the FFI call.
 */
function buildDataBlob(data: Uint8Array): { blob: Uint8Array; data: Uint8Array } {
  const blob = new Uint8Array(16);
  const view = new DataView(blob.buffer);
  view.setUint32(0, data.byteLength, true);
  view.setBigUint64(8, BigInt(ptr(data)), true);
  return { blob, data };
}

function readAndFreeOutputBlob(outBlob: Uint8Array, kernel32: Kernel32Symbols): Uint8Array {
  const view = new DataView(outBlob.buffer);
  const byteLength = view.getUint32(0, true);
  const dataPtr = Number(view.getBigUint64(8, true)) as Pointer;
  if (!dataPtr || byteLength === 0) {
    return new Uint8Array(0);
  }
  try {
    return new Uint8Array(toArrayBuffer(dataPtr, 0, byteLength)).slice();
  } finally {
    kernel32.LocalFree(dataPtr);
  }
}

export function createWindowsDpapiProtector(): KeyProtector {
  return {
    protect(plaintext: Uint8Array): Uint8Array {
      const { crypt32, kernel32 } = loadWindowsDpapi();
      const inBlob = buildDataBlob(plaintext);
      const entropyBlob = buildDataBlob(DPAPI_ENTROPY);
      const outBlob = new Uint8Array(16);

      const ok = crypt32.CryptProtectData(
        ptr(inBlob.blob),
        null,
        ptr(entropyBlob.blob),
        null,
        null,
        CRYPTPROTECT_UI_FORBIDDEN,
        ptr(outBlob)
      );
      if (ok === 0) {
        throw new Error("Windows DPAPI CryptProtectData gagal melindungi kunci.");
      }

      return readAndFreeOutputBlob(outBlob, kernel32);
    },

    unprotect(ciphertext: Uint8Array): Uint8Array {
      const { crypt32, kernel32 } = loadWindowsDpapi();
      const inBlob = buildDataBlob(ciphertext);
      const entropyBlob = buildDataBlob(DPAPI_ENTROPY);
      const outBlob = new Uint8Array(16);

      const ok = crypt32.CryptUnprotectData(
        ptr(inBlob.blob),
        null,
        ptr(entropyBlob.blob),
        null,
        null,
        CRYPTPROTECT_UI_FORBIDDEN,
        ptr(outBlob)
      );
      if (ok === 0) {
        throw new Error("Windows DPAPI CryptUnprotectData gagal membuka kunci.");
      }

      return readAndFreeOutputBlob(outBlob, kernel32);
    }
  };
}
