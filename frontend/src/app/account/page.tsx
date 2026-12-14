"use client";

import { useEffect, useState, type FormEvent } from "react";
import { api, post, errorText, type Profile } from "../../api";
import { OrderButton } from "../../storefront";
import { OrderView, type OrderRow, labels, date } from "./order";
import "./account.css";

function SignIn({ onLogin }: { onLogin: (user: Profile) => void }) {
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
      {!signup && (
        <details>
          <summary>Вход администратора</summary>
          <label>
            Код приложения
            <input name="code" inputMode="numeric" autoComplete="one-time-code" />
          </label>
        </details>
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

function Inbox({ profile }: { profile: Profile }) {
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [status, setStatus] = useState("");
  const [sort, setSort] = useState("desc");
  const [offset, setOffset] = useState(0);
  const [customer, setCustomer] = useState<number>();
  const [contact, setContact] = useState<Profile>();
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<number>();
  useEffect(() => {
    const id = Number(new URLSearchParams(location.search).get("order"));
    if (id > 0) setSelected(id);
  }, []);
  function selectOrder(id?: number) {
    setSelected(id);
    history.replaceState(null, "", id ? "/account?order=" + id : "/account");
  }
  useEffect(() => {
    if (selected) return;
    let active = true;
    async function refresh() {
      try {
        const params = new URLSearchParams({ sort, offset: String(offset) });
        if (status) params.set("status", status);
        if (customer) params.set("customer_id", String(customer));
        const rows = await api<OrderRow[]>("orders?" + params);
        if (active) {
          setOrders(rows);
          setError("");
        }
      } catch (e) {
        if (active) setError(errorText(e));
      }
    }
    refresh();
    const interval = setInterval(refresh, 15000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [selected, status, sort, offset, customer]);
  async function viewCustomer(id: number) {
    try {
      const data = await api<Profile>("customers/" + id);
      setContact(data);
      setCustomer(id);
      setOffset(0);
      setStatus("");
      setOrders([]);
      selectOrder();
    } catch (e) {
      setError(errorText(e));
    }
  }
  if (selected)
    return (
      <OrderView
        key={selected}
        id={selected}
        admin={profile.admin}
        back={() => selectOrder()}
        viewCustomer={viewCustomer}
      />
    );
  return (
    <>
      <div className="row">
        <h1>{customer ? "Заказы клиента" : profile.admin ? "Все заказы" : "Мои заказы"}</h1>
        {!profile.admin && <OrderButton />}
      </div>
      {customer && contact && (
        <section className="box">
          <h3>{contact.full_name}</h3>
          <p>
            {contact.email} · {contact.phone}
          </p>
          <button
            className="add"
            onClick={() => {
              setCustomer(undefined);
              setOffset(0);
              setOrders([]);
              setStatus("");
            }}
          >
            Все клиенты
          </button>
        </section>
      )}
      <div className="row">
        <select
          aria-label="Статус"
          value={status}
          onChange={(event) => {
            setStatus(event.target.value);
            setOffset(0);
          }}
        >
          <option value="">Все статусы</option>
          {Object.entries(labels).map(([v, label]) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
        </select>
        <select
          aria-label="Сортировка"
          value={sort}
          onChange={(event) => {
            setSort(event.target.value);
            setOffset(0);
          }}
        >
          <option value="desc">Сначала новые</option>
          <option value="asc">Сначала старые</option>
        </select>
      </div>
      {error && <p role="alert">{error}</p>}
      {!orders.length && !error && <p>Заказов в этом списке пока нет.</p>}
      {orders.map((row) => (
        <button key={row.id} className="row box orderRow" onClick={() => selectOrder(row.id)}>
          <strong>
            №{row.id} · {profile.admin ? row.full_name : date(row.created_at)}
          </strong>
          {profile.admin && <span>{date(row.created_at)}</span>}
          <span>{labels[row.status]}</span>
          <span className="action">Открыть чат {row.unread > 0 && <b>{row.unread}</b>}</span>
        </button>
      ))}
      <div className="row">
        {offset > 0 && <button onClick={() => setOffset(offset - 50)}>Назад</button>}
        {orders.length === 50 && <button onClick={() => setOffset(offset + 50)}>Дальше</button>}
      </div>
    </>
  );
}

export default function AccountPage() {
  const [profile, setProfile] = useState<Profile | null>();
  const [error, setError] = useState("");
  useEffect(() => {
    api<Profile>("auth/me")
      .then(setProfile)
      .catch(() => setProfile(null));
  }, []);
  async function logout() {
    try {
      await post("auth/logout", {});
      setProfile(null);
      setError("");
      history.replaceState(null, "", "/account");
    } catch (e) {
      setError(errorText(e));
    }
  }
  return (
    <main className="wrap workspace">
      {profile === undefined ? (
        <p>Загрузка…</p>
      ) : profile ? (
        <>
          <div className="row">
            <span>{profile.email}</span>
            <button className="action" onClick={logout}>
              Выйти
            </button>
          </div>
          {error && <p role="alert">{error}</p>}
          <Inbox profile={profile} />
        </>
      ) : (
        <SignIn onLogin={setProfile} />
      )}
    </main>
  );
}
