import { Portfolio, Storefront } from "../../storefront";
import { company } from "../../content";

export const metadata = { title: "Примеры работ | " + company.name };

export default function WorksPage() {
  return (
    <Storefront>
      <main>
        <Portfolio full />
      </main>
    </Storefront>
  );
}
