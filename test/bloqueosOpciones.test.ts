import assert from 'node:assert/strict';
import { after, afterEach, before, describe, test } from 'node:test';
import { calcularHoras, type Tramo } from '../src/modules/citas/disponibilidad.js';
import { fechaEnDias } from './apoyo/baseDePrueba.js';
import { CLAVE_CLIENTE, type Contexto, iniciar, iniciarSesion, pedir, registrarCliente, reservaValida } from './apoyo/servidor.js';

// Opciones de cada bloqueo (migración 044), apagadas por defecto:
// - ofertaDesdeFin: tras ESE bloqueo, si termina fuera de la malla, ofrecer la hora en que termina (true) o la siguiente
//   de la malla (false). Solo cambia lo que nace al terminar un bloqueo, no lo que sigue a una cita.
// - permiteCruce: una cita puede empezar antes de ESE bloqueo y terminar dentro de él, como máximo cuando termina.

const hm = (h: number, m = 0) => h * 60 + m;
const texto = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

type Opciones = { ofertaDesdeFin: boolean; permiteCruce: boolean };
const cita = (inicio: number, fin: number): Tramo => ({ inicio, fin });
const bloqueo = (inicio: number, fin: number, o: Partial<Opciones> = {}): Tramo => ({ inicio, fin, bloqueo: true, ...o });

const COMBINACIONES: Opciones[] = [
  { ofertaDesdeFin: false, permiteCruce: false },
  { ofertaDesdeFin: true, permiteCruce: false },
  { ofertaDesdeFin: false, permiteCruce: true },
  { ofertaDesdeFin: true, permiteCruce: true },
];
const nombre = (o: Opciones) => `desdeFin=${o.ofertaDesdeFin} cruce=${o.permiteCruce}`;

// Todas las formas de repartir las 4 combinaciones entre los bloqueos de un escenario (4^n; n ≤ 2 aquí)
const repartos = (ocupados: Tramo[]): { ocupados: Tramo[]; nombre: string }[] => {
  const n = ocupados.filter((t) => t.bloqueo).length;
  const resultado: { ocupados: Tramo[]; nombre: string }[] = [];
  for (let k = 0; k < 4 ** n; k++) {
    let i = 0;
    const elegidas: Opciones[] = [];
    const con = ocupados.map((t) => {
      if (!t.bloqueo) return t;
      const o = COMBINACIONES[Math.floor(k / 4 ** i++) % 4];
      elegidas.push(o);
      return { ...t, ...o };
    });
    resultado.push({ ocupados: con, nombre: elegidas.map(nombre).join(' | ') });
  }
  return resultado;
};

// Verificador independiente, minuto a minuto (sin la lógica por espacios libres de calcularHoras)
const esValida = (s: number, d: number, apertura: number, cierre: number, ocupados: Tramo[]) =>
  s >= apertura &&
  s + d <= cierre &&
  ocupados.every((t) => {
    const seCruzan = s < t.fin && s + d > t.inicio;
    if (!seCruzan) return true;
    // Con cruce en ESE bloqueo: empieza antes de él y termina, como máximo, cuando termina
    return Boolean(t.bloqueo && t.permiteCruce) && s < t.inicio && s + d <= t.fin;
  });

// Panel (sin ocultar huecos cortos): horas válidas que caen en la malla o pegadas a algo, menos la "zona muerta" de la
// malla normal (de donde termina un bloqueo sin ofertaDesdeFin fuera de la malla hasta la siguiente hora de la malla)
const esperadasPanel = (p: { apertura: number; cierre: number; intervalo: number; duracion: number; ocupados: Tramo[] }) => {
  const { apertura, cierre, intervalo, duracion: d, ocupados } = p;
  const enMalla = (m: number) => (m - apertura) % intervalo === 0;
  const siguiente = (m: number) => apertura + Math.ceil((m - apertura) / intervalo) * intervalo;
  const libre = (a: number, b: number) => ocupados.every((t) => t.fin <= a || t.inicio >= b);
  const esperadas: number[] = [];
  for (let s = apertura; s < cierre; s++) {
    if (!esValida(s, d, apertura, cierre, ocupados)) continue;
    const candidata =
      enMalla(s) ||
      ocupados.some((t) => t.fin === s) ||
      s + d === cierre ||
      ocupados.some((t) => t.inicio === s + d) ||
      ocupados.some((t) => t.bloqueo && t.permiteCruce && t.fin === s + d);
    const muerta = ocupados.some(
      (b) =>
        b.bloqueo &&
        !b.ofertaDesdeFin &&
        b.fin !== apertura &&
        !enMalla(b.fin) &&
        !ocupados.some((t) => !t.bloqueo && t.fin === b.fin) &&
        s >= b.fin &&
        s < siguiente(b.fin) &&
        libre(b.fin, s),
    );
    if (candidata && !muerta) esperadas.push(s);
  }
  return esperadas;
};

describe('opciones de cada bloqueo (cálculo)', () => {
  const APERTURA = hm(8);
  const CIERRE = hm(12);
  const ESCENARIOS: Record<string, Tramo[]> = {
    'bloqueo a media mañana que termina fuera de la malla': [bloqueo(hm(10), hm(11, 5))],
    'bloqueo al inicio del día': [bloqueo(hm(8), hm(8, 35))],
    'bloqueo al final del día': [bloqueo(hm(11, 10), hm(12))],
    'bloqueo que termina en un punto de la malla': [bloqueo(hm(10), hm(11))],
    'dos bloqueos seguidos': [bloqueo(hm(9), hm(9, 45)), bloqueo(hm(9, 45), hm(10, 25))],
    'dos bloqueos separados el mismo día': [bloqueo(hm(8, 40), hm(9, 5)), bloqueo(hm(10, 30), hm(11, 15))],
    'dos bloqueos con el mismo horario (terminan a la vez)': [bloqueo(hm(9), hm(9, 55)), bloqueo(hm(9), hm(9, 55))],
    'dos bloqueos superpuestos': [bloqueo(hm(10), hm(11)), bloqueo(hm(10, 30), hm(11, 30))],
    'bloqueo pegado después de una cita': [cita(hm(10), hm(10, 30)), bloqueo(hm(10, 30), hm(11, 5))],
    'cita pegada después de un bloqueo': [bloqueo(hm(9), hm(9, 35)), cita(hm(9, 35), hm(10, 5))],
    'cita que termina fuera de la malla, sin bloqueos': [cita(hm(9), hm(9, 25))],
  };

  test('intervalos 10, 15, 20, 30, 40 y 60 × duraciones × las 4 combinaciones en cada bloqueo: el panel ofrece justo lo esperado', () => {
    for (const intervalo of [10, 15, 20, 30, 40, 60]) {
      for (const duracion of [20, 25, 30, 45, 60]) {
        for (const [escenario, base] of Object.entries(ESCENARIOS)) {
          for (const { ocupados, nombre: opciones } of repartos(base)) {
            const entrada = { apertura: APERTURA, cierre: CIERRE, intervalo, duracion, ocupados };
            const panel = calcularHoras({ ...entrada, servicioMasCorto: 20, ocultarHuecosCortos: false }).map((h) => h.inicio);
            const caso = `${escenario}; intervalo ${intervalo}, servicio ${duracion}, ${opciones}`;
            assert.deepEqual(panel.map(texto), esperadasPanel(entrada).map(texto), caso);
            // Lo que ve el cliente es válido y está dentro de lo del panel
            const cliente = calcularHoras({ ...entrada, servicioMasCorto: 20 }).map((h) => h.inicio);
            for (const s of cliente) {
              assert.ok(panel.includes(s), `${caso}: ${texto(s)} del cliente no está en el panel`);
              assert.ok(esValida(s, duracion, APERTURA, CIERRE, ocupados), `${caso}: ${texto(s)}`);
            }
          }
        }
      }
    }
  });

  test('un bloqueo sin opciones se comporta igual que con las dos en false', () => {
    const base = { apertura: APERTURA, cierre: CIERRE, intervalo: 20, duracion: 30, servicioMasCorto: 20 };
    assert.deepEqual(
      calcularHoras({ ...base, ocupados: [bloqueo(hm(10), hm(11, 5)), cita(hm(9), hm(9, 25))] }),
      calcularHoras({ ...base, ocupados: [bloqueo(hm(10), hm(11, 5), COMBINACIONES[0]), cita(hm(9), hm(9, 25))] }),
    );
  });

  test('las horas que siguen a una cita no cambian con ninguna opción (antes del cambio también se ofrecía 09:25)', () => {
    for (const o of COMBINACIONES) {
      const horas = calcularHoras({
        apertura: APERTURA, cierre: CIERRE, intervalo: 20, duracion: 30, servicioMasCorto: 20,
        ocupados: [cita(hm(9), hm(9, 25)), bloqueo(hm(10), hm(10, 30), o)],
      });
      assert.equal(horas.find((h) => h.inicio === hm(9, 25))?.pegada, true, nombre(o));
    }
  });

  describe('ejemplos concretos (apertura 9:00, intervalo 40: malla …11:40, 12:20, 13:00, 13:40, 14:20, 15:00…)', () => {
    // Bloqueo de 13:00 a 14:05; el negocio tiene un servicio de 10 min (no se ocultan horas por huecos cortos)
    const horas = (duracion: number, o: Opciones, desde: number, hasta: number) =>
      calcularHoras({
        apertura: hm(9), cierre: hm(18), intervalo: 40, duracion, servicioMasCorto: 10,
        ocupados: [bloqueo(hm(13), hm(14, 5), o)],
      })
        .map((h) => h.inicio)
        .filter((m) => m >= desde && m <= hasta)
        .map(texto);

    test('servicio de 30 min: la malla normal ofrece 14:20; "desde que termina" ofrece además 14:05', () => {
      const [ff, tf, ft, tt] = COMBINACIONES.map((o) => horas(30, o, hm(12), hm(15, 30)));
      assert.deepEqual(ff, ['12:20', '12:30', '14:20', '15:00']);
      assert.deepEqual(tf, ['12:20', '12:30', '14:05', '14:20', '15:00']);
      // Con 30 min y esta malla ninguna hora de la malla entra en el bloqueo: el cruce no agrega nada
      assert.deepEqual(ft, ff);
      assert.deepEqual(tt, tf);
    });

    test('servicio de 60 min: con cruce aparece 12:20 (termina 13:20, dentro del bloqueo)', () => {
      const [ff, tf, ft, tt] = COMBINACIONES.map((o) => horas(60, o, hm(11, 30), hm(15, 30)));
      assert.deepEqual(ff, ['11:40', '12:00', '14:20', '15:00']);
      assert.deepEqual(tf, ['11:40', '12:00', '14:05', '14:20', '15:00']);
      assert.deepEqual(ft, ['11:40', '12:00', '12:20', '14:20', '15:00']);
      assert.deepEqual(tt, ['11:40', '12:00', '12:20', '14:05', '14:20', '15:00']);
    });

    test('un bloqueo que termina justo en la malla ofrece esa hora (pegada) con las dos opciones', () => {
      for (const o of COMBINACIONES) {
        const r = calcularHoras({
          apertura: hm(9), cierre: hm(18), intervalo: 40, duracion: 30, servicioMasCorto: 10,
          ocupados: [bloqueo(hm(13), hm(14, 20), o)],
        });
        assert.equal(r.find((h) => h.inicio === hm(14, 20))?.pegada, true, nombre(o));
      }
    });

    test('con cruce, una cita no puede terminar después de que el bloqueo acaba ni empezar dentro', () => {
      // Bloqueo corto de 13:00 a 13:20 y servicio de 30 min: 12:50 termina 13:20 (justo); 12:51 terminaría 13:21
      const r = calcularHoras({
        apertura: hm(9), cierre: hm(18), intervalo: 10, duracion: 30, servicioMasCorto: 10,
        ocupados: [bloqueo(hm(13), hm(13, 20), { permiteCruce: true, ofertaDesdeFin: true })],
      }).map((h) => texto(h.inicio));
      assert.ok(r.includes('12:50'), r.join(' '));
      for (const h of ['12:51', '12:55', '13:00', '13:10']) assert.ok(!r.includes(h), h);
      assert.ok(r.includes('13:20'));
    });
  });

  test('dos bloqueos el mismo día con opciones distintas: cada uno aplica las suyas (apertura 9:00, intervalo 30, panel)', () => {
    // A: 10:00-11:10, solo "desde que termina". B: 14:00-15:10, solo "cruce"
    const ocupados = [
      bloqueo(hm(10), hm(11, 10), { ofertaDesdeFin: true }),
      bloqueo(hm(14), hm(15, 10), { permiteCruce: true }),
    ];
    const panel = (duracion: number, o: Tramo[]) =>
      calcularHoras({
        apertura: hm(9), cierre: hm(18), intervalo: 30, duracion, servicioMasCorto: 30, ocultarHuecosCortos: false,
        ocupados: o,
      }).map((h) => texto(h.inicio));
    // 60 min: tras A se ofrece 11:10 (su opción); antes de B, 13:30 termina 14:30 (cruce de B); tras B, malla (15:30)
    assert.deepEqual(panel(60, ocupados), ['09:00', '11:10', '11:30', '12:00', '12:30', '13:00', '13:30', '15:30', '16:00', '16:30', '17:00']);
    // Sin opciones en ninguno: ni 11:10 ni 13:30
    const sinOpciones = ocupados.map((t) => ({ ...t, ...COMBINACIONES[0] }));
    assert.deepEqual(panel(60, sinOpciones), ['09:00', '11:30', '12:00', '12:30', '13:00', '15:30', '16:00', '16:30', '17:00']);
    // Al revés (A con cruce, B con "desde que termina"): 09:30 entra en A; tras A, malla; tras B, 15:10
    const alReves = [
      bloqueo(hm(10), hm(11, 10), { permiteCruce: true }),
      bloqueo(hm(14), hm(15, 10), { ofertaDesdeFin: true }),
    ];
    assert.deepEqual(panel(60, alReves), ['09:00', '09:30', '11:30', '12:00', '12:30', '13:00', '15:10', '15:30', '16:00', '16:30', '17:00']);
  });

  test('dos bloqueos seguidos con opciones distintas: solo se entra en el primero, con la opción del primero', () => {
    const horas = (o1: Partial<Opciones>, o2: Partial<Opciones>) =>
      calcularHoras({
        apertura: hm(9), cierre: hm(18), intervalo: 10, duracion: 30, servicioMasCorto: 10, ocultarHuecosCortos: false,
        ocupados: [bloqueo(hm(12), hm(12, 20), o1), bloqueo(hm(12, 20), hm(12, 40), o2)],
      }).map((h) => texto(h.inicio));
    // El primero sin cruce y el segundo con cruce: no se entra en ninguno (11:30 termina 12:00, lo último)
    const soloSegundo = horas({}, { permiteCruce: true });
    assert.ok(soloSegundo.includes('11:30') && !soloSegundo.includes('11:40'), soloSegundo.join(' '));
    // El primero con cruce: se entra hasta su fin (11:50 termina 12:20), nunca más allá
    const soloPrimero = horas({ permiteCruce: true }, {});
    assert.ok(soloPrimero.includes('11:50') && !soloPrimero.includes('11:51') && !soloPrimero.includes('12:00'), soloPrimero.join(' '));
    assert.deepEqual(horas({ permiteCruce: true }, { permiteCruce: true }), soloPrimero);
  });

  test('dos bloqueos superpuestos con cruce: se ofrece la hora que termina justo donde empieza el segundo', () => {
    // Apertura 9:00, intervalo 40, servicio de 60 min; 10:00-11:00 y 10:30-11:30, los dos con cruce.
    // 09:30 termina 10:30: dentro del primero, justo donde empieza el segundo (antes no se ofrecía)
    for (const ocultarHuecosCortos of [true, false]) {
      const r = calcularHoras({
        apertura: hm(9), cierre: hm(12), intervalo: 40, duracion: 60, servicioMasCorto: 20, ocultarHuecosCortos,
        ocupados: [bloqueo(hm(10), hm(11), { permiteCruce: true }), bloqueo(hm(10, 30), hm(11, 30), { permiteCruce: true })],
      });
      assert.deepEqual(
        r.map((h) => [texto(h.inicio), h.pegada]),
        [['09:00', true], ['09:30', true], ['09:40', false]],
        `ocultarHuecosCortos=${ocultarHuecosCortos}`,
      );
    }
  });

  test('dos bloqueos que terminan a la vez: basta uno sin "desde que termina" para seguir la malla', () => {
    const horas = (o1: Partial<Opciones>, o2: Partial<Opciones>) =>
      calcularHoras({
        apertura: hm(9), cierre: hm(18), intervalo: 30, duracion: 30, servicioMasCorto: 10, ocultarHuecosCortos: false,
        ocupados: [bloqueo(hm(12), hm(12, 50), o1), bloqueo(hm(12, 20), hm(12, 50), o2)],
      }).map((h) => texto(h.inicio));
    assert.ok(horas({ ofertaDesdeFin: true }, { ofertaDesdeFin: true }).includes('12:50'));
    assert.ok(!horas({ ofertaDesdeFin: true }, {}).includes('12:50'));
    assert.ok(!horas({}, { ofertaDesdeFin: true }).includes('12:50'));
  });
});

describe('opciones de cada bloqueo (API)', () => {
  let ctx: Contexto;
  let tokenAdmin: string;
  const FECHA = fechaEnDias(3);
  const DIA_SEMANA = new Date(`${FECHA}T12:00:00Z`).getUTCDay();
  const HORA_BLOQUEADA = 'El profesional no atiende en ese horario. Por favor elige otra hora.';
  const NO_DISPONIBLE = 'Esa hora no está disponible para este profesional y servicio. Elige una de las horas libres.';
  let telefono = 3100000700;
  const horasDe = async (barberoId: string, servicioId: string) => {
    const r = await pedir(
      ctx,
      `/api/v1/citas/disponibilidad?empresaId=emp_a&barberoId=${barberoId}&servicioId=${servicioId}&fecha=${FECHA}`,
    );
    assert.equal(r.estado, 200, r.texto);
    return (r.json.horas as { inicio: string }[]).map((h) => h.inicio);
  };
  const reservar = (hora: string, extra: Record<string, unknown> = {}) =>
    pedir(ctx, '/api/v1/citas', {
      method: 'POST',
      body: reservaValida({ fecha: FECHA, hora, telefono: String(++telefono), ...extra }),
    });
  const desdePanel = (hora: string, extra: Record<string, unknown> = {}) =>
    pedir(ctx, '/api/v1/citas/panel', {
      method: 'POST',
      token: tokenAdmin,
      body: {
        barberoId: 'barb_a', servicioId: 'serv_a', fecha: FECHA, hora, nombre: 'Cliente del panel',
        telefono: String(++telefono), autorizacion_registrada_por_negocio: true, ...extra,
      },
    });
  const crearBloqueo = (body: Record<string, unknown>) =>
    pedir(ctx, '/api/v1/bloqueos', { method: 'POST', token: tokenAdmin, body });
  const bloquear = async (barberoId: string, horaInicio: string, horaFin: string, o: Partial<Opciones> = {}) => {
    const r = await crearBloqueo({ barberoId, fecha: FECHA, horaInicio, horaFin, ...o });
    assert.equal(r.estado, 201, r.texto);
    return r.json;
  };

  before(async () => {
    ctx = await iniciar();
    tokenAdmin = await iniciarSesion(ctx, 'admin.a', '1234');
    await ctx.pool.query(`UPDATE horarios_empresa SET hora_apertura = '09:00', hora_cierre = '18:00' WHERE empresa_id = 'emp_a'`);
    await ctx.pool.query(`UPDATE empresas SET intervalo_minutos = 40 WHERE id = 'emp_a'`);
    // Malla (apertura 9:00, intervalo 40): 9:00, 9:40, 10:20, 11:00, 11:40, 12:20, 13:00, 13:40, 14:20, 15:00…
    // barb_a, el mismo día y con opciones distintas: 10:00-11:05 "desde que termina" y 13:00-14:05 sin opciones
    await bloquear('barb_a', '10:00', '11:05', { ofertaDesdeFin: true });
    await bloquear('barb_a', '13:00', '14:05');
    // barb_a2: 15:00-15:20 con cruce; dos seguidos 16:00-16:20 (con cruce) y 16:20-16:40 (sin); 17:20-17:50 sin cruce
    await bloquear('barb_a2', '15:00', '15:20', { permiteCruce: true });
    await bloquear('barb_a2', '16:00', '16:20', { permiteCruce: true });
    await bloquear('barb_a2', '16:20', '16:40');
    await bloquear('barb_a2', '17:20', '17:50');
    // Semanal (el día de la semana de FECHA) con las dos opciones: 11:00-11:20
    const semanal = await crearBloqueo({
      barberoId: 'barb_a2', diaSemana: DIA_SEMANA, horaInicio: '11:00', horaFin: '11:20', ofertaDesdeFin: true, permiteCruce: true,
    });
    assert.equal(semanal.estado, 201, semanal.texto);
  });
  after(() => ctx.cerrar());

  test('POST guarda las opciones (false por defecto), las valida y GET las devuelve en cada bloqueo', async () => {
    const lista = await pedir(ctx, '/api/v1/bloqueos?barberoId=barb_a', { token: tokenAdmin });
    assert.equal(lista.estado, 200, lista.texto);
    const resumen = (lista.json as Record<string, unknown>[]).map((b) => [b.horaInicio, b.ofertaDesdeFin, b.permiteCruce]);
    assert.deepEqual(resumen, [['10:00', true, false], ['13:00', false, false]]);
    const deA2 = await pedir(ctx, '/api/v1/bloqueos?barberoId=barb_a2', { token: tokenAdmin });
    const semanal = (deA2.json as Record<string, unknown>[]).find((b) => b.tipo === 'semanal');
    assert.deepEqual(
      { diaSemana: semanal?.diaSemana, ofertaDesdeFin: semanal?.ofertaDesdeFin, permiteCruce: semanal?.permiteCruce },
      { diaSemana: DIA_SEMANA, ofertaDesdeFin: true, permiteCruce: true },
    );
    // El calendario usa la misma forma
    const cal = await pedir(ctx, `/api/v1/bloqueos/calendario?desde=${FECHA}&hasta=${FECHA}&barberoId=barb_a`, { token: tokenAdmin });
    assert.deepEqual(
      (cal.json.bloqueos as Record<string, unknown>[]).map((b) => [b.horaInicio, b.ofertaDesdeFin, b.permiteCruce]),
      resumen,
    );

    for (const [campo, valor] of [['ofertaDesdeFin', 'si'], ['permiteCruce', 1]] as const) {
      const malo = await crearBloqueo({ barberoId: 'barb_a', fecha: FECHA, horaInicio: '17:00', horaFin: '17:10', [campo]: valor });
      assert.equal(malo.estado, 400, malo.texto);
      assert.deepEqual(malo.json, { error: `Envía "${campo}": true o false` });
    }
  });

  test('el intervalo del negocio vuelve a tener solo intervaloMinutos y las columnas del negocio ya no existen', async () => {
    const r = await pedir(ctx, '/api/v1/admin/empresa/intervalo', { token: tokenAdmin });
    assert.deepEqual(r.json, { intervaloMinutos: 40, opciones: [10, 20, 30, 40, 50, 60] });
    const columnas = await ctx.pool.query(
      `SELECT column_name FROM information_schema.columns WHERE table_name = 'empresas' AND column_name LIKE 'bloqueo_%'`,
    );
    assert.deepEqual(columnas.rows, []);
  });

  test('el mismo día: tras el bloqueo con "desde que termina" se ofrece 11:05; tras el que no la tiene, 14:20 y no 14:05', async () => {
    const horas = await horasDe('barb_a', 'serv_a');
    assert.ok(horas.includes('11:05'), horas.join(' '));
    assert.ok(!horas.includes('14:05') && horas.includes('14:20'), horas.join(' '));
    // El panel tampoco ofrece 14:05, así que no la acepta
    const r = await desdePanel('02:05 PM');
    assert.equal(r.estado, 409);
    assert.deepEqual(r.json, { error: NO_DISPONIBLE });
    const ok = await desdePanel('11:05 AM');
    assert.equal(ok.estado, 201, ok.texto);
  });

  test('sin cruce: una cita que entra en el bloqueo se rechaza en la reserva y en el panel', async () => {
    assert.ok(!(await horasDe('barb_a', 'serv_a_largo')).includes('12:20'));
    const r = await reservar('12:20 PM', { servicioId: 'serv_a_largo' });
    assert.equal(r.estado, 409);
    assert.deepEqual(r.json, { error: HORA_BLOQUEADA });
    assert.equal((await desdePanel('12:20 PM', { servicioId: 'serv_a_largo' })).estado, 409);
  });

  describe('con cruce en el bloqueo', () => {
    // Cada prueba empieza con la agenda libre (las citas de una no chocan con las horas de la siguiente)
    afterEach(async () => {
      await ctx.pool.query(`UPDATE citas SET estado = 'CANCELADA', cancelada_en = now() WHERE fecha = $1`, [FECHA]);
    });

    test('el cliente ve y puede reservar una cita que termina dentro del bloqueo', async () => {
      // barb_a2: 14:20 (60 min) termina 15:20, justo cuando acaba el bloqueo de 15:00 a 15:20
      assert.ok((await horasDe('barb_a2', 'serv_a_largo')).includes('14:20'));
      const r = await reservar('02:20 PM', { barberoId: 'barb_a2', servicioId: 'serv_a_largo' });
      assert.equal(r.estado, 201, r.texto);
    });

    test('el panel ofrece y acepta la misma hora', async () => {
      const disp = await pedir(
        ctx,
        `/api/v1/citas/panel/disponibilidad?barberoId=barb_a2&servicioId=serv_a_largo&fecha=${FECHA}`,
        { token: tokenAdmin },
      );
      assert.equal(disp.estado, 200, disp.texto);
      assert.ok((disp.json.horas as { inicio: string }[]).some((h) => h.inicio === '14:20'));
      const r = await desdePanel('02:20 PM', { barberoId: 'barb_a2', servicioId: 'serv_a_largo' });
      assert.equal(r.estado, 201, r.texto);
    });

    test('rechaza empezar dentro del bloqueo y terminar un minuto después de que acaba', async () => {
      // barb_a2, bloqueo de 15:00 a 15:20, servicio de 30 min
      for (const hora of ['02:51 PM', '03:00 PM', '03:05 PM']) {
        const r = await reservar(hora, { barberoId: 'barb_a2' });
        assert.equal(r.estado, 409, hora);
        assert.deepEqual(r.json, { error: HORA_BLOQUEADA }, hora);
      }
      // Termina justo cuando acaba el bloqueo: sí
      assert.equal((await reservar('02:50 PM', { barberoId: 'barb_a2' })).estado, 201);
    });

    test('con dos bloqueos seguidos solo puede entrar en el primero, hasta su fin', async () => {
      // 16:00-16:20 (cruce) y 16:20-16:40 (sin): 15:55 terminaría 16:25 (pasa el fin del primero) → no; 15:50 → sí
      const r = await reservar('03:55 PM', { barberoId: 'barb_a2' });
      assert.equal(r.estado, 409);
      assert.equal((await reservar('03:50 PM', { barberoId: 'barb_a2' })).estado, 201);
    });

    test('un bloqueo semanal con las dos opciones: se puede entrar en él y se ofrece la hora en que termina', async () => {
      // 11:00-11:20 semanal: 10:50 (30 min) termina 11:20; 11:20 no está en la malla pero se ofrece
      const horas = await horasDe('barb_a2', 'serv_a');
      assert.ok(horas.includes('10:50') && horas.includes('11:20'), horas.join(' '));
      assert.equal((await reservar('10:55 AM', { barberoId: 'barb_a2' })).estado, 409);
      const r = await reservar('10:50 AM', { barberoId: 'barb_a2' });
      assert.equal(r.estado, 201, r.texto);
    });

    test('reprogramar sigue la regla de cada bloqueo', async () => {
      const cuenta = await registrarCliente(ctx, 'cruce.bloqueo@correo.com', CLAVE_CLIENTE);
      assert.equal(cuenta.estado, 201, cuenta.texto);
      const creada = await pedir(ctx, '/api/v1/citas', {
        method: 'POST',
        token: cuenta.json.token,
        body: reservaValida({ fecha: FECHA, hora: '09:40 AM', servicioId: 'serv_a_largo', barberoId: 'barb_a2' }),
      });
      assert.equal(creada.estado, 201, creada.texto);
      const mover = (hora: string) =>
        pedir(ctx, `/api/v1/mi-cuenta/citas/${creada.json.cita.id}/reprogramar`, {
          method: 'PATCH', token: cuenta.json.token, body: { fecha: FECHA, hora },
        });
      // 60 min: 14:21 terminaría 15:21 (un minuto después del bloqueo con cruce de 15:00 a 15:20); 15:10 empieza dentro;
      // 16:40 terminaría 17:40, dentro del bloqueo de 17:20 a 17:50, que no permite cruce
      for (const hora of ['02:21 PM', '03:10 PM', '04:40 PM']) {
        const r = await mover(hora);
        assert.equal(r.estado, 409, hora);
        assert.deepEqual(r.json, { error: HORA_BLOQUEADA }, hora);
      }
      const r = await mover('02:10 PM');
      assert.equal(r.estado, 200, r.texto);
    });
  });

  describe('crear un bloqueo con cruce sobre citas que ya entraron en él', () => {
    // barb_a2, libre de 12:00 a 15:00. Cada prueba deja la agenda y los bloqueos como estaban
    const creados: string[] = [];
    const crear = async (body: Record<string, unknown>) => {
      const r = await crearBloqueo({ barberoId: 'barb_a2', ...body });
      if (r.estado === 201) creados.push(r.json.id as string);
      return r;
    };
    const borrar = async (id: string) => {
      const r = await pedir(ctx, `/api/v1/bloqueos/${id}`, { method: 'DELETE', token: tokenAdmin });
      assert.equal(r.estado, 200, r.texto);
      creados.splice(creados.indexOf(id), 1);
    };
    afterEach(async () => {
      for (const id of [...creados]) await borrar(id);
      await ctx.pool.query(`UPDATE citas SET estado = 'CANCELADA', cancelada_en = now() WHERE fecha = $1`, [FECHA]);
    });

    for (const [tipo, cuando] of [
      ['de una fecha', { fecha: FECHA }],
      ['semanal', { diaSemana: DIA_SEMANA }],
    ] as const) {
      test(`${tipo}: borrar y crear uno idéntico funciona; sin cruce sigue dando 409`, async () => {
        const datos = { ...cuando, horaInicio: '12:30', horaFin: '13:00', permiteCruce: true };
        const primero = await crear(datos);
        assert.equal(primero.estado, 201, primero.texto);
        // 12:10 (30 min) termina 12:40, dentro del bloqueo
        const cita = await reservar('12:10 PM', { barberoId: 'barb_a2' });
        assert.equal(cita.estado, 201, cita.texto);
        await borrar(primero.json.id as string);

        const otraVez = await crear(datos);
        assert.equal(otraVez.estado, 201, otraVez.texto);
        assert.equal(otraVez.json.permiteCruce, true);
        await borrar(otraVez.json.id as string);

        // La misma cita completada también se acepta
        await ctx.pool.query(`UPDATE citas SET estado = 'COMPLETADA', completada_en = now(), porcentaje_ganancia = 50 WHERE id = $1`, [cita.json.cita.id]);
        const conCompletada = await crear(datos);
        assert.equal(conCompletada.estado, 201, conCompletada.texto);
        await borrar(conCompletada.json.id as string);

        const sinCruce = await crear({ ...datos, permiteCruce: false });
        assert.equal(sinCruce.estado, 409, sinCruce.texto);
        assert.deepEqual(sinCruce.json, { error: 'Hay una cita en ese horario' });
      });
    }

    test('con cruce sigue dando 409 si una cita empieza dentro del bloqueo o termina después de que acaba', async () => {
      // Cita 13:40-14:10: empieza dentro de 13:30-14:00, 13:30-14:30 y 13:00-14:00; empieza antes de 13:50-14:00 y termina después
      assert.equal((await reservar('01:40 PM', { barberoId: 'barb_a2' })).estado, 201);
      for (const [horaInicio, horaFin] of [['13:30', '14:00'], ['13:30', '14:30'], ['13:00', '14:00'], ['13:50', '14:00']]) {
        const r = await crear({ fecha: FECHA, horaInicio, horaFin, permiteCruce: true });
        assert.equal(r.estado, 409, `${horaInicio}-${horaFin}: ${r.texto}`);
        assert.deepEqual(r.json, { error: 'Hay una cita en ese horario' });
      }
      // Termina justo cuando acaba la cita: la cita empieza antes y termina dentro, como máximo en su fin
      const r = await crear({ fecha: FECHA, horaInicio: '13:50', horaFin: '14:10', permiteCruce: true });
      assert.equal(r.estado, 201, r.texto);
    });
  });
});
