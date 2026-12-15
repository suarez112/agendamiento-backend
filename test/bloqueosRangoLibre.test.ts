import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { fechaEnDias } from './apoyo/baseDePrueba.js';
import { CLAVE_CLIENTE, type Contexto, iniciar, iniciarSesion, pedir, registrarCliente, reservaValida } from './apoyo/servidor.js';

// Bloqueos por rango libre: las horas no tienen que seguir el intervalo de horarios del negocio, pero sí quedar
// dentro del horario de ese día y no chocar con citas. Todo lo que caiga dentro del rango deja de estar disponible.
describe('bloqueos por rango libre', () => {
  let ctx: Contexto;
  let token: string;
  // Apertura 9:00 y 40 minutos: la malla es 9:00, 9:40, 10:20, 11:00, 11:40, 12:20, 13:00…; 12:00 no está en ella
  const FECHA = fechaEnDias(3);
  const HORA_BLOQUEADA = 'El profesional no atiende en ese horario. Por favor elige otra hora.';
  const bloquear = (body: Record<string, unknown>) =>
    pedir(ctx, '/api/v1/bloqueos', { method: 'POST', token, body: { barberoId: 'barb_a', ...body } });
  const horasDe = async (barberoId: string, fecha: string) => {
    const r = await pedir(
      ctx,
      `/api/v1/citas/disponibilidad?empresaId=emp_a&barberoId=${barberoId}&servicioId=serv_a&fecha=${fecha}`,
    );
    assert.equal(r.estado, 200, r.texto);
    return (r.json.horas as { inicio: string }[]).map((h) => h.inicio);
  };

  before(async () => {
    ctx = await iniciar();
    token = await iniciarSesion(ctx, 'admin.a', '1234');
    await ctx.pool.query(`UPDATE horarios_empresa SET hora_apertura = '09:00', hora_cierre = '18:00' WHERE empresa_id = 'emp_a'`);
    await ctx.pool.query(`UPDATE empresas SET intervalo_minutos = 40 WHERE id = 'emp_a'`);
    // 12:00 a 13:00 fuera de la malla, para todas las pruebas de abajo
    const r = await bloquear({ fecha: FECHA, horaInicio: '12:00', horaFin: '13:00', motivo: 'Almuerzo' });
    assert.equal(r.estado, 201, r.texto);
  });
  after(() => ctx.cerrar());

  test('acepta un rango fuera de la malla (de una fecha y semanal) y lo guarda tal cual', async () => {
    const guardado = await ctx.pool.query(
      `SELECT to_char(hora_inicio, 'HH24:MI') AS inicio, to_char(hora_fin, 'HH24:MI') AS fin
       FROM bloqueos WHERE barbero_id = 'barb_a' AND fecha_especifica = $1`,
      [FECHA],
    );
    assert.deepEqual(guardado.rows, [{ inicio: '12:00', fin: '13:00' }]);

    const dia = new Date(`${fechaEnDias(5)}T00:00:00Z`).getUTCDay();
    const semanal = await bloquear({ barberoId: 'barb_a2', diaSemana: dia, horaInicio: '11:50', horaFin: '12:25' });
    assert.equal(semanal.estado, 201, semanal.texto);
    assert.equal(semanal.json.horaInicio, '11:50');
    assert.equal(semanal.json.horaFin, '12:25');
    assert.equal(semanal.json.tipo, 'semanal');
  });

  test('un rango que cruza la apertura o el cierre responde 400 con el horario de ese día', async () => {
    const fecha = fechaEnDias(4);
    for (const [horaInicio, horaFin] of [
      ['08:30', '09:30'],
      ['17:30', '18:10'],
    ]) {
      const r = await bloquear({ fecha, horaInicio, horaFin });
      assert.equal(r.estado, 400, `${horaInicio}-${horaFin}`);
      assert.match(r.json.error, new RegExp(`^El bloqueo debe estar dentro del horario del negocio: el \\S+ ${fecha} abre de 09:00 a 18:00\\.$`));
    }
    // Los bordes cuentan: de la apertura al cierre exactos es válido
    assert.equal((await bloquear({ fecha, horaInicio: '09:00', horaFin: '09:25' })).estado, 201);
    assert.equal((await bloquear({ fecha, horaInicio: '17:35', horaFin: '18:00' })).estado, 201);
  });

  test('un rango con una cita confirmada o completada dentro responde 409', async () => {
    const fecha = fechaEnDias(6);
    const cita = await pedir(ctx, '/api/v1/citas', {
      method: 'POST',
      body: reservaValida({ fecha, hora: '10:20 AM', telefono: '3100000301' }),
    });
    assert.equal(cita.estado, 201, cita.texto);
    const r = await bloquear({ fecha, horaInicio: '10:30', horaFin: '10:45' });
    assert.equal(r.estado, 409);
    assert.deepEqual(r.json, { error: 'Hay una cita en ese horario' });

    await ctx.pool.query(`UPDATE citas SET estado = 'COMPLETADA', completada_en = now(), porcentaje_ganancia = 50 WHERE id = $1`, [cita.json.cita.id]);
    const completada = await bloquear({ fecha, horaInicio: '10:05', horaFin: '10:25' });
    assert.equal(completada.estado, 409);
    // Pegado a la cita (termina justo cuando empieza), sin cruzarse: sí se puede
    assert.equal((await bloquear({ fecha, horaInicio: '10:00', horaFin: '10:20' })).estado, 201);
  });

  test('las horas disponibles excluyen todo lo que se cruza con el rango', async () => {
    const horas = await horasDe('barb_a', FECHA);
    // Servicio de 30 min: ninguna hora puede empezar antes de las 13:00 y terminar después de las 12:00
    const cruzan = horas.filter((h) => h < '13:00' && h > '11:30');
    assert.deepEqual(cruzan, []);
    assert.ok(!horas.includes('11:40') && !horas.includes('12:20'), 'horas de la malla dentro del rango');
    // Las pegadas al rango sí aparecen: 11:30 termina a las 12:00 y 13:00 empieza al terminar
    assert.ok(horas.includes('11:30') && horas.includes('13:00'), horas.join(' '));
    // Otro profesional sin bloqueo sí tiene la hora
    assert.ok((await horasDe('barb_a2', FECHA)).includes('11:40'));
  });

  test('crear una reserva que se cruza con el rango responde 409', async () => {
    for (const [hora, n] of [
      ['11:40 AM', 302],
      ['12:00 PM', 303],
      ['12:45 PM', 304],
    ] as const) {
      const r = await pedir(ctx, '/api/v1/citas', {
        method: 'POST',
        body: reservaValida({ fecha: FECHA, hora, telefono: `3100000${n}` }),
      });
      assert.equal(r.estado, 409, hora);
      assert.deepEqual(r.json, { error: HORA_BLOQUEADA }, hora);
    }
    // El rango semanal de 11:50 a 12:25 también bloquea las reservas de ese día de la semana
    const semanal = await pedir(ctx, '/api/v1/citas', {
      method: 'POST',
      body: reservaValida({ barberoId: 'barb_a2', fecha: fechaEnDias(5), hora: '12:00 PM', telefono: '3100000305' }),
    });
    assert.equal(semanal.estado, 409);
    assert.deepEqual(semanal.json, { error: HORA_BLOQUEADA });
  });

  test('crear una cita desde el panel que se cruza con el rango responde 409', async () => {
    const r = await pedir(ctx, '/api/v1/citas/panel', {
      method: 'POST',
      token,
      body: {
        barberoId: 'barb_a',
        servicioId: 'serv_a',
        fecha: FECHA,
        hora: '11:40 AM',
        nombre: 'Cliente del panel',
        telefono: '3100000306',
        autorizacion_registrada_por_negocio: true,
      },
    });
    assert.equal(r.estado, 409);
    // El panel solo acepta horas que ofrece; la hora cubierta por el bloqueo no está entre ellas
    assert.deepEqual(r.json, { error: 'Esa hora no está disponible para este profesional y servicio. Elige una de las horas libres.' });
  });

  test('reprogramar una cita a una hora que se cruza con el rango responde 409 y la cita no se mueve', async () => {
    const cuenta = await registrarCliente(ctx, 'rango.libre@correo.com', CLAVE_CLIENTE);
    assert.equal(cuenta.estado, 201, cuenta.texto);
    const cita = await pedir(ctx, '/api/v1/citas', {
      method: 'POST',
      token: cuenta.json.token,
      body: reservaValida({ fecha: FECHA, hora: '10:20 AM' }),
    });
    assert.equal(cita.estado, 201, cita.texto);
    const r = await pedir(ctx, `/api/v1/mi-cuenta/citas/${cita.json.cita.id}/reprogramar`, {
      method: 'PATCH',
      token: cuenta.json.token,
      body: { fecha: FECHA, hora: '12:20 PM' },
    });
    assert.equal(r.estado, 409);
    assert.deepEqual(r.json, { error: HORA_BLOQUEADA });
    const fila = await ctx.pool.query(`SELECT to_char(hora_inicio, 'HH24:MI') AS hora FROM citas WHERE id = $1`, [cita.json.cita.id]);
    assert.deepEqual(fila.rows, [{ hora: '10:20' }]);
  });
});
