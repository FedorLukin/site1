import Image from "next/image";
import { ArrowUpRight, Mail, MapPin, Phone } from "lucide-react";
import { company } from "../../content";
import { Storefront, OrderButton } from "../../storefront";

export const metadata = {
  title: "Контакты | " + company.name,
  description:
    "Свяжитесь с мастерской SlyWork в Красноярске. Отправьте чертежи для расчёта стоимости и сроков изготовления деталей.",
};

export default function Contacts() {
  return (
    <Storefront>
      <main className="wrap reach">
        <div>
          <h1>Контакты</h1>
          <div className="city">
            <MapPin size={19} />
            {company.city}
          </div>
          <a href={"tel:" + company.phone.replace(/[^+0-9]/g, "")}>
            <Phone size={20} />
            {company.phone}
            <ArrowUpRight size={20} />
          </a>
          <a href={"mailto:" + company.email}>
            <Mail size={21} />
            {company.email}
            <ArrowUpRight size={20} />
          </a>
        </div>
        <section>
          <Image src="/images/turning.webp" alt="" fill unoptimized />
          <h2>
            Сколько стоит
            <br />
            изготовить деталь?
          </h2>
          <p>
            Опишите задачу или отправьте чертежи. Специалист SlyWork рассчитает стоимость и сроки
            изготовления.
          </p>
          <OrderButton />
        </section>
      </main>
    </Storefront>
  );
}
