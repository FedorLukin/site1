export type Profile = {
  email: string;
  admin: boolean;
  full_name: string;
  phone: string;
};

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch("/api/v1/" + path, {
    ...init,
    cache: "no-store",
    headers: { "X-SlyWork": "1", ...init.headers },
  });
  const result = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 413) throw new Error("Слишком большой объём вложений");
    if (response.status === 401 && path !== "auth/login") throw new Error("Войдите в личный кабинет");
    throw new Error(
      typeof result?.detail === "string" ? result.detail : "Проверьте данные и повторите попытку",
    );
  }
  return result;
}

export function post<T>(path: string, data: unknown) {
  return api<T>(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function upload(path: string, data: FormData, key: string) {
  return api<{ id: number }>(path, { method: "POST", body: data, headers: { "Idempotency-Key": key } });
}

export function errorText(error: unknown) {
  return error instanceof Error && !(error instanceof TypeError)
    ? error.message
    : "Не удалось связаться с сервером. Повторите попытку.";
}
