import { useState, useRef, useEffect, type FormEvent, type ReactNode } from "react";
import { Download, Minus, Plus, Trash2 } from "lucide-react";
import { api, errorText, upload, type Profile } from "./api";
import { company } from "./content";

function newItem(id: number) {
  return { id, name: "Деталь " + id, quantity: "1" };
}

export function OrderDraft({ closeButton }: { closeButton: ReactNode }) {
  const [items, setItems] = useState([newItem(1)]);
  const nextId = useRef(2);

  function update(id: number, patch: { name?: string; quantity?: string }) {
    key.current = "";
    setItems((rows) => rows.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }

  const [profile, setProfile] = useState<Profile>();
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [number, setNumber] = useState<number>();
  const key = useRef("");
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    api<Profile>("auth/me")
      .then((user) => {
        if (user.admin || !formRef.current) return;
        const fields = formRef.current.elements;
        for (const [name, value] of [
          ["customer", user.full_name],
          ["phone", user.phone],
          ["email", user.email],
        ]) {
          const field = fields.namedItem(name) as HTMLInputElement;
          if (!field.value || name === "email") field.value = value;
        }
        setProfile(user);
      })
      .catch(() => {});
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    const form = new FormData(event.currentTarget);
    const payload = new FormData();
    payload.set(
      "data",
      JSON.stringify({
        full_name: form.get("customer"),
        email: form.get("email"),
        phone: form.get("phone"),
        description: form.get("description"),
        items: items.map((item) => ({ name: item.name, quantity: Number(item.quantity) })),
      }),
    );
    for (const file of form.getAll("files")) {
      if (file instanceof File && file.name) payload.append("files", file);
    }
    setSending(true);
    setError("");
    try {
      key.current ||= crypto.randomUUID();
      const { id } = await upload("orders", payload, key.current);
      setNumber(id);
    } catch (error) {
      setError(errorText(error));
    } finally {
      setSending(false);
    }
  }

  if (number)
    return (
      <>
        {closeButton}
        <h2 id="panel-title">Заказ №{number} принят</h2>
        <p>
          Подтверждение придёт на почту.{" "}
          {profile
            ? "Следите за статусом в кабинете."
            : "Зарегистрируйтесь с тем же адресом, чтобы открыть чат и получить предложение."}
        </p>
        <a
          className="primary"
          href={"/account?order=" + number}
          onClick={(event) => event.currentTarget.closest("dialog")?.close()}
        >
          Личный кабинет
        </a>
      </>
    );

  function download() {
    const form = new FormData(formRef.current!);
    const lines = [
      "Черновик заказа",
      String(form.get("description")),
      ...items.map(
        (item) => (item.name.trim() || "Деталь " + item.id) + " — " + item.quantity + " шт.",
      ),
      "Имена вложений (файлы прикладываются отдельно)",
      ...form.getAll("files").map((file) => (file as File).name),
      ...["customer", "phone", "email"].map((key) => String(form.get(key))),
    ];
    const link = document.createElement("a");
    link.href = URL.createObjectURL(
      new Blob([lines.join("\n")], { type: "text/plain;charset=utf-8" }),
    );
    link.download = "Заказ.txt";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  return (
    <form ref={formRef} onSubmit={submit} onChange={() => (key.current = "")}>
      <div className="draftHeading">
        <h2 id="panel-title">Оформить заказ</h2>
        {closeButton}
      </div>
      <p>Минимальная сумма заказа — {company.minimum}.</p>
      <fieldset disabled={sending} className="fields">
        <label>
          Описание заказа
          <textarea
            name="description"
            maxLength={5000}
            rows={3}
            placeholder="Материал, размеры и другие пожелания"
          />
        </label>
        <fieldset>
          <legend>Детали и количество</legend>
          {items.map((item) => (
            <div className="part" key={item.id}>
              <input
                aria-label={"Наименование детали " + item.id}
                maxLength={150}
                value={item.name}
                onChange={(e) => update(item.id, { name: e.target.value })}
              />
              <div className="quantity">
                <button
                  type="button"
                  aria-label="Уменьшить"
                  disabled={Number(item.quantity) <= 1}
                  onClick={() => update(item.id, { quantity: String(Number(item.quantity) - 1) })}
                >
                  <Minus size={16} />
                </button>
                <input
                  aria-label={"Количество детали " + item.id}
                  type="number"
                  min="1"
                  max="2147483647"
                  required
                  value={item.quantity}
                  onChange={(e) => update(item.id, { quantity: e.target.value })}
                />
                <button
                  type="button"
                  aria-label="Увеличить"
                  onClick={() => update(item.id, { quantity: String(Number(item.quantity) + 1) })}
                >
                  <Plus size={16} />
                </button>
              </div>
              <button
                type="button"
                aria-label="Удалить деталь"
                disabled={items.length === 1}
                onClick={() => {
                  key.current = "";
                  setItems(items.filter((row) => row.id !== item.id));
                }}
              >
                <Trash2 size={17} />
              </button>
            </div>
          ))}
          <button
            type="button"
            className="add"
            disabled={items.length >= 100}
            onClick={() => {
              key.current = "";
              setItems([...items, newItem(nextId.current++)]);
            }}
          >
            <Plus size={18} />
            Добавить деталь
          </button>
        </fieldset>
        <label>
          Чертежи и модели
          <input type="file" name="files" multiple />
          <span className="hint">
            CAD, PDF, JPG, PNG или WebP. До 20 файлов по 200 МБ, всего до 500 МБ.
          </span>
        </label>
        <fieldset className="contacts">
          <legend>Контакты</legend>
          <label>
            ФИО
            <input name="customer" autoComplete="name" required />
          </label>
          <label>
            Телефон
            <input type="tel" name="phone" autoComplete="tel" required />
          </label>
          <label>
            Электронная почта
            <input type="email" name="email" readOnly={!!profile} autoComplete="email" required />
          </label>
        </fieldset>
      </fieldset>
      {error && <p role="alert">{error}</p>}
      <button className="primary" disabled={sending}>
        {sending ? "Отправляем…" : "Отправить заказ"}
      </button>
      <button className="add" type="button" onClick={download} disabled={sending}>
        Скачать черновик <Download size={16} />
      </button>
    </form>
  );
}
