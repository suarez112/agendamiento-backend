import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { bloqueoSigueLasHoras, calcularHoras, type Tramo } from '../src/modules/citas/disponibilidad.js';
import { FECHA_FUTURA, fechaEnDias } from './apoyo/baseDePrueba.js';
import { type Contexto, iniciar, iniciarSesion, pedir, reservaValida } from './apoyo/servidor.js';

const hm = (h: number, m = 0) => h * 60 + m;

// Copia de la regla anterior (malla alineada a la medianoche; la apertura vale como inicio y el cierre como fin),
// solo para comparar: con una apertura exacta la regla nueva debe dar lo mismo.
const reglaAnterior = (apertura: number, cierre: number, intervalo: number, inicio: number, fin: number) =>
  (inicio % intervalo === 0 || inicio === apertura) && (fin % intervalo === 0 || fin === cierre);

describe('bloqueos: mismas horas que la reserva (cálculo)', () => {
  test('con 10, 15, 20, 30 y 60 min y apertura exacta, sin citas ni bloqueos, da lo mismo que antes', () => {
    let casos = 0;
    for (const intervalo of [10, 15, 20, 30, 60]) {
      for (const apertura of [hm(6), hm(7), hm(8), hm(9), hm(10)].filter((a) => a % intervalo === 0)) {
        for (const cierre of [hm(17), hm(18, 30), hm(19, 45), hm(20)]) {
          for (let inicio = apertura; inicio < cierre; inicio += 5) {
            for (let fin = inicio + 5; fin <= cierre; fin += 5) {
              const nueva = bloqueoSigueLasHoras({ apertura, cierre, intervalo, ocupados: [] }, inicio, fin);
              assert.equal(nueva, reglaAnterior(apertura, cierre, intervalo, inicio, fin), `${intervalo} ${apertura} ${inicio}-${fin}`);
              casos++;
            }
          }
        }
      }
    }
    assert.ok(casos > 50_000);
  });

  test('con apertura exacta y citas o bloqueos, solo se agregan las horas pegadas a ellos', () => {
    const ocupados: Tramo[] = [
      { inicio: hm(9, 10), fin: hm(9, 50) },
      { inicio: hm(12), fin: hm(13) },
      { inicio: hm(15, 25), fin: hm(16, 5) },
    ];
    const bordes = new Set(ocupados.flatMap((t) => [t.inicio, t.fin]));
    for (const intervalo of [10, 15, 20, 30, 60]) {
      const apertura = hm(8);
      const cierre = hm(18);
      for (let inicio = apertura; inicio < cierre; inicio += 5) {
        for (let fin = inicio + 5; fin <= cierre; fin += 5) {
          const antes = reglaAnterior(apertura, cierre, intervalo, inicio, fin);
          const ahora = bloqueoSigueLasHoras({ apertura, cierre, intervalo, ocupados }, inicio, fin);
          if (antes) assert.ok(ahora, `lo que antes valía sigue valiendo: ${intervalo} ${inicio}-${fin}`);
          else if (ahora) assert.ok(bordes.has(inicio) || bordes.has(fin), `solo cambia en un borde: ${intervalo} ${inicio}-${fin}`);
        }
      }
    }
  });

  // Cita de 10:20 a 11:10 y bloqueo de 13:00 a 14:00, como en las pruebas de las horas de reserva
  const ocupados: Tramo[] = [
    { inicio: hm(10, 20), fin: hm(11, 10) },
    { inicio: hm(13), fin: hm(14) },
  ];

  for (const intervalo of [40, 50]) {
    for (const apertura of [hm(9), hm(9, 30), hm(8, 15)]) {
      const cierre = hm(18);
      const e = { apertura, cierre, intervalo, ocupados };
      const nombre = `${intervalo} min, apertura ${Math.floor(apertura / 60)}:${String(apertura % 60).padStart(2, '0')}`;

      test(`${nombre}: toda hora que ofrece la reserva sirve para empezar y terminar un bloqueo`, () => {
        const horas = calcularHoras({ ...e, duracion: intervalo, servicioMasCorto: intervalo, ocultarHuecosCortos: false });
        const malla = horas.filter((h) => !h.pegada).map((h) => h.inicio);
        assert.ok(malla.length > 0);
        for (const h of malla) {
          assert.equal((h - apertura) % intervalo, 0);
          assert.ok(bloqueoSigueLasHoras(e, h, h + intervalo), `empieza ${h}`);
          assert.ok(bloqueoSigueLasHoras(e, apertura, h), `termina ${h}`);
        }
        // Pegadas al fin de la cita y del bloqueo
        assert.ok(horas.some((h) => h.inicio === hm(11, 10)) && bloqueoSigueLasHoras(e, hm(11, 10), apertura + 4 * intervalo));
        assert.ok(horas.some((h) => h.inicio === hm(14)) && bloqueoSigueLasHoras(e, hm(14), cierre));
        // Termina justo cuando empieza la cita o el bloqueo
        assert.ok(bloqueoSigueLasHoras(e, apertura, hm(10, 20)));
        assert.ok(bloqueoSigueLasHoras(e, apertura, hm(13)));
      });

      test(`${nombre}: una hora fuera de la malla que no está pegada a nada se rechaza`, () => {
        for (let m = apertura; m < cierre; m += 5) {
          const enMalla = (m - apertura) % intervalo === 0;
          const pegadaInicio = ocupados.some((t) => t.fin === m);
          assert.equal(bloqueoSigueLasHoras(e, m, cierre), enMalla || pegadaInicio, `inicio ${m}`);
        }
      });
    }
  }

  test('ejemplos: apertura 9:00 con 40 min', () => {
    const e = { apertura: hm(9), cierre: hm(18), intervalo: 40, ocupados: [] };
    assert.ok(bloqueoSigueLasHoras(e, hm(9, 40), hm(10, 20)));
    assert.ok(!bloqueoSigueLasHoras(e, hm(9, 30), hm(10, 20)), '9:30 no es una hora de la malla');
    assert.ok(!bloqueoSigueLasHoras(e, hm(10), hm(10, 40)), '10:00 tampoco (antes, alineada al reloj, sí)');
    assert.ok(bloqueoSigueLasHoras(e, hm(17), hm(18)), 'el cierre vale como fin');
  });
});

// Integración: la validación de POST /bloqueos usa la apertura del día y las citas y bloqueos del profesional
describe('bloqueos: mismas horas que la reserva (API)', () => {
  let ctx: Contexto;
  let token: string;
  const diaSemana = new Date(`${FECHA_FUTURA}T00:00:00Z`).getUTCDay();
  const bloquear = (body: Record<string, unknown>) =>
    pedir(ctx, '/api/v1/bloqueos', { method: 'POST', token, body: { barberoId: 'barb_a', ...body } });
  const MENSAJE = (n: number) => `Las horas del bloqueo deben seguir el intervalo de horarios del negocio: de ${n} en ${n} minutos.`;
  const configurar = async (apertura: string, intervalo: number) => {
    await ctx.pool.query(`UPDATE horarios_empresa SET hora_apertura = $1::time, hora_cierre = '18:00' WHERE empresa_id = 'emp_a'`, [
      apertura,
    ]);
    await ctx.pool.query(`UPDATE empresas SET intervalo_minutos = $1 WHERE id = 'emp_a'`, [intervalo]);
  };

  before(async () => {
    ctx = await iniciar();
    token = await iniciarSesion(ctx, 'admin.a', '1234');
  });
  after(() => ctx.cerrar());

  test('apertura 9:00 y 40 min: un bloqueo puede empezar a las 9:40 (la reserva la ofrece) y no a las 9:30', async () => {
    await configurar('09:00', 40);
    const horas = await pedir(
      ctx,
      `/api/v1/citas/disponibilidad?empresaId=emp_a&barberoId=barb_a&servicioId=serv_a&fecha=${FECHA_FUTURA}`,
    );
    assert.ok(horas.json.horas.some((h: { inicio: string }) => h.inicio === '09:40'));

    const ok = await bloquear({ fecha: FECHA_FUTURA, horaInicio: '09:40', horaFin: '10:20' });
    assert.equal(ok.estado, 201, ok.texto);
    const mal = await bloquear({ fecha: FECHA_FUTURA, horaInicio: '09:30', horaFin: '10:20' });
    assert.equal(mal.estado, 400);
    assert.deepEqual(mal.json, { error: MENSAJE(40) });
    const semanal = await bloquear({ diaSemana: (diaSemana + 1) % 7, horaInicio: '11:00', horaFin: '11:40' });
    assert.equal(semanal.estado, 201, semanal.texto);
  });

  test('apertura 8:15 y 50 min: pegado al fin de una cita y al de otro bloqueo de ese día', async () => {
    await configurar('08:15', 50);
    const fecha = fechaEnDias(3);
    // Cita de 10:00 a 10:30 (fuera de la malla 8:15, 9:05, 9:55, 10:45…)
    const cita = await pedir(ctx, '/api/v1/citas', {
      method: 'POST',
      body: reservaValida({ fecha, hora: '10:00 AM', telefono: '3100000201' }),
    });
    assert.equal(cita.estado, 201, cita.texto);
    const pegado = await bloquear({ fecha, horaInicio: '10:30', horaFin: '11:35' });
    assert.equal(pegado.estado, 201, pegado.texto);
    // Pegado al fin del bloqueo anterior (11:35 está en la malla); y 12:00 no está en la malla ni pegado a nada
    const otro = await bloquear({ fecha, horaInicio: '11:35', horaFin: '12:25' });
    assert.equal(otro.estado, 201, otro.texto);
    const mal = await bloquear({ fecha, horaInicio: '12:30', horaFin: '13:15' });
    assert.equal(mal.estado, 400);
    assert.deepEqual(mal.json, { error: MENSAJE(50) });
    // Termina justo cuando empieza la cita (10:00), empezando en la malla
    const antes = await bloquear({ fecha, horaInicio: '09:05', horaFin: '10:00' });
    assert.equal(antes.estado, 201, antes.texto);
  });

  test('un bloqueo semanal se pega a otro semanal guardado (aunque esté fuera de la malla), no a una cita de una sola fecha', async () => {
    await configurar('09:30', 40);
    // Malla: 9:30, 10:10, 10:50, 11:30, 12:10, 12:50, 13:30, 14:10…. Otro profesional, para no cruzarse con las demás pruebas.
    const dia = new Date(`${fechaEnDias(4)}T00:00:00Z`).getUTCDay();
    // Un bloqueo guardado antes, fuera de la malla (10:10 a 10:35): no se toca y sirve de borde
    await ctx.pool.query(
      `INSERT INTO bloqueos (barbero_id, dia_semana, hora_inicio, hora_fin, es_repetitivo) VALUES ('barb_a2', $1, '10:10', '10:35', true)`,
      [dia],
    );
    const pegado = await bloquear({ barberoId: 'barb_a2', diaSemana: dia, horaInicio: '10:35', horaFin: '11:30' });
    assert.equal(pegado.estado, 201, pegado.texto);

    // Cita de una sola fecha de 13:00 a 14:00
    const cita = await pedir(ctx, '/api/v1/citas', {
      method: 'POST',
      body: reservaValida({ barberoId: 'barb_a2', servicioId: 'serv_a_largo', fecha: fechaEnDias(4), hora: '01:00 PM', telefono: '3100000202' }),
    });
    assert.equal(cita.estado, 201, cita.texto);
    const pegadoACita = await bloquear({ barberoId: 'barb_a2', diaSemana: dia, horaInicio: '14:00', horaFin: '14:50' });
    assert.equal(pegadoACita.estado, 400, '14:00 (fin de una cita de una sola fecha) no vale para un bloqueo semanal');
    // El mismo borde sí vale para un bloqueo de esa fecha
    const deEsaFecha = await bloquear({ barberoId: 'barb_a2', fecha: fechaEnDias(4), horaInicio: '14:00', horaFin: '14:50' });
    assert.equal(deEsaFecha.estado, 201, deEsaFecha.texto);
  });

  test('apertura 8:00 y 30 min (exacta): mismas respuestas que antes', async () => {
    await configurar('08:00', 30);
    const fecha = fechaEnDias(6);
    assert.equal((await bloquear({ fecha, horaInicio: '10:30', horaFin: '11:00' })).estado, 201);
    assert.equal((await bloquear({ fecha, horaInicio: '17:30', horaFin: '18:00' })).estado, 201);
    const mal = await bloquear({ fecha, horaInicio: '12:15', horaFin: '13:00' });
    assert.equal(mal.estado, 400);
    assert.deepEqual(mal.json, { error: MENSAJE(30) });
  });

  test('un profesional de otro negocio no hace válidas horas pegadas a lo suyo (sigue en 400, sin revelar nada)', async () => {
    await configurar('08:00', 30);
    // cita_b de emp_b es de 10:00 a 10:30; 10:30 está en la malla, así que se usa un bloqueo de emp_b de 10:30 a 10:45
    await ctx.pool.query(
      `INSERT INTO bloqueos (barbero_id, fecha_especifica, hora_inicio, hora_fin, es_repetitivo) VALUES ('admin_b', $1, '10:30', '10:45', false)`,
      [FECHA_FUTURA],
    );
    const r = await pedir(ctx, '/api/v1/bloqueos', {
      method: 'POST',
      token,
      body: { barberoId: 'admin_b', fecha: FECHA_FUTURA, horaInicio: '10:45', horaFin: '11:30' },
    });
    assert.equal(r.estado, 400);
    assert.deepEqual(r.json, { error: MENSAJE(30) });
  });
});
