import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { ProveedorPago, ResultadoPago } from '../src/modules/pagos/proveedor.js';
import { type Contexto, CLAVE_ADMIN, crearSuperadmin, iniciar, pedir, registrarEmpresa } from './apoyo/servidor.js';

// Profesional "pendiente de pago": agregar un profesional que genera cargo proporcional lo deja inactivo con una
// orden de la pasarela por ese cargo; solo se activa cuando la pasarela aprueba (proveedor simulado).

const URL_PAGOS = 'https://app.agendaya.test/pagos';

const filas = async (ctx: Contexto, sql: string, params: unknown[] = []) => (await ctx.pool.query(sql, params)).rows;
const fila = async (ctx: Contexto, sql: string, params: unknown[] = []) => (await filas(ctx, sql, params))[0];

let n = 0;
const negocio = async (ctx: Contexto) => {
  const r = await registrarEmpresa(ctx, { correo: `pendiente${++n}@central.co` });
  assert.equal(r.estado, 201, r.texto);
  return { token: r.json.token as string, empresaId: r.json.empresa.id as string, codigo: r.json.empresa.codigoAcceso as string };
};

const activarPlan = async (ctx: Contexto, superadmin: string, empresaId: string, periodo: 'mensual' | 'anual' = 'mensual') => {
  const r = await pedir(ctx, `/api/v1/superadmin/negocios/${empresaId}/plan`, { method: 'POST', token: superadmin, body: { periodo } });
  assert.equal(r.estado, 200, r.texto);
};

let u = 0;
const agregar = (ctx: Contexto, token: string, usuario = `pend.${++u}`) =>
  pedir(ctx, '/api/v1/equipo', { method: 'POST', token, body: { nombre: `Profesional ${usuario}`, usuario, clave: CLAVE_ADMIN, rol: 'empleado' } });

// Negocio con el plan pagado (1 puesto) y un profesional activo que ocupa ese puesto: el siguiente genera cargo
const negocioConPlan = async (ctx: Contexto, superadmin: string) => {
  const n = await negocio(ctx);
  await activarPlan(ctx, superadmin, n.empresaId);
  const primero = await agregar(ctx, n.token);
  assert.equal(primero.estado, 201, primero.texto);
  assert.equal(primero.json.estado, 'activo', 'el puesto ya pagado no cobra nada');
  return { ...n, primeroId: primero.json.id as string };
};

const empresa = (ctx: Contexto, id: string) =>
  fila(
    ctx,
    `SELECT profesionales_pagados, plan_equipo, plan_suscripcion, estado_suscripcion, to_char(suscripcion_fin, 'YYYY-MM-DD') AS fin
     FROM empresas WHERE id = $1`,
    [id],
  );
const barbero = (ctx: Contexto, id: string) =>
  fila(ctx, 'SELECT activo, orden_pago_id::text AS orden_pago_id FROM barberos WHERE id = $1', [id]);
const orden = (ctx: Contexto, referencia: string) =>
  fila(
    ctx,
    `SELECT id::text, tipo, barbero_id, estado, monto_centavos::text, tarifa_id::text, profesionales, periodo, dias_restantes, dias_periodo,
            activada_en, requiere_revision, cancelada_en
     FROM ordenes_pago WHERE referencia = $1`,
    [referencia],
  );

// "Paga" en la página de pruebas del proveedor simulado y luego la app confirma (como al volver del pago)
const pagarSimulado = async (ctx: Contexto, urlPago: string, resultado: 'aprobar' | 'rechazar') => {
  const r = await fetch(`${ctx.url}${new URL(urlPago).pathname}/${resultado}`, { redirect: 'manual' });
  assert.equal(r.status, 302);
};
const confirmar = (ctx: Contexto, token: string, referencia: string) =>
  pedir(ctx, `/api/v1/pagos/ordenes/${referencia}/confirmar`, { method: 'POST', token });

describe('profesional pendiente de pago (proveedor simulado)', () => {
  let ctx: Contexto;
  let superadmin: string;
  before(async () => {
    ctx = await iniciar({ entorno: { URL_PAGOS, PROVEEDOR_PAGO: 'simulado' } });
    superadmin = await crearSuperadmin(ctx);
  });
  after(() => ctx.cerrar());

  test('en la prueba gratuita se crea activo, sin orden ni cargo', async () => {
    const { token, empresaId } = await negocio(ctx);
    const r = await agregar(ctx, token);
    assert.equal(r.estado, 201, r.texto);
    assert.equal(r.json.estado, 'activo');
    assert.equal(r.json.pago, null);
    assert.equal((await barbero(ctx, r.json.id)).activo, true);
    assert.equal((await filas(ctx, 'SELECT 1 FROM ordenes_pago WHERE empresa_id = $1', [empresaId])).length, 0);
    assert.equal((await filas(ctx, 'SELECT 1 FROM cargos WHERE empresa_id = $1', [empresaId])).length, 0);
  });

  test('vencido: no se puede agregar a nadie (402) y no se crea nada', async () => {
    const { token, empresaId } = await negocio(ctx);
    await activarPlan(ctx, superadmin, empresaId);
    await ctx.pool.query(`UPDATE empresas SET suscripcion_fin = (now() AT TIME ZONE zona_horaria)::date WHERE id = $1`, [empresaId]);
    const r = await agregar(ctx, token);
    assert.equal(r.estado, 402, r.texto);
    assert.equal((await filas(ctx, 'SELECT 1 FROM ordenes_pago WHERE empresa_id = $1', [empresaId])).length, 0);
    assert.equal((await filas(ctx, 'SELECT 1 FROM barberos WHERE empresa_id = $1', [empresaId])).length, 0);
  });

  test('con cargo: queda pendiente (inactivo) con su orden; monto y tarifa son los del cálculo único', async () => {
    const { token, empresaId } = await negocioConPlan(ctx, superadmin);
    const antes = await empresa(ctx, empresaId);
    const proximo = (await pedir(ctx, '/api/v1/funciones', { token })).json.proximoProfesional;
    assert.ok(proximo.cargoHoy > 0, 'hay cargo que cobrar');

    const r = await agregar(ctx, token);
    assert.equal(r.estado, 201, r.texto);
    assert.equal(r.json.estado, 'pendiente_pago');
    assert.equal(r.json.pago.monto, proximo.cargoHoy, 'el monto es el que mostraba /funciones');
    assert.equal(r.json.pago.moneda, 'COP');
    assert.equal(r.json.pago.estado, 'pendiente');
    assert.match(r.json.pago.referencia, /^AGD-[A-Z0-9]+-[A-F0-9]{24}$/);
    assert.ok(r.json.pago.urlPago.endsWith(`/api/v1/pagos/simulado/${r.json.pago.referencia}`));

    const b = await barbero(ctx, r.json.id);
    const o = await orden(ctx, r.json.pago.referencia);
    assert.equal(b.activo, false);
    assert.equal(b.orden_pago_id, o.id);
    assert.equal(o.tipo, 'cargo_profesional');
    assert.equal(o.barbero_id, r.json.id);
    assert.equal(Number(o.monto_centavos), proximo.cargoHoy * 100);
    assert.equal(o.dias_restantes, proximo.diasRestantes);
    assert.equal(o.dias_periodo, proximo.diasPeriodo);
    assert.equal(o.periodo, 'mensual');
    assert.equal(o.profesionales, 2, 'el puesto que se paga');
    const tarifaPlan = await fila(ctx, 'SELECT tarifa_id::text FROM activaciones_plan WHERE empresa_id = $1 ORDER BY id DESC LIMIT 1', [empresaId]);
    assert.equal(o.tarifa_id, tarifaPlan.tarifa_id, 'la tarifa con la que pagó el periodo');
    // Sin pago aprobado no cambia nada del cobro
    assert.deepEqual(await empresa(ctx, empresaId), antes);
    assert.equal((await filas(ctx, 'SELECT 1 FROM cargos WHERE empresa_id = $1', [empresaId])).length, 0);

    // La lista del equipo lo muestra pendiente, con su orden (sin urlPago)
    const lista = (await pedir(ctx, '/api/v1/equipo', { token })).json;
    const pendiente = lista.find((m: { id: string }) => m.id === r.json.id);
    assert.equal(pendiente.estado, 'pendiente_pago');
    assert.deepEqual(pendiente.pago, { referencia: r.json.pago.referencia, monto: proximo.cargoHoy, moneda: 'COP', estado: 'pendiente' });
  });

  test('privacidad: el pendiente no inicia sesión, no aparece a los clientes y no se puede reservar con él', async () => {
    const { token, empresaId, codigo } = await negocioConPlan(ctx, superadmin);
    const usuario = `priv.${++u}`;
    const r = await agregar(ctx, token, usuario);
    assert.equal(r.json.estado, 'pendiente_pago');
    const login = await pedir(ctx, '/api/v1/auth/login', { method: 'POST', body: { usuario, clave: CLAVE_ADMIN } });
    assert.equal(login.estado, 401);
    const publico = await pedir(ctx, `/api/v1/empresas/validar/${codigo}`);
    assert.equal(publico.estado, 200);
    assert.ok(!JSON.stringify(publico.json).includes(r.json.id), 'no aparece en la vista pública');
    const servicio = await pedir(ctx, '/api/v1/servicios', { method: 'POST', token, body: { nombre: 'Corte', duracionMin: 30, precio: 20000 } });
    const fecha = (await fila(ctx, `SELECT to_char((now() AT TIME ZONE 'America/Bogota')::date + 1, 'YYYY-MM-DD') AS f`)).f;
    const horas = await pedir(
      ctx,
      `/api/v1/citas/disponibilidad?empresaId=${empresaId}&barberoId=${r.json.id}&servicioId=${servicio.json.id}&fecha=${fecha}`,
    );
    assert.equal(horas.estado, 404);
    // Tampoco se puede editar ni cambiar su foto: no está en el equipo activo
    assert.equal((await pedir(ctx, `/api/v1/equipo/${r.json.id}`, { method: 'PATCH', token, body: { nombre: 'Otro' } })).estado, 404);
  });

  test('pago aprobado: se activa, sube el puesto pagado y queda el cargo; el plan y su fecha de fin no cambian', async () => {
    const { token, empresaId } = await negocioConPlan(ctx, superadmin);
    const usuario = `aprob.${++u}`;
    const r = await agregar(ctx, token, usuario);
    const antes = await empresa(ctx, empresaId);
    const activaciones = (await filas(ctx, 'SELECT 1 FROM activaciones_plan WHERE empresa_id = $1', [empresaId])).length;

    await pagarSimulado(ctx, r.json.pago.urlPago, 'aprobar');
    const c = await confirmar(ctx, token, r.json.pago.referencia);
    assert.equal(c.estado, 200, c.texto);
    assert.equal(c.json.estado, 'aprobada');
    assert.equal(c.json.tipo, 'cargo_profesional');
    assert.equal(c.json.activada, true);
    assert.equal(c.json.requiereRevision, null);

    assert.deepEqual(await barbero(ctx, r.json.id), { activo: true, orden_pago_id: null });
    const despues = await empresa(ctx, empresaId);
    assert.equal(despues.profesionales_pagados, antes.profesionales_pagados + 1);
    assert.equal(despues.fin, antes.fin, 'la fecha de fin del plan no cambia');
    assert.equal(despues.plan_suscripcion, antes.plan_suscripcion);
    assert.equal(despues.estado_suscripcion, 'activa');
    assert.equal(despues.plan_equipo, 'equipo', 'el nivel se recalcula con el profesional activo');
    assert.equal((await filas(ctx, 'SELECT 1 FROM activaciones_plan WHERE empresa_id = $1', [empresaId])).length, activaciones, 'no se activa el plan');
    const cargos = await filas(ctx, 'SELECT monto::float8 AS monto, estado, pagado_por, barbero_id FROM cargos WHERE empresa_id = $1', [empresaId]);
    assert.deepEqual(cargos, [{ monto: r.json.pago.monto, estado: 'pagado', pagado_por: 'pasarela', barbero_id: r.json.id }]);

    const lista = (await pedir(ctx, '/api/v1/equipo', { token })).json;
    assert.equal(lista.find((m: { id: string }) => m.id === r.json.id).estado, 'activo');
    const login = await pedir(ctx, '/api/v1/auth/login', { method: 'POST', body: { usuario, clave: CLAVE_ADMIN } });
    assert.equal(login.estado, 200, 'ya puede iniciar sesión');

    // Confirmar otra vez (y a la vez por varias vías) no activa dos veces ni duplica el cargo
    const repetidos = await Promise.all([
      confirmar(ctx, token, r.json.pago.referencia),
      pedir(ctx, `/api/v1/pagos/ordenes/${r.json.pago.referencia}/estado?id=sim_${r.json.pago.referencia}`),
      pedir(ctx, `/api/v1/superadmin/pagos/${r.json.pago.referencia}/resincronizar`, { method: 'POST', token: superadmin }),
    ]);
    assert.deepEqual(repetidos.map((x) => x.estado), [200, 200, 200]);
    assert.equal((await empresa(ctx, empresaId)).profesionales_pagados, antes.profesionales_pagados + 1);
    assert.equal((await filas(ctx, 'SELECT 1 FROM cargos WHERE empresa_id = $1', [empresaId])).length, 1);
  });

  test('estado público y confirmar traen "tipo": "cargo_profesional", sin montos nuevos ni datos del profesional', async () => {
    const { token } = await negocioConPlan(ctx, superadmin);
    const usuario = `tipo.${++u}`;
    const r = await agregar(ctx, token, usuario);
    const referencia = r.json.pago.referencia as string;
    const estadoPublico = (id?: string) => pedir(ctx, `/api/v1/pagos/ordenes/${referencia}/estado${id ? `?id=${id}` : ''}`);

    const pendiente = await estadoPublico();
    assert.equal(pendiente.estado, 200, pendiente.texto);
    assert.deepEqual(pendiente.json, { estado: 'pendiente', tipo: 'cargo_profesional' });

    await pagarSimulado(ctx, r.json.pago.urlPago, 'aprobar');
    const aprobado = await estadoPublico(`sim_${referencia}`);
    assert.equal(aprobado.estado, 200, aprobado.texto);
    assert.deepEqual(Object.keys(aprobado.json).sort(), ['estado', 'nivel', 'tipo', 'vencimiento']);
    assert.equal(aprobado.json.estado, 'aprobado');
    assert.equal(aprobado.json.tipo, 'cargo_profesional');
    const texto = JSON.stringify(aprobado.json);
    for (const dato of [usuario, `Profesional ${usuario}`, r.json.id, String(r.json.pago.monto)]) {
      assert.ok(!texto.includes(dato), `el estado público no expone ${dato}`);
    }

    const c = await confirmar(ctx, token, referencia);
    assert.equal(c.estado, 200, c.texto);
    assert.equal(c.json.tipo, 'cargo_profesional');
    assert.deepEqual(
      Object.keys(c.json).sort(),
      ['activada', 'estado', 'moneda', 'monto', 'periodo', 'profesionales', 'proveedor', 'referencia', 'requiereRevision', 'tipo'],
      'confirmar no agrega campos nuevos',
    );
    assert.ok(!JSON.stringify(c.json).includes(usuario), 'confirmar no expone el nombre ni el usuario del profesional');
  });

  test('puesto ya pagado: borrar y volver a crear no cobra otra vez', async () => {
    const { token, empresaId } = await negocioConPlan(ctx, superadmin);
    const r = await agregar(ctx, token);
    await pagarSimulado(ctx, r.json.pago.urlPago, 'aprobar');
    await confirmar(ctx, token, r.json.pago.referencia);
    const pagados = (await empresa(ctx, empresaId)).profesionales_pagados;

    assert.equal((await pedir(ctx, `/api/v1/equipo/${r.json.id}`, { method: 'DELETE', token })).estado, 200);
    const otro = await agregar(ctx, token);
    assert.equal(otro.estado, 201, otro.texto);
    assert.equal(otro.json.estado, 'activo');
    assert.equal(otro.json.pago, null);
    assert.equal((await empresa(ctx, empresaId)).profesionales_pagados, pagados);
    assert.equal((await filas(ctx, `SELECT 1 FROM ordenes_pago WHERE empresa_id = $1 AND tipo = 'cargo_profesional'`, [empresaId])).length, 1);
  });

  test('doble cobro: reintentar con la orden pendiente devuelve la misma; nunca hay dos pendientes del mismo profesional', async () => {
    const { token } = await negocioConPlan(ctx, superadmin);
    const r = await agregar(ctx, token);
    const otra = await pedir(ctx, `/api/v1/equipo/${r.json.id}/pago`, { method: 'POST', token });
    assert.equal(otra.estado, 200, otra.texto);
    assert.equal(otra.json.pago.referencia, r.json.pago.referencia);
    assert.equal(otra.json.pago.monto, r.json.pago.monto);
    assert.equal(otra.json.pago.urlPago, r.json.pago.urlPago);
    assert.equal((await filas(ctx, 'SELECT 1 FROM ordenes_pago WHERE barbero_id = $1', [r.json.id])).length, 1);
    // La base lo impide aunque alguien lo intente directo
    await assert.rejects(
      ctx.pool.query(
        `INSERT INTO ordenes_pago (referencia, empresa_id, proveedor, profesionales, periodo, monto_centavos, tipo, barbero_id, dias_restantes, dias_periodo)
         SELECT 'AGD-DUPLICADA', empresa_id, proveedor, profesionales, periodo, monto_centavos, tipo, barbero_id, dias_restantes, dias_periodo
         FROM ordenes_pago WHERE referencia = $1`,
        [r.json.pago.referencia],
      ),
      /ordenes_pago_cargo_pendiente_key/,
    );
  });

  test('el usuario de un pendiente queda ocupado; dos altas a la vez con el mismo usuario: una sola pasa', async () => {
    const { token } = await negocioConPlan(ctx, superadmin);
    const usuario = `ocupado.${++u}`;
    const [a, b] = await Promise.all([agregar(ctx, token, usuario), agregar(ctx, token, usuario)]);
    assert.deepEqual([a.estado, b.estado].sort(), [201, 409]);
    const de = (await registrarEmpresa(ctx, { correo: `ocupado${u}@central.co`, usuario })).estado;
    assert.equal(de, 409, 'una cuenta de administración tampoco puede tomarlo');
  });

  test('rechazo y reintento: sigue pendiente, la orden nueva tiene el mismo monto y tarifa, y al aprobarla se activa', async () => {
    const { token, empresaId } = await negocioConPlan(ctx, superadmin);
    const r = await agregar(ctx, token);
    await pagarSimulado(ctx, r.json.pago.urlPago, 'rechazar');
    const c = await confirmar(ctx, token, r.json.pago.referencia);
    assert.equal(c.json.estado, 'rechazada');
    assert.equal((await barbero(ctx, r.json.id)).activo, false, 'sigue pendiente');
    const lista = (await pedir(ctx, '/api/v1/equipo', { token })).json;
    assert.equal(lista.find((m: { id: string }) => m.id === r.json.id).pago.estado, 'rechazada');

    const nueva = await pedir(ctx, `/api/v1/equipo/${r.json.id}/pago`, { method: 'POST', token });
    assert.equal(nueva.estado, 200, nueva.texto);
    assert.notEqual(nueva.json.pago.referencia, r.json.pago.referencia);
    assert.equal(nueva.json.pago.monto, r.json.pago.monto);
    const [vieja, otra] = [await orden(ctx, r.json.pago.referencia), await orden(ctx, nueva.json.pago.referencia)];
    assert.equal(otra.tarifa_id, vieja.tarifa_id);
    assert.equal(otra.monto_centavos, vieja.monto_centavos);
    assert.equal((await barbero(ctx, r.json.id)).orden_pago_id, otra.id);

    const pagados = (await empresa(ctx, empresaId)).profesionales_pagados;
    await pagarSimulado(ctx, nueva.json.pago.urlPago, 'aprobar');
    assert.equal((await confirmar(ctx, token, nueva.json.pago.referencia)).json.activada, true);
    assert.equal((await barbero(ctx, r.json.id)).activo, true);
    assert.equal((await empresa(ctx, empresaId)).profesionales_pagados, pagados + 1);
    // Ya activo: no hay pago pendiente que reintentar ni invitación que cancelar
    assert.equal((await pedir(ctx, `/api/v1/equipo/${r.json.id}/pago`, { method: 'POST', token })).estado, 404);
    assert.equal((await pedir(ctx, `/api/v1/equipo/${r.json.id}/invitacion`, { method: 'DELETE', token })).estado, 409);
  });

  test('cancelar invitación y pago tardío: no se activa nada, la orden queda "requiere revisión" en /superadmin/pagos', async () => {
    const { token, empresaId } = await negocioConPlan(ctx, superadmin);
    const usuario = `cancel.${++u}`;
    const r = await agregar(ctx, token, usuario);
    const antes = await empresa(ctx, empresaId);
    const cancelar = await pedir(ctx, `/api/v1/equipo/${r.json.id}/invitacion`, { method: 'DELETE', token });
    assert.equal(cancelar.estado, 200, cancelar.texto);
    assert.deepEqual(cancelar.json, { mensaje: 'Invitación cancelada' });
    assert.deepEqual(await barbero(ctx, r.json.id), { activo: false, orden_pago_id: null });
    assert.ok((await orden(ctx, r.json.pago.referencia)).cancelada_en);
    const lista = (await pedir(ctx, '/api/v1/equipo', { token })).json;
    assert.ok(!lista.some((m: { id: string }) => m.id === r.json.id), 'ya no aparece en el equipo');
    // Cancelar otra vez: ya no hay invitación
    assert.equal((await pedir(ctx, `/api/v1/equipo/${r.json.id}/invitacion`, { method: 'DELETE', token })).estado, 404);

    // La persona igual paga después: no se activa nada
    await pagarSimulado(ctx, r.json.pago.urlPago, 'aprobar');
    const c = await confirmar(ctx, token, r.json.pago.referencia);
    assert.equal(c.estado, 200, c.texto);
    assert.equal(c.json.estado, 'aprobada');
    assert.equal(c.json.activada, false);
    assert.equal(c.json.requiereRevision, 'invitacion_cancelada');
    assert.deepEqual(await barbero(ctx, r.json.id), { activo: false, orden_pago_id: null });
    assert.deepEqual(await empresa(ctx, empresaId), antes);
    assert.equal((await filas(ctx, 'SELECT 1 FROM cargos WHERE empresa_id = $1', [empresaId])).length, 0);
    // Repetirlo no cambia nada
    assert.equal((await confirmar(ctx, token, r.json.pago.referencia)).json.requiereRevision, 'invitacion_cancelada');

    const pagos = await pedir(ctx, `/api/v1/superadmin/pagos?negocio=${empresaId}`, { token: superadmin });
    const p = pagos.json.datos.find((x: { referencia: string }) => x.referencia === r.json.pago.referencia);
    assert.equal(p.tipo, 'cargo_profesional');
    assert.equal(p.barberoId, r.json.id);
    assert.equal(p.estado, 'aprobada');
    assert.equal(p.requiereRevision, 'invitacion_cancelada');
    assert.equal(p.activadaEn, null);
    assert.ok(p.canceladaEn);
    const actividad = await fila(ctx, `SELECT detalle FROM actividad_superadmin WHERE referencia = $1 AND accion = 'pago_aprobado'`, [r.json.pago.referencia]);
    assert.equal(actividad.detalle.requiereRevision, 'invitacion_cancelada');

    // Su usuario quedó libre al cancelar
    assert.equal((await agregar(ctx, token, usuario)).estado, 201);
  });

  test('plan vencido: cancelar la invitación funciona siempre; reintentar el pago exige plan vigente (402)', async () => {
    const { token, empresaId } = await negocioConPlan(ctx, superadmin);
    const r = await agregar(ctx, token);
    assert.equal(r.json.estado, 'pendiente_pago');
    await ctx.pool.query(`UPDATE empresas SET suscripcion_fin = (now() AT TIME ZONE zona_horaria)::date WHERE id = $1`, [empresaId]);
    const reintento = await pedir(ctx, `/api/v1/equipo/${r.json.id}/pago`, { method: 'POST', token });
    assert.equal(reintento.estado, 402, reintento.texto);
    const cancelar = await pedir(ctx, `/api/v1/equipo/${r.json.id}/invitacion`, { method: 'DELETE', token });
    assert.equal(cancelar.estado, 200, cancelar.texto);
    assert.deepEqual(cancelar.json, { mensaje: 'Invitación cancelada' });
    assert.deepEqual(await barbero(ctx, r.json.id), { activo: false, orden_pago_id: null });
    assert.ok((await orden(ctx, r.json.pago.referencia)).cancelada_en);
  });

  test('condiciones cambiadas al aprobar (plan vencido): se activa igual porque ya pagó, sin tocar el plan', async () => {
    const { token, empresaId } = await negocioConPlan(ctx, superadmin);
    const r = await agregar(ctx, token);
    await ctx.pool.query(`UPDATE empresas SET suscripcion_fin = (now() AT TIME ZONE zona_horaria)::date - 1 WHERE id = $1`, [empresaId]);
    const antes = await empresa(ctx, empresaId);
    await pagarSimulado(ctx, r.json.pago.urlPago, 'aprobar');
    const c = await confirmar(ctx, token, r.json.pago.referencia);
    assert.equal(c.json.activada, true);
    assert.equal((await barbero(ctx, r.json.id)).activo, true);
    const despues = await empresa(ctx, empresaId);
    assert.equal(despues.fin, antes.fin);
    assert.equal(despues.estado_suscripcion, antes.estado_suscripcion);
  });

  test('/superadmin/pagos muestra el tipo de orden; las de plan son "plan"', async () => {
    const { token, empresaId } = await negocioConPlan(ctx, superadmin);
    await agregar(ctx, token);
    const plan = await pedir(ctx, '/api/v1/pagos/ordenes', { method: 'POST', token, body: { profesionales: 1, periodo: 'mensual' } });
    assert.equal(plan.estado, 201, plan.texto);
    const pagos = (await pedir(ctx, `/api/v1/superadmin/pagos?negocio=${empresaId}`, { token: superadmin })).json.datos;
    assert.deepEqual(pagos.map((p: { tipo: string }) => p.tipo).sort(), ['cargo_profesional', 'plan']);
    assert.ok(pagos.every((p: { requiereRevision: unknown }) => p.requiereRevision === null));
  });

  test('ingresos: el cargo cobrado por la pasarela es ingreso real (cargosPagados), no "sin clasificar"', async () => {
    const r = await pedir(ctx, '/api/v1/superadmin/ingresos', { token: superadmin });
    assert.equal(r.estado, 200, r.texto);
    const enBase = await fila(ctx, `SELECT count(*)::int AS n, COALESCE(sum(monto), 0)::float8 AS total FROM cargos WHERE pagado_por = 'pasarela'`);
    assert.ok(enBase.n > 0);
    assert.equal(r.json.cargosPagados, enBase.n);
    assert.equal(r.json.porMetodo.pasarela.monto, enBase.total, 'aquí solo hubo cargos por la pasarela');
    assert.equal(r.json.sinClasificar.cargos, 0);
  });
});

describe('profesional pendiente: máximo de profesionales con pendientes', () => {
  let ctx: Contexto;
  let superadmin: string;
  before(async () => {
    ctx = await iniciar({ entorno: { URL_PAGOS, PROVEEDOR_PAGO: 'simulado' } });
    superadmin = await crearSuperadmin(ctx);
    // Tarifa con máximo 2 profesionales (mismos precios)
    const t = await pedir(ctx, '/api/v1/superadmin/tarifas', {
      method: 'POST',
      token: superadmin,
      body: { precioPrimerProfesional: 35000, precioProfesionalAdicional: 25000, descuentoAnual: 0.1, cargoMinimo: 10000, maxProfesionales: 2, motivo: 'prueba de máximo' },
    });
    assert.equal(t.estado, 201, t.texto);
  });
  after(() => ctx.cerrar());

  test('un pendiente ocupa su lugar: con 1 activo + 1 pendiente y máximo 2, el siguiente responde 409', async () => {
    const { token, empresaId } = await negocioConPlan(ctx, superadmin);
    const pendiente = await agregar(ctx, token);
    assert.equal(pendiente.json.estado, 'pendiente_pago');
    const tercero = await agregar(ctx, token);
    assert.equal(tercero.estado, 409, tercero.texto);
    assert.match(tercero.json.error, /hasta 2 profesionales/);
    assert.equal((await pedir(ctx, '/api/v1/funciones', { token })).json.proximoProfesional, null, 'lleno con el pendiente');
    // Al cancelar la invitación se libera el lugar
    await pedir(ctx, `/api/v1/equipo/${pendiente.json.id}/invitacion`, { method: 'DELETE', token });
    assert.equal((await agregar(ctx, token)).estado, 201);
    assert.equal((await filas(ctx, 'SELECT 1 FROM barberos WHERE empresa_id = $1 AND activo', [empresaId])).length, 1);
  });
});

describe('profesional pendiente: webhook repetido', () => {
  // Proveedor de mentira con webhook: el evento solo dice qué orden mirar y la consulta responde "aprobada"
  let ctx: Contexto;
  let superadmin: string;
  const aprobadas = new Set<string>();
  const proveedor: ProveedorPago = {
    nombre: 'simulado',
    crearPago: async (o) => ({ url: `https://pasarela.test/${o.referencia}` }),
    consultarPago: async ({ referencia }): Promise<ResultadoPago | null> => {
      const f = (await ctx.pool.query('SELECT monto_centavos FROM ordenes_pago WHERE referencia = $1', [referencia])).rows[0];
      return {
        estado: aprobadas.has(referencia) ? 'aprobada' : 'pendiente',
        referencia,
        montoCentavos: Number(f.monto_centavos),
        moneda: 'COP',
        idExterno: `tx_${referencia}`,
      };
    },
    verificarEvento: async (cuerpo) => ({ referencia: (cuerpo as { referencia: string }).referencia, idExterno: null }),
  };
  before(async () => {
    ctx = await iniciar({ entorno: { URL_PAGOS }, proveedorPago: proveedor });
    superadmin = await crearSuperadmin(ctx);
  });
  after(() => ctx.cerrar());

  test('el mismo evento llega varias veces (también a la vez): se activa una sola vez', async () => {
    const { token, empresaId } = await negocioConPlan(ctx, superadmin);
    const r = await agregar(ctx, token);
    assert.equal(r.json.estado, 'pendiente_pago');
    assert.equal(r.json.pago.urlPago, `https://pasarela.test/${r.json.pago.referencia}`);
    const pagados = (await empresa(ctx, empresaId)).profesionales_pagados;
    const evento = () => pedir(ctx, '/api/v1/pagos/webhook', { method: 'POST', body: { referencia: r.json.pago.referencia } });

    // Mientras la pasarela diga pendiente, el evento no activa nada
    assert.equal((await evento()).estado, 200);
    assert.equal((await barbero(ctx, r.json.id)).activo, false);

    aprobadas.add(r.json.pago.referencia);
    const respuestas = await Promise.all([evento(), evento(), evento()]);
    assert.deepEqual(respuestas.map((x) => x.estado), [200, 200, 200]);
    assert.equal((await evento()).estado, 200);
    assert.equal((await barbero(ctx, r.json.id)).activo, true);
    assert.equal((await empresa(ctx, empresaId)).profesionales_pagados, pagados + 1);
    assert.equal((await filas(ctx, `SELECT 1 FROM cargos WHERE empresa_id = $1 AND pagado_por = 'pasarela'`, [empresaId])).length, 1);
    assert.equal(
      (await filas(ctx, `SELECT 1 FROM actividad_superadmin WHERE referencia = $1 AND accion = 'pago_aprobado'`, [r.json.pago.referencia])).length,
      1,
    );
  });

  test('sin URL_PAGOS ni pasarela no se crea el pendiente (503) y no queda nada guardado', async () => {
    const sin = await iniciar({ proveedorPago: 'ausente' });
    try {
      const su = await crearSuperadmin(sin);
      const reg = await registrarEmpresa(sin, { correo: 'sinpagos@central.co' });
      await activarPlan(sin, su, reg.json.empresa.id);
      assert.equal((await agregar(sin, reg.json.token)).estado, 201, 'el puesto ya pagado no necesita pasarela');
      const r = await agregar(sin, reg.json.token);
      assert.equal(r.estado, 503, r.texto);
      assert.equal((await filas(sin, 'SELECT 1 FROM barberos WHERE empresa_id = $1', [reg.json.empresa.id])).length, 1);
      assert.equal((await filas(sin, 'SELECT 1 FROM ordenes_pago')).length, 0);
    } finally {
      await sin.cerrar();
    }
  });
});

describe('profesional pendiente: permisos de reintentar y cancelar el pago', () => {
  let ctx: Contexto;
  let superadmin: string;
  before(async () => {
    ctx = await iniciar({ entorno: { URL_PAGOS, PROVEEDOR_PAGO: 'simulado' } });
    superadmin = await crearSuperadmin(ctx);
  });
  after(() => ctx.cerrar());

  test('un empleado no puede (403) y un administrador de otro negocio tampoco (404); nada cambia', async () => {
    const a = await negocioConPlan(ctx, superadmin);
    const pendiente = await agregar(ctx, a.token);
    assert.equal(pendiente.json.estado, 'pendiente_pago', pendiente.texto);
    const id = pendiente.json.id as string;
    const referencia = pendiente.json.pago.referencia as string;
    const ordenAntes = await orden(ctx, referencia);
    const barberoAntes = await barbero(ctx, id);

    const primero = (await pedir(ctx, '/api/v1/equipo', { token: a.token })).json.find((m: { id: string }) => m.id === a.primeroId);
    const login = await pedir(ctx, '/api/v1/auth/login', { method: 'POST', body: { usuario: primero.usuario, clave: CLAVE_ADMIN } });
    assert.equal(login.estado, 200, login.texto);
    const otro = await negocioConPlan(ctx, superadmin);

    for (const [token, estado] of [
      [login.json.token as string, 403],
      [otro.token, 404],
    ] as const) {
      assert.equal((await pedir(ctx, `/api/v1/equipo/${id}/pago`, { method: 'POST', token })).estado, estado);
      assert.equal((await pedir(ctx, `/api/v1/equipo/${id}/invitacion`, { method: 'DELETE', token })).estado, estado);
    }
    assert.deepEqual(await orden(ctx, referencia), ordenAntes);
    assert.deepEqual(await barbero(ctx, id), barberoAntes);
    assert.equal((await filas(ctx, 'SELECT 1 FROM ordenes_pago WHERE barbero_id = $1', [id])).length, 1);
  });
});
