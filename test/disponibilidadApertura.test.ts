import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { calcularHoras, huecosLibres, type HoraDisponible, type Tramo } from '../src/modules/citas/disponibilidad.js';

// La malla de horas se ancla a la apertura del día (no a la medianoche): con apertura 9:00 y 40 minutos,
// 9:00, 9:40, 10:20, 11:00… Las horas pegadas (fin de una cita o bloqueo) y el filtro de huecos cortos no cambian.

const hm = (h: number, m = 0) => h * 60 + m;
const texto = (horas: HoraDisponible[]) =>
  horas.map(({ inicio, pegada }) => `${String(Math.floor(inicio / 60)).padStart(2, '0')}:${String(inicio % 60).padStart(2, '0')}${pegada ? '*' : ''}`);

type Entrada = Parameters<typeof calcularHoras>[0];

// Copia del cálculo anterior (malla anclada a la medianoche), solo para comparar: con una apertura exacta
// (múltiplo del intervalo) el resultado debe ser idéntico.
const calcularHorasAnclaMedianoche = (e: Entrada): HoraDisponible[] => {
  const horas = new Map<number, boolean>();
  const agregar = (inicio: number, pegada: boolean) => horas.set(inicio, (horas.get(inicio) ?? false) || pegada);
  for (const { inicio: desde, fin: hasta } of huecosLibres(e.apertura, e.cierre, e.ocupados)) {
    const ultimo = hasta - e.duracion;
    if (ultimo < desde) continue;
    agregar(desde, true);
    agregar(ultimo, true);
    for (let inicio = Math.ceil(desde / e.intervalo) * e.intervalo; inicio <= ultimo; inicio += e.intervalo) {
      const antes = inicio - desde;
      const despues = ultimo - inicio;
      const ocultar = e.ocultarHuecosCortos ?? true;
      if ((!ocultar || antes === 0 || antes >= e.servicioMasCorto) && (!ocultar || despues === 0 || despues >= e.servicioMasCorto)) {
        agregar(inicio, false);
      }
    }
  }
  return [...horas]
    .filter(([inicio]) => inicio >= (e.desde ?? 0))
    .sort(([a], [b]) => a - b)
    .map(([inicio, pegada]) => ({ inicio, pegada }));
};

// Generador determinista (sin Math.random): mismas entradas en cada corrida
const generador = (semilla: number) => () => {
  semilla = (semilla * 1103515245 + 12345) % 2147483648;
  return semilla / 2147483648;
};

describe('horas disponibles: malla anclada a la apertura', () => {
  test('con 10, 15, 20, 30 y 60 minutos y apertura exacta el resultado es igual al de antes (citas, bloqueos y hoy)', () => {
    const azar = generador(42);
    const entre = (min: number, max: number, paso = 5) => min + Math.floor(azar() * ((max - min) / paso + 1)) * paso;
    let casos = 0;
    for (const intervalo of [10, 15, 20, 30, 60]) {
      for (let i = 0; i < 400; i++) {
        const apertura = Math.ceil(entre(hm(6), hm(11)) / intervalo) * intervalo; // múltiplo del intervalo
        const cierre = apertura + entre(hm(3), hm(12));
        const ocupados: Tramo[] = [];
        for (let k = entre(0, 4, 1); k > 0; k--) {
          const inicio = entre(apertura, cierre - 10);
          ocupados.push({ inicio, fin: Math.min(cierre, inicio + entre(10, 120)) });
        }
        const entrada: Entrada = {
          apertura,
          cierre,
          ocupados,
          duracion: entre(10, 150, 10),
          intervalo,
          servicioMasCorto: entre(10, 60, 10),
          ocultarHuecosCortos: azar() < 0.7,
          desde: azar() < 0.3 ? entre(apertura, cierre, 10) : undefined,
        };
        assert.deepEqual(calcularHoras(entrada), calcularHorasAnclaMedianoche(entrada), JSON.stringify(entrada));
        casos++;
      }
    }
    assert.equal(casos, 2000);
  });

  test('40 minutos, apertura 9:00, sin citas: 9:00, 9:40, 10:20, 11:00… (antes 9:00, 10:00, 10:40…)', () => {
    const entrada = { apertura: hm(9), cierre: hm(13), ocupados: [], duracion: 30, intervalo: 40, servicioMasCorto: 30 };
    assert.deepEqual(texto(calcularHorasAnclaMedianoche(entrada)), ['09:00*', '10:00', '10:40', '11:20', '12:00', '12:30*']);
    assert.deepEqual(texto(calcularHoras(entrada)), ['09:00*', '09:40', '10:20', '11:00', '11:40', '12:30*']);
  });
  // Cita de 10:20 a 11:10 y almuerzo (bloqueo) de 13:00 a 14:00; cierre 17:00; servicio de 30 min; el más corto, 20.
  // "*" = pegada (apertura, fin de la cita o del bloqueo, o la última hora antes de lo siguiente).
  const casos: { intervalo: number; apertura: number; ahora: string[]; antes?: string[] }[] = [
    {
      intervalo: 40,
      apertura: hm(9),
      ahora: ['09:00*', '09:50*', '11:10*', '11:40', '12:30*', '14:00*', '14:20', '15:00', '15:40', '16:30*'],
      antes: ['09:00*', '09:20', '09:50*', '11:10*', '12:00', '12:30*', '14:00*', '14:40', '15:20', '16:00', '16:30*'],
    },
    {
      intervalo: 40,
      apertura: hm(9, 30),
      ahora: ['09:30*', '09:50*', '11:10*', '11:30', '12:10', '12:30*', '14:00*', '14:50', '15:30', '16:10', '16:30*'],
    },
    {
      intervalo: 40,
      apertura: hm(8, 15),
      ahora: ['08:15*', '08:55', '09:50*', '11:10*', '11:35', '12:30*', '14:00*', '14:55', '15:35', '16:30*'],
    },
    {
      intervalo: 50,
      apertura: hm(9),
      ahora: ['09:00*', '09:50*', '11:10*', '11:30', '12:30*', '14:00*', '14:50', '15:40', '16:30*'],
      antes: ['09:00*', '09:50*', '11:10*', '11:40', '12:30*', '14:00*', '15:00', '15:50', '16:30*'],
    },
    {
      intervalo: 50,
      apertura: hm(9, 30),
      ahora: ['09:30*', '09:50*', '11:10*', '12:00', '12:30*', '14:00*', '14:30', '15:20', '16:10', '16:30*'],
    },
    {
      intervalo: 50,
      apertura: hm(8, 15),
      ahora: ['08:15*', '09:05', '09:50*', '11:10*', '11:35', '12:30*', '14:00*', '14:55', '15:45', '16:30*'],
    },
  ];
  for (const { intervalo, apertura, ahora, antes } of casos) {
    const etiqueta = `${intervalo} min, apertura ${texto([{ inicio: apertura, pegada: false }])[0]}`;
    test(`${etiqueta}, con una cita y un bloqueo en medio: la malla cuenta desde la apertura`, () => {
      const entrada: Entrada = {
        apertura,
        cierre: hm(17),
        ocupados: [
          { inicio: hm(10, 20), fin: hm(11, 10) },
          { inicio: hm(13), fin: hm(14) },
        ],
        duracion: 30,
        intervalo,
        servicioMasCorto: 20,
      };
      const horas = calcularHoras(entrada);
      assert.deepEqual(texto(horas), ahora);
      if (antes) assert.deepEqual(texto(calcularHorasAnclaMedianoche(entrada)), antes);
      // Toda hora no pegada cae en la malla de la apertura
      for (const { inicio, pegada } of horas) assert.ok(pegada || (inicio - apertura) % intervalo === 0, `${etiqueta}: ${inicio}`);
    });
  }
});
