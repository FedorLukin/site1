"use client";

import { useEffect, useState, useMemo, type ComponentType } from "react";
import { createApi, PortalContext, usePortal, errorText, type Profile } from "../../api";
import { OrderButton } from "../../storefront";
import { OrderView, type OrderRow, labels, date } from "./order";
import "./account.css";
import { ChatButton, ChatDrawer } from "./chat";

function Inbox({ profile }: { profile: Profile }) {
  const { api } = usePortal();
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [status, setStatus] = useState("");
  const [sort, setSort] = useState("desc");
  const [offset, setOffset] = useState(0);
  const [customer, setCustomer] = useState<number>();
  const [contact, setContact] = useState<Profile>();
  const [error, setError] = useState("");
  const [chatId, setChatId] = useState<number>();
  const [selected, setSelected] = useState<number>();
  useEffect(() => {
    const id = Number(new URLSearchParams(location.search).get("order"));
    if (id > 0) setSelected(id);
  }, []);
  function selectOrder(id?: number) {
    setSelected(id);
    history.replaceState(null, "", location.pathname + (id ? "?order=" + id : ""));
  }
  useEffect(() => {
    if (selected || chatId) return;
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
  }, [selected, chatId, status, sort, offset, customer, api]);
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
        <div key={row.id} className="row box orderRow">
          <button className="orderInfo" onClick={() => selectOrder(row.id)}>
            <strong>
              №{row.id} · {profile.admin ? row.full_name : date(row.created_at)}
            </strong>
            {profile.admin && <span>{date(row.created_at)}</span>}
            <span>{labels[row.status]}</span>
          </button>
          <ChatButton unread={row.unread} open={() => setChatId(row.id)} />
        </div>
      ))}
      {chatId && <ChatDrawer id={chatId} admin={profile.admin} close={() => setChatId(undefined)} />}
      <div className="row">
        {offset > 0 && <button onClick={() => setOffset(offset - 50)}>Назад</button>}
        {orders.length === 50 && <button onClick={() => setOffset(offset + 50)}>Дальше</button>}
      </div>
    </>
  );
}

type SignInForm = ComponentType<{ onLogin: (user: Profile) => void }>;
export function Portal({ prefix = "", signIn: SignIn }: { prefix?: string; signIn: SignInForm }) {
  const [profile, setProfile] = useState<Profile | null>();
  const [error, setError] = useState("");
  const client = useMemo(() => createApi(prefix, () => setProfile(null)), [prefix]);
  const { api, post } = client;
  useEffect(() => {
    api<Profile>("auth/me")
      .then(setProfile)
      .catch(() => setProfile(null));
  }, [api]);
  async function logout() {
    try {
      await post("auth/logout", {});
      setProfile(null);
      setError("");
      history.replaceState(null, "", location.pathname);
    } catch (e) {
      setError(errorText(e));
    }
  }
  return (
    <PortalContext.Provider value={client}>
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
    </PortalContext.Provider>
  );
}
