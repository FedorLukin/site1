import Image from "next/image";
import { MapPin } from "lucide-react";
import { company, services } from "../content";
import { OrderButton, Portfolio } from "../storefront";

export default function Home() {
  return (
    <main>
      <section className="hero">
        <Image src="/images/machining.webp" alt="" fill preload unoptimized />
        <div className="wrap">
          <div className="location">
            <MapPin size={17} />
            {company.city}
          </div>
          <h1>
            Токарная и фрезерная
            <br /> обработка на ЧПУ
          </h1>
          <p>
            Изготавливаем детали из металла по вашим чертежам
            <br className="desktop" /> и 3D-моделям. От одной детали до серийных партий.
          </p>
          <div className="actions">
            <OrderButton />
            <span>
              Минимальный заказ <strong>от {company.minimum}</strong>
            </span>
          </div>
        </div>
      </section>
      <Portfolio />
      <section className="services" id="services">
        <div className="wrap serviceGrid">
          <div>
            <h2>Услуги</h2>
            {services.map((service) => (
              <article key={service.title}>
                <h3>{service.title}</h3>
                <p>{service.description}</p>
              </article>
            ))}
          </div>
          <aside>
            <h3>Заказ по чертежу</h3>
            <p>Укажите детали и количество. Для точной оценки подготовьте чертёж или 3D-модель.</p>
            <p>Минимальная сумма — {company.minimum} за весь заказ.</p>
            <OrderButton />
          </aside>
        </div>
      </section>
    </main>
  );
}
