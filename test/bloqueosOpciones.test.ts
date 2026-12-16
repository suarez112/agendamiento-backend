import assert from 'node:assert/strict';
import { after, afterEach, before, describe, test } from 'node:test';
import { calcularHoras, type Tramo } from '../src/modules/citas/disponibilidad.js';
import { fechaEnDias } from './apoyo/baseDePrueba.js';
import { CLAVE_CLIENTE, type Contexto, iniciar, iniciarSesion, pedir, registrarCliente, reservaValida } from './apoyo/servidor.js';

// Opciones del negocio sobre los bloqueos (migración 043), apagadas por defecto:
// - bloqueo_oferta_desde_fin: tras un bloqueo que termina fuera de la malla, ofrecer la hora en que termina (true) o la
//   siguiente de la malla (false). Solo cambia lo que nace al terminar un bloqueo, no lo que sigue a una cita.
// - bloqueo_permite_cruce: una cita puede empezar antes del bloqueo y terminar dentro de él, como máximo cuando termina.

const hm = (h: number, m = 0) => h * 60 + m;
const texto = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const cita = (inicio: number, fin: number): Tramo => ({ inicio, fin });
const bloqueo = (inicio: number, fin: number): Tramo => ({ inicio, fin, bloqueo: true });

type Opciones = { ofertaDesdeFinBloqueo: boolean; permiteCruceBloqueo: boolean };
const COMBINACIONES: Opciones[] = [
  { ofertaDesdeFinBloqueo: false, permiteCruceBloqueo: false },
  { ofertaDesdeFinBloqueo: true, permiteCruceBloqueo: false },
  { ofertaDesdeFinBloqueo: false, permiteCruceBloqueo: true },
  { ofertaDesdeFinBloqueo: true, permiteCruceBloqueo: true },
];
const nombre = (o: Opciones) => `desdeFin=${o.ofertaDesdeFinBloqueo} cruce=${o.permiteCruceBloqueo}`;

// Verificador independiente, minuto a minuto (sin la lógica por espacios libres de calcularHoras)
const esValida = (s: number, d: number, apertura: number, cierre: number, ocupados: Tramo[], cruce: boolean) =>
  s >= apertura &&
  s + d <= cierre &&
  ocupados.every((t) => {
    const seCruzan = s < t.fin && s + d > t.inicio;
    if (!seCruzan) return true;
    // Con cruce: empieza antes del bloqueo y termina, como máximo, cuando el bloqueo termina
    return Boolean(t.bloqueo) && cruce && s < t.inicio && s + d <= t.fin;
  });

// Panel (sin ocultar huecos cortos): horas válidas que caen en la malla o pegadas a algo, menos la "zona muerta" de la
// malla normal (de donde termina un bloqueo fuera de la malla hasta la siguiente hora de la malla)
const esperadasPanel = (p: { apertura: number; cierre: number; intervalo: number; duracion: number; ocupados: Tramo[] } & Opciones) => {
  const { apertura, cierre, intervalo, duracion: d, ocupados } = p;
  const enMalla = (m: number) => (m - apertura) % intervalo === 0;
  const siguiente = (m: number) => apertura + Math.ceil((m - apertura) / intervalo) * intervalo;
  const libre = (a: number, b: number) => ocupados.every((t) => t.fin <= a || t.inicio >= b);
  const esperadas: number[] = [];
  for (let s = apertura; s < cierre; s++) {
    if (!esValida(s, d, apertura, cierre, ocupados, p.permiteCruceBloqueo)) continue;
    const candidata =
      enMalla(s) ||
      ocupados.some((t) => t.fin === s) ||
      s + d === cierre ||
      ocupados.some((t) => t.inicio === s + d) ||
      (p.permiteCruceBloqueo && ocupados.some((t) => t.bloqueo && t.fin === s + d));
    const muerta =
      !p.ofertaDesdeFinBloqueo &&
      ocupados.some(
        (b) =>
          b.bloqueo &&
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

describe('opciones de los bloqueos (cálculo)', () => {
  const APERTURA = hm(8);
  const CIERRE = hm(12);
  const ESCENARIOS: Record<string, Tramo[]> = {
    'bloqueo a media mañana que termina fuera de la malla': [bloqueo(hm(10), hm(11, 5))],
    'bloqueo al inicio del día': [bloqueo(hm(8), hm(8, 35))],
    'bloqueo al final del día': [bloqueo(hm(11, 10), hm(12))],
    'bloqueo que termina en un punto de la malla': [bloqueo(hm(10), hm(11))],
    'dos bloqueos seguidos': [bloqueo(hm(9), hm(9, 45)), bloqueo(hm(9, 45), hm(10, 25))],
    'bloqueo pegado después de una cita': [cita(hm(10), hm(10, 30)), bloqueo(hm(10, 30), hm(11, 5))],
    'cita pegada después de un bloqueo': [bloqueo(hm(9), hm(9, 35)), cita(hm(9, 35), hm(10, 5))],
    'cita que termina fuera de la malla, sin bloqueos': [cita(hm(9), hm(9, 25))],
  };

  test('intervalos 10, 15, 20, 30, 40 y 60 × duraciones × las 4 combinaciones: el panel ofrece justo lo esperado', () => {
    for (const intervalo of [10, 15, 20, 30, 40, 60]) {
      for (const duracion of [20, 25, 30, 45, 60]) {
        for (const opciones of COMBINACIONES) {
          for (const [escenario, ocupados] of Object.entries(ESCENARIOS)) {
            const entrada = { apertura: APERTURA, cierre: CIERRE, intervalo, duracion, ocupados, ...opciones };
            const panel = calcularHoras({ ...entrada, servicioMasCorto: 20, ocultarHuecosCortos: false }).map((h) => h.inicio);
            const caso = `${escenario}; intervalo ${intervalo}, servicio ${duracion}, ${nombre(opciones)}`;
            assert.deepEqual(panel.map(texto), esperadasPanel(entrada).map(texto), caso);
            // Lo que ve el cliente es válido y está dentro de lo del panel
            const cliente = calcularHoras({ ...entrada, servicioMasCorto: 20 }).map((h) => h.inicio);
            for (const s of cliente) {
              assert.ok(panel.includes(s), `${caso}: ${texto(s)} del cliente no está en el panel`);
              assert.ok(esValida(s, duracion, APERTURA, CIERRE, ocupados, opciones.permiteCruceBloqueo), `${caso}: ${texto(s)}`);
            }
          }
        }
      }
    }
  });

  test('sin ninguna opción (los valores por defecto) se comporta igual que con las dos en false', () => {
    const ocupados = [bloqueo(hm(10), hm(11, 5)), cita(hm(9), hm(9, 25))];
    const base = { apertura: APERTURA, cierre: CIERRE, intervalo: 20, duracion: 30, servicioMasCorto: 20, ocupados };
    assert.deepEqual(calcularHoras(base), calcularHoras({ ...base, ofertaDesdeFinBloqueo: false, permiteCruceBloqueo: false }));
  });

  test('las horas que siguen a una cita no cambian con ninguna opción (antes del cambio también se ofrecía 09:25)', () => {
    for (const opciones of COMBINACIONES) {
      const horas = calcularHoras({
        apertura: APERTURA, cierre: CIERRE, intervalo: 20, duracion: 30, servicioMasCorto: 20,
        ocupados: [cita(hm(9), hm(9, 25))], ...opciones,
      });
      assert.equal(horas.find((h) => h.inicio === hm(9, 25))?.pegada, true, nombre(opciones));
    }
  });

  describe('ejemplos concretos (apertura 9:00, intervalo 40: malla …11:40, 12:20, 13:00, 13:40, 14:20, 15:00…)', () => {
    // Bloqueo de 13:00 a 14:05; el negocio tiene un servicio de 10 min (no se ocultan horas por huecos cortos)
    const horas = (duracion: number, o: Opciones, desde: number, hasta: number) =>
      calcularHoras({
        apertura: hm(9), cierre: hm(18), intervalo: 40, duracion, servicioMasCorto: 10,
        ocupados: [bloqueo(hm(13), hm(14, 5))], ...o,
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
          ocupados: [bloqueo(hm(13), hm(14, 20))], ...o,
        });
        assert.equal(r.find((h) => h.inicio === hm(14, 20))?.pegada, true, nombre(o));
      }
    });

    test('con cruce, una cita no puede terminar después de que el bloqueo acaba ni empezar dentro', () => {
      // Bloqueo corto de 13:00 a 13:20 y servicio de 30 min: 12:50 termina 13:20 (justo); 12:51 terminaría 13:21
      const r = calcularHoras({
        apertura: hm(9), cierre: hm(18), intervalo: 10, duracion: 30, servicioMasCorto: 10,
        ocupados: [bloqueo(hm(13), hm(13, 20))], permiteCruceBloqueo: true, ofertaDesdeFinBloqueo: true,
      }).map((h) => texto(h.inicio));
      assert.ok(r.includes('12:50'), r.join(' '));
      for (const h of ['12:51', '12:55', '13:00', '13:10']) assert.ok(!r.includes(h), h);
      assert.ok(r.includes('13:20'));
    });
  });
});

describe('opciones de los bloqueos (API)', () => {
  let ctx: Contexto;
  let tokenAdmin: string;
  const FECHA = fechaEnDias(3);
  const HORA_BLOQUEADA = 'El profesional no atiende en ese horario. Por favor elige otra hora.';
  const NO_DISPONIBLE = 'Esa hora no está disponible para este profesional y servicio. Elige una de las horas libres.';
  let telefono = 3100000700;
  const opciones = (body: Record<string, unknown>) =>
    pedir(ctx, '/api/v1/admin/empresa/intervalo', { method: 'PUT', token: tokenAdmin, body });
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
  const bloquear = async (barberoId: string, horaInicio: string, horaFin: string) => {
    const r = await pedir(ctx, '/api/v1/bloqueos', {
      method: 'POST', token: tokenAdmin, body: { barberoId, fecha: FECHA, horaInicio, horaFin },
    });
    assert.equal(r.estado, 201, r.texto);
  };

  before(async () => {
    ctx = await iniciar();
    tokenAdmin = await iniciarSesion(ctx, 'admin.a', '1234');
    await ctx.pool.query(`UPDATE horarios_empresa SET hora_apertura = '09:00', hora_cierre = '18:00' WHERE empresa_id = 'emp_a'`);
    await ctx.pool.query(`UPDATE empresas SET intervalo_minutos = 40 WHERE id = 'emp_a'`);
    // barb_a: 13:00 a 14:05 (termina fuera de la malla). barb_a2: 15:00 a 15:20 y dos seguidos de 16:00 a 16:40
    await bloquear('barb_a', '13:00', '14:05');
    await bloquear('barb_a2', '15:00', '15:20');
    await bloquear('barb_a2', '16:00', '16:20');
    await bloquear('barb_a2', '16:20', '16:40');
  });
  after(() => ctx.cerrar());

  test('GET devuelve las dos opciones en false por defecto, junto al intervalo', async () => {
    const r = await pedir(ctx, '/api/v1/admin/empresa/intervalo', { token: tokenAdmin });
    assert.equal(r.estado, 200, r.texto);
    assert.deepEqual(r.json, {
      intervaloMinutos: 40, opciones: [10, 20, 30, 40, 50, 60], bloqueoOfertaDesdeFin: false, bloqueoPermiteCruce: false,
    });
  });

  test('PUT cambia solo lo que llega, valida los tipos y sigue siendo solo para administradores', async () => {
    const r = await opciones({ bloqueoOfertaDesdeFin: true });
    assert.equal(r.estado, 200, r.texto);
    assert.deepEqual(r.json, {
      mensaje: 'Intervalo de horarios actualizado', intervaloMinutos: 40, opciones: [10, 20, 30, 40, 50, 60],
      bloqueoOfertaDesdeFin: true, bloqueoPermiteCruce: false,
    });
    // Solo el intervalo (como antes): las opciones se conservan
    const soloIntervalo = await opciones({ intervaloMinutos: 40 });
    assert.equal(soloIntervalo.json.bloqueoOfertaDesdeFin, true);
    assert.equal((await opciones({ bloqueoOfertaDesdeFin: false })).json.bloqueoOfertaDesdeFin, false);

    const malo = await opciones({ bloqueoPermiteCruce: 'si' });
    assert.equal(malo.estado, 400);
    assert.deepEqual(malo.json, { error: 'Envía "bloqueoPermiteCruce": true o false' });
    const vacio = await opciones({});
    assert.equal(vacio.estado, 400);
    assert.deepEqual(vacio.json, { error: 'Envía el intervalo en "intervaloMinutos" o una opción de los bloqueos' });
    assert.equal((await opciones({ intervaloMinutos: 15 })).estado, 400);

    const empleado = await iniciarSesion(ctx, 'barbero.a', 'clave-a');
    const r403 = await pedir(ctx, '/api/v1/admin/empresa/intervalo', { method: 'PUT', token: empleado, body: { bloqueoPermiteCruce: true } });
    assert.equal(r403.estado, 403);
    const fila = await ctx.pool.query(`SELECT bloqueo_oferta_desde_fin, bloqueo_permite_cruce FROM empresas WHERE id = 'emp_a'`);
    assert.deepEqual(fila.rows, [{ bloqueo_oferta_desde_fin: false, bloqueo_permite_cruce: false }]);
  });

  test('malla normal: tras el bloqueo se ofrece 14:20, no 14:05; con la opción encendida, también 14:05', async () => {
    const normal = await horasDe('barb_a', 'serv_a');
    assert.ok(!normal.includes('14:05') && normal.includes('14:20'), normal.join(' '));
    // El panel tampoco la ofrece, así que no la acepta
    const r = await desdePanel('02:05 PM');
    assert.equal(r.estado, 409);
    assert.deepEqual(r.json, { error: NO_DISPONIBLE });

    await opciones({ bloqueoOfertaDesdeFin: true });
    const desdeFin = await horasDe('barb_a', 'serv_a');
    // 14:20 ya no se le ofrece al cliente: dejaría 15 min libres antes, menos que el servicio más corto (30)
    assert.ok(desdeFin.includes('14:05') && !desdeFin.includes('14:20'), desdeFin.join(' '));
    assert.equal((await desdePanel('02:05 PM')).estado, 201);
    await opciones({ bloqueoOfertaDesdeFin: false });
  });

  test('sin cruce: una cita que entra en el bloqueo se rechaza en la reserva y en el panel', async () => {
    assert.ok(!(await horasDe('barb_a', 'serv_a_largo')).includes('12:20'));
    const r = await reservar('12:20 PM', { servicioId: 'serv_a_largo' });
    assert.equal(r.estado, 409);
    assert.deepEqual(r.json, { error: HORA_BLOQUEADA });
    assert.equal((await desdePanel('12:20 PM', { servicioId: 'serv_a_largo' })).estado, 409);
  });

  describe('con cruce', () => {
    before(async () => {
      assert.equal((await opciones({ bloqueoPermiteCruce: true })).estado, 200);
    });
    after(async () => {
      await opciones({ bloqueoPermiteCruce: false });
    });
    // Cada prueba empieza con la agenda libre (las citas de una no chocan con las horas de la siguiente)
    afterEach(async () => {
      await ctx.pool.query(`UPDATE citas SET estado = 'CANCELADA', cancelada_en = now() WHERE fecha = $1`, [FECHA]);
    });

    test('el cliente ve y puede reservar una cita que termina dentro del bloqueo', async () => {
      assert.ok((await horasDe('barb_a', 'serv_a_largo')).includes('12:20'));
      const r = await reservar('12:20 PM', { servicioId: 'serv_a_largo' });
      assert.equal(r.estado, 201, r.texto);
    });

    test('el panel ofrece y acepta la misma hora', async () => {
      const disp = await pedir(
        ctx,
        `/api/v1/citas/panel/disponibilidad?barberoId=barb_a2&servicioId=serv_a_largo&fecha=${FECHA}`,
        { token: tokenAdmin },
      );
      assert.equal(disp.estado, 200, disp.texto);
      // barb_a2: bloqueo de 15:00 a 15:20; 14:20 (60 min) terminaría 15:20, justo cuando acaba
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
      // 16:00-16:20 y 16:20-16:40: 15:55 terminaría 16:25 (pasa el fin del primero) → no; 15:50 termina 16:20 → sí
      const r = await reservar('03:55 PM', { barberoId: 'barb_a2' });
      assert.equal(r.estado, 409);
      assert.equal((await reservar('03:50 PM', { barberoId: 'barb_a2' })).estado, 201);
    });

    test('reprogramar sigue la misma regla', async () => {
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
      // 60 min: 14:21 terminaría 15:21 (un minuto después del bloqueo de 15:00 a 15:20); 15:10 empieza dentro
      for (const hora of ['02:21 PM', '03:10 PM']) {
        const r = await mover(hora);
        assert.equal(r.estado, 409, hora);
        assert.deepEqual(r.json, { error: HORA_BLOQUEADA }, hora);
      }
      await opciones({ bloqueoPermiteCruce: false });
      assert.equal((await mover('02:10 PM')).estado, 409, 'sin cruce no puede entrar en el bloqueo');
      await opciones({ bloqueoPermiteCruce: true });
      const r = await mover('02:10 PM');
      assert.equal(r.estado, 200, r.texto);
    });
  });
});
