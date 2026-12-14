"use client";

import { useState, type FormEvent } from "react";
import { usePortal, errorText, type Profile } from "../../api";
import { Storefront } from "../../storefront";
import { Portal } from "./portal";

function SignIn({ onLogin }: { onLogin: (user: Profile) => void }) {
  const { post } = usePortal();
  const [signup, setSignup] = useState(false);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError("");
    try {
      if (signup && !sent) {
        await post("auth/code", { email: data.email });
        setSent(true);
      } else {
        onLogin(await post<Profile>(signup ? "auth/register" : "auth/login", data));
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="signin box" onSubmit={submit}>
      <h1>{signup ? "Регистрация" : "Личный кабинет"}</h1>
      {signup && <p>Укажите почту из заявки, чтобы увидеть свои заказы.</p>}
      <label>
        Электронная почта
        <input type="email" name="email" readOnly={sent} autoComplete="email" required />
      </label>
      {signup && sent && (
        <label>
          Код из письма
          <input
            name="code"
            inputMode="numeric"
            pattern="[0-9]{6}"
            autoComplete="one-time-code"
            required
          />
        </label>
      )}
      {(!signup || sent) && (
        <label>
          Пароль
          <input
            type="password"
            name="password"
            minLength={10}
            maxLength={128}
            autoComplete={signup ? "new-password" : "current-password"}
            required
          />
          {signup && <span className="hint">От 10 символов</span>}
        </label>
      )}
      {error && <p role="alert">{error}</p>}
      <button className="primary" disabled={busy}>
        {signup ? (sent ? "Зарегистрироваться" : "Получить код") : "Войти"}
      </button>
      {sent && (
        <button type="button" className="add" onClick={() => setSent(false)}>
          Изменить почту или запросить код ещё раз
        </button>
      )}
      <button
        className="add"
        type="button"
        disabled={busy}
        onClick={() => {
          setSignup(!signup);
          setSent(false);
          setError("");
        }}
      >
        {signup ? "Уже есть аккаунт? Войти" : "Зарегистрироваться"}
      </button>
    </form>
  );
}

export default function AccountPage() {
  return (
    <Storefront>
      <Portal signIn={SignIn} />
    </Storefront>
  );
}
