import { useState, useRef, type FormEvent } from "react";
import { Download, Minus, Plus, Trash2 } from "lucide-react";
import { company } from "./content";

function newItem(id: number) {
  return { id, name: "Деталь " + id, quantity: "1" };
}

export function OrderDraft() {
  const [items, setItems] = useState([newItem(1)]);
  const nextId = useRef(2);

  function update(id: number, patch: { name?: string; quantity?: string }) {
    setItems((rows) => rows.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }

  function download(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const lines = [
      "Черновик заказа",
      String(form.get("description")),
      ...items.map((item) => (item.name.trim() || "Деталь " + item.id) + " — " + item.quantity + " шт."),
      "Имена вложений (файлы прикладываются отдельно)",
      ...form.getAll("files").map((file) => (file as File).name),
      ...["customer", "phone", "email"].map((key) => String(form.get(key))),
    ];
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/plain;charset=utf-8" }));
    link.download = "Заказ.txt";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  return (
    <form onSubmit={download}>
      <h2 id="panel-title">Оформить заказ</h2>
      <p>
        Минимальный заказ — {company.minimum}. Пока доступен только черновик. В него попадут названия
        файлов. Данные останутся на вашем устройстве.
      </p>
      <label>
        Описание заказа
        <textarea name="description" rows={3} placeholder="Материал, размеры и другие пожелания" />
      </label>
      <fieldset>
        <legend>Детали и количество</legend>
        {items.map((item) => (
          <div className="part" key={item.id}>
            <input
              aria-label={"Наименование детали " + item.id}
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
              onClick={() => setItems(items.filter((row) => row.id !== item.id))}
            >
              <Trash2 size={17} />
            </button>
          </div>
        ))}
        <button
          type="button"
          className="add"
          onClick={() => setItems([...items, newItem(nextId.current++)])}
        >
          <Plus size={18} />
          Добавить деталь
        </button>
      </fieldset>
      <label>
        Чертежи и модели
        <input type="file" name="files" multiple />
      </label>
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
        <input type="email" name="email" autoComplete="email" required />
      </label>
      <button className="primary">
        Скачать черновик <Download size={18} />
      </button>
    </form>
  );
}
