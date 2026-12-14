import { createContext, useContext } from "react";
export type Profile = {
  email: string;
  admin: boolean;
  full_name: string;
  phone: string;
};

export function createApi(prefix = "", onExpired?: () => void) {
  const base = prefix + "/api/v1/";
  async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await fetch(base + path, {
      ...init,
      cache: "no-store",
      headers: { "X-SlyWork": "1", ...init.headers },
    });
    const result = await response.json().catch(() => null);
    if (!response.ok) {
      if (response.status === 413) throw new Error("Слишком большой объём вложений");
      if (response.status === 401 && path !== "auth/login") {
        onExpired?.();
        throw new Error("Войдите в личный кабинет");
      }
      throw new Error(
        typeof result?.detail === "string" ? result.detail : "Проверьте данные и повторите попытку",
      );
    }
    return result;
  }

  function post<T>(path: string, data: unknown) {
    return api<T>(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
  }

  function upload(path: string, data: FormData, key: string) {
    return api<{ id: number }>(path, {
      method: "POST",
      body: data,
      headers: { "Idempotency-Key": key },
    });
  }

  return { api, post, upload, download: (id: string) => base + "files/" + id };
}
const customerApi = createApi();
export const { api, upload } = customerApi;
export const PortalContext = createContext(customerApi);
export function usePortal() {
  return useContext(PortalContext);
}

export function errorText(error: unknown) {
  return error instanceof Error && !(error instanceof TypeError)
    ? error.message
    : "Не удалось связаться с сервером. Повторите попытку.";
}
