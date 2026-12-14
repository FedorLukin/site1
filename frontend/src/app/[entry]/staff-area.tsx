"use client";

import { useState, type FormEvent } from "react";
import { LockKeyhole } from "lucide-react";
import { usePortal, errorText, type Profile } from "../../api";
import { Portal } from "../account/portal";
import "./staff.css";

function StaffLogin({ onLogin }: { onLogin: (user: Profile) => void }) {
  const { post } = usePortal();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setError("");
    setBusy(true);
    try {
      const data = Object.fromEntries(new FormData(form));
      onLogin(await post<Profile>("auth/login", data));
    } catch (e) {
      setError(errorText(e));
      const code = form.elements.namedItem("code") as HTMLInputElement;
      code.value = "";
      code.focus();
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="signin box" onSubmit={submit}>
      <div className="staffBrand">
        <span className="mark" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        SlyWork
      </div>
      <h1>Вход для сотрудников</h1>
      <label>
        Электронная почта
        <input type="email" autoComplete="username" name="email" required />
      </label>
      <label>
        Пароль
        <input
          type="password"
          autoComplete="current-password"
          name="password"
          maxLength={128}
          required
        />
      </label>
      <label>
        Код из приложения
        <input
          type="text"
          name="code"
          autoComplete="one-time-code"
          inputMode="numeric"
          pattern="[0-9]{6}"
          maxLength={6}
          placeholder="000000"
          required
        />
      </label>
      {error && <p role="alert">{error}</p>}
      <button className="primary" disabled={busy}>
        <LockKeyhole size={17} />
        {busy ? "Проверяем…" : "Войти"}
      </button>
    </form>
  );
}

export function StaffArea({ prefix }: { prefix: string }) {
  return (
    <div className="staff">
      <Portal prefix={prefix} signIn={StaffLogin} />
    </div>
  );
}
