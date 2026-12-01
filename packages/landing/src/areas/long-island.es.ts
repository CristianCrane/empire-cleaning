import { hablamosEspanol } from "../faqs.es.ts";
import type { AreaWords } from "./index.ts";

// Long Island's page in Spanish (long-island.ts has the English): a draft
// the owner checks (#206)
export const longIsland: AreaWords = {
  slug: "long-island",
  name: "Long Island",
  title: "Limpieza de casas en Long Island: Nassau y oeste de Suffolk",
  description:
    "Limpieza de casas en el condado de Nassau y el oeste de Suffolk, de Great Neck a Smithtown: profunda, regular, de mudanza y después de obras. Pida una cotización.",
  heading: "Limpieza de casas en Long Island",
  intro:
    "Limpiamos casas en todo el condado de Nassau y en el oeste de Suffolk, en los pueblos de Huntington, Babylon, Islip y Smithtown. Las casas de Long Island son más grandes que los apartamentos de la ciudad, con más dormitorios, más baños y a menudo un sótano, y las limpiamos desde la escalera del ático hasta el cuarto de lavado.",
  places: {
    title: "Dónde limpiamos en Long Island",
    list: [
      "Great Neck",
      "Manhasset",
      "Port Washington",
      "Roslyn",
      "Garden City",
      "Mineola",
      "New Hyde Park",
      "Floral Park",
      "Valley Stream",
      "Rockville Centre",
      "Hempstead",
      "Freeport",
      "Long Beach",
      "Westbury",
      "Hicksville",
      "Levittown",
      "Massapequa",
      "Oyster Bay",
      "Huntington",
      "Huntington Station",
      "Cold Spring Harbor",
      "Northport",
      "Melville",
      "Dix Hills",
      "Commack",
      "Babylon",
      "West Babylon",
      "Lindenhurst",
      "Amityville",
      "Deer Park",
      "Bay Shore",
      "Islip",
      "Sayville",
      "Smithtown",
      "Hauppauge",
      "Kings Park",
    ],
    note: "Todo Nassau, de la costa norte a la sur, y Suffolk hasta Smithtown e Islip. No vamos al East End: los Hamptons y el North Fork.",
  },
  homes: {
    title: "Casas con espacio para limpiar",
    text: [
      "La mayoría de las casas que limpiamos en Long Island son casas independientes: una Cape Cod en Levittown, una colonial en Garden City o Dix Hills, una high ranch en Commack, una casa de playa en Long Beach, una casa frente al agua en Northport o Bay Shore. Más cuartos y más baños significan una visita más larga, y muchas tienen además un sótano terminado, una terraza, un cuarto de juegos o una oficina en casa. Cuando pida una cotización, díganos los dormitorios y baños y cualquier otra cosa que quiera limpiar, y le damos el precio para su casa.",
      "Las casas juntan otra suciedad que los apartamentos: arena de la playa, barro del jardín, pelo de mascota en cada escalón. Una limpieza profunda primero llega a todo, detrás de los electrodomésticos y a lo largo de cada zócalo. Después, un plan de limpieza lo mantiene así: visitas semanales, cada dos semanas o mensuales, cada una con un 10% de descuento. Salte una visita cuando esté de viaje o termine el plan cuando lo necesite.",
      "Las mascotas pueden quedarse en casa mientras trabajamos. Díganoslo cuando pida una cotización, para que el equipo sepa quién lo recibirá en la puerta, y cuéntenos de los cuartos que prefiere que no toquemos.",
    ],
  },
  popular: {
    title: "Lo que más nos piden en Long Island",
    list: [
      {
        service: "recurring",
        text: "Visitas semanales o cada dos semanas para una casa de familia ocupada, el mismo día cada vez: lo bastante seguido para que la casa nunca se le escape de las manos, con un 10% de descuento en cada visita.",
      },
      {
        service: "deep",
        text: "Nuestra primera visita a la mayoría de las casas, y la que conviene reservar antes de un día festivo, una fiesta o una casa llena de invitados.",
      },
      {
        service: "move",
        text: "Si vende, compra o deja un alquiler: una casa vacía limpia de arriba abajo, lista para la inspección, el cierre o los nuevos dueños.",
      },
      {
        service: "post-construction",
        text: "Las construcciones nuevas, las ampliaciones, las cocinas nuevas y los sótanos terminados dejan polvo por toda la casa. Lo quitamos de cada piso cuando se van los constructores.",
      },
    ],
  },
  faqs: [
    {
      question: "¿Hasta dónde llegan en Long Island?",
      answer:
        "Todo Nassau, y en Suffolk los pueblos de Huntington, Babylon, Islip y Smithtown. No vamos más al este, así que los Hamptons y el North Fork quedan fuera de nuestra zona. Si está en el límite y no está seguro, llámenos y pregunte.",
    },
    {
      question: "¿Limpian sótanos y oficinas en casa?",
      answer:
        "Sí. Un sótano terminado se limpia como cualquier otro piso de su casa; cuéntenos de él, y de cualquier oficina en casa, cuando pida una cotización para que esté en el precio. Para un sótano sin terminar, un garaje o algo fuera de lo común, diga lo que necesita en la nota y se lo cotizamos.",
    },
    {
      question: "¿Cuánto tarda la limpieza de una casa más grande?",
      answer:
        "Depende de los cuartos y de cuánta limpieza necesite la casa. Su cotización dice cuánto tiempo estaremos, para que pueda organizar su día.",
    },
    {
      question: "¿Puedo tener el mismo día cada semana?",
      answer:
        "Sí. Un plan de limpieza viene los días que usted elija, cada semana, cada dos semanas o cada mes, y puede saltarse una visita o cambiarla cuando surja algo.",
    },
    {
      question: "¿Tengo que estar en casa?",
      answer:
        "No. Díganos cómo entramos, ya sea una caja de seguridad, un código o una llave debajo del tapete, y cerramos con llave al terminar.",
    },
    {
      question: "¿Limpian construcciones nuevas?",
      answer:
        "Sí. Cuando terminan los constructores, una limpieza después de obras quita el polvo de cada piso, y una limpieza profunda o visitas regulares lo mantienen así después de que usted se mude.",
    },
    hablamosEspanol,
  ],
};
