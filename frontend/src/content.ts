// Temporary public content for layout review.
export const company = {
  name: "SlyWork",
  city: "Красноярск",
  phone: "+7 (391) 000-00-00",
  email: "info@slywork.example",
  minimum: "10 000 ₽",
};

export const services = [
  {
    title: "Токарная обработка",
    photo: "turning",
    description:
      "Изготавливаем валы, втулки, оси и фланцы. Растачиваем отверстия, торцуем заготовки, нарезаем резьбу.",
  },
  {
    title: "Фрезерная обработка",
    photo: "milling",
    description:
      "Изготавливаем корпуса, кронштейны и плиты. Сверлим отверстия, фрезеруем пазы и сложные контуры по чертежам и 3D-моделям.",
  },
  {
    title: "Термообработка",
    photo: "heat",
    description:
      "Закаливаем детали по требованиям чертежа. Согласуем материал, режим обработки и требуемую твёрдость.",
  },
];

export const works = [
  {
    name: "Ступенчатый вал",
    material: "Сталь 45",
    quantity: 5,
    price: "18 500 ₽",
    photo: "shaft",
    service: 0,
  },
  {
    name: "Корпус редуктора",
    material: "Алюминий Д16Т",
    quantity: 2,
    price: "24 000 ₽",
    photo: "housing",
    service: 1,
  },
  {
    name: "Втулка с буртом",
    material: "Латунь ЛС59-1",
    quantity: 20,
    price: "12 000 ₽",
    photo: "bushing",
    service: 0,
  },
  {
    name: "Фланец",
    material: "Сталь 40Х",
    quantity: 10,
    price: "16 500 ₽",
    photo: "flange",
    service: 0,
  },
  {
    name: "Кронштейн",
    material: "Алюминий Д16Т",
    quantity: 4,
    price: "14 800 ₽",
    photo: "bracket",
    service: 1,
  },
  {
    name: "Ручка с накаткой",
    material: "Сталь 20",
    quantity: 25,
    price: "15 000 ₽",
    photo: "knob",
    service: 0,
  },
];

export type Work = (typeof works)[number];
