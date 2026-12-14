import Image from "next/image";
import { MapPin } from "lucide-react";
import { company, services } from "../content";
import { OrderButton, Portfolio, Storefront } from "../storefront";

export default function Home() {
  return (
    <Storefront>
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
              Изготавливаем детали по чертежам, эскизам
              <br className="desktop" /> и 3D-моделям. Работаем со сталью и цветными металлами.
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
              <article>
                <h3>Термообработка</h3>
                <p>Выполняем закалку и другие виды термообработки по требованиям вашей документации.</p>
              </article>
            </div>
            <aside>
              <h3>Заказ по чертежу</h3>
              <p>
                Работаем с конструкционной и нержавеющей сталью, цветными металлами. При необходимости
                снимем размеры, подготовим 3D-модель и конструкторскую документацию.
              </p>
              <p>
                Для каждой детали мы готовим программу станка. Минимальная сумма заказа —{" "}
                {company.minimum}.
              </p>
              <OrderButton />
            </aside>
          </div>
        </section>
      </main>
    </Storefront>
  );
}
