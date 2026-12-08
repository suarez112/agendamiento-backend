import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { ProveedorPago, ResultadoPago } from '../src/modules/pagos/proveedor.js';
import { type Contexto, CLAVE_ADMIN, crearSuperadmin, iniciar, pedir, registrarEmpresa } from './apoyo/servidor.js';

// Atención pendiente de pago: activar "atiendeClientes" (PATCH /equipo/:id) o "Yo también atiendo" cuando eso genera
// cargo proporcional deja a la persona sin atender (atiende_clientes = false) con la orden de su cargo; empieza a
// atender solo cuando la pasarela aprueba (proveedor simulado).

const URL_PAGOS = 'https://app.agendaya.test/pagos';

const filas = async (ctx: Contexto, sql: string, params: unknown[] = []) => (await ctx.pool.query(sql, params)).rows;
const fila = async (ctx: Contexto, sql: string, params: unknown[] = []) => (await filas(ctx, sql, params))[0];

let n = 0;
let u = 0;
const alta = (ctx: Contexto, token: string, body: Record<string, unknown>) => {
  const usuario = `aten.${++u}`;
  return pedir(ctx, '/api/v1/equipo', { method: 'POST', token, body: { nombre: `Persona ${usuario}`, usuario, clave: CLAVE_ADMIN, ...body } });
};

// Negocio con un administrador que NO atiende y un empleado que atiende (creados en la prueba, sin cargo). Con
// plan=true se activa el plan mensual después (1 puesto pagado, el del empleado): activar la atención genera cargo.
const negocio = async (ctx: Contexto, superadmin: string, plan = true) => {
  const r = await registrarEmpresa(ctx, { correo: `atencion${++n}@central.co` });
  assert.equal(r.estado, 201, r.texto);
  const token = r.json.token as string;
  const empresaId = r.json.empresa.id as string;
  const admin = await alta(ctx, token, { rol: 'admin', atiendeClientes: false });
  assert.equal(admin.estado, 201, admin.texto);
  const empleado = await alta(ctx, token, { rol: 'empleado' });
  assert.equal(empleado.estado, 201, empleado.texto);
  if (plan) {
    const p = await pedir(ctx, `/api/v1/superadmin/negocios/${empresaId}/plan`, { method: 'POST', token: superadmin, body: { periodo: 'mensual' } });
    assert.equal(p.estado, 200, p.texto);
  }
  return { token, empresaId, codigo: r.json.empresa.codigoAcceso as string, adminId: admin.json.id as string, adminUsuario: admin.json.usuario as string };
};

const atender = (ctx: Contexto, token: string, id: string, atiendeClientes: boolean) =>
  pedir(ctx, `/api/v1/equipo/${id}`, { method: 'PATCH', token, body: { atiendeClientes } });
const yoAtiendo = (ctx: Contexto, token: string, atiende: boolean) =>
  pedir(ctx, '/api/v1/equipo/yo-atiendo', { method: 'PUT', token, body: { atiende } });

const empresa = (ctx: Contexto, id: string) =>
  fila(ctx, `SELECT profesionales_pagados, plan_suscripcion, estado_suscripcion, to_char(suscripcion_fin, 'YYYY-MM-DD') AS fin FROM empresas WHERE id = $1`, [id]);
const barbero = (ctx: Contexto, id: string) =>
  fila(ctx, 'SELECT activo, atiende_clientes, orden_pago_id::text AS orden_pago_id FROM barberos WHERE id = $1', [id]);
const orden = (ctx: Contexto, referencia: string) =>
  fila(ctx, `SELECT id::text, tipo, barbero_id, estado, monto_centavos::text, tarifa_id::text, requiere_revision, cancelada_en FROM ordenes_pago WHERE referencia = $1`, [
    referencia,
  ]);
const cargos = (ctx: Contexto, empresaId: string) =>
  filas(ctx, 'SELECT monto::float8 AS monto, estado, pagado_por, barbero_id FROM cargos WHERE empresa_id = $1 ORDER BY id', [empresaId]);

const pagarSimulado = async (ctx: Contexto, urlPago: string, resultado: 'aprobar' | 'rechazar') => {
  const r = await fetch(`${ctx.url}${new URL(urlPago).pathname}/${resultado}`, { redirect: 'manual' });
  assert.equal(r.status, 302);
};
const confirmar = (ctx: Contexto, token: string, referencia: string) =>
  pedir(ctx, `/api/v1/pagos/ordenes/${referencia}/confirmar`, { method: 'POST', token });

describe('atención pendiente de pago (proveedor simulado)', () => {
  let ctx: Contexto;
  let superadmin: string;
  before(async () => {
    ctx = await iniciar({ entorno: { URL_PAGOS, PROVEEDOR_PAGO: 'simulado' } });
    superadmin = await crearSuperadmin(ctx);
  });
  after(() => ctx.cerrar());

  test('en la prueba gratuita: PATCH y "Yo también atiendo" atienden de inmediato, sin orden ni cargo', async () => {
    const { token, empresaId, adminId } = await negocio(ctx, superadmin, false);
    const r = await atender(ctx, token, adminId, true);
    assert.equal(r.estado, 200, r.texto);
    assert.equal(r.json.atiendeClientes, true);
    assert.equal(r.json.estado, 'activo');
    assert.equal(r.json.pago, null);
    const yo = await yoAtiendo(ctx, token, true);
    assert.equal(yo.estado, 200, yo.texto);
    assert.equal(yo.json.atiendeClientes, true);
    assert.equal(yo.json.perfil.estado, 'activo');
    assert.equal((await filas(ctx, 'SELECT 1 FROM ordenes_pago WHERE empresa_id = $1', [empresaId])).length, 0);
    assert.equal((await cargos(ctx, empresaId)).length, 0);
  });

  test('PATCH con cargo: la atención queda pendiente (sigue sin atender) con su orden y urlPago', async () => {
    const { token, empresaId, adminId, adminUsuario, codigo } = await negocio(ctx, superadmin);
    const antes = await empresa(ctx, empresaId);
    const proximo = (await pedir(ctx, '/api/v1/funciones', { token })).json.proximoProfesional;
    assert.ok(proximo.cargoHoy > 0);

    const r = await atender(ctx, token, adminId, true);
    assert.equal(r.estado, 200, r.texto);
    assert.equal(r.json.estado, 'atencion_pendiente_pago');
    assert.equal(r.json.atiendeClientes, false);
    assert.equal(r.json.rol, 'admin');
    assert.equal(r.json.pago.monto, proximo.cargoHoy, 'el monto es el que mostraba /funciones');
    assert.equal(r.json.pago.estado, 'pendiente');
    assert.ok(r.json.pago.urlPago.endsWith(`/api/v1/pagos/simulado/${r.json.pago.referencia}`));

    const o = await orden(ctx, r.json.pago.referencia);
    assert.equal(o.tipo, 'cargo_profesional');
    assert.equal(o.barbero_id, adminId);
    assert.equal(Number(o.monto_centavos), proximo.cargoHoy * 100);
    assert.deepEqual(await barbero(ctx, adminId), { activo: true, atiende_clientes: false, orden_pago_id: o.id });
    assert.deepEqual(await empresa(ctx, empresaId), antes, 'sin pago aprobado no cambia el cobro');
    assert.equal((await cargos(ctx, empresaId)).length, 0, 'no queda un cargo pendiente perdonable');

    const lista = (await pedir(ctx, '/api/v1/equipo', { token })).json;
    const enLista = lista.find((m: { id: string }) => m.id === adminId);
    assert.equal(enLista.estado, 'atencion_pendiente_pago');
    assert.deepEqual(enLista.pago, { referencia: r.json.pago.referencia, monto: proximo.cargoHoy, moneda: 'COP', estado: 'pendiente' });
    assert.equal(lista.filter((m: { id: string }) => m.id === adminId).length, 1, 'aparece una sola vez');

    // Privacidad: sigue administrando (entra), pero no atiende: no aparece a los clientes ni se reserva con él
    assert.equal((await pedir(ctx, '/api/v1/auth/login', { method: 'POST', body: { usuario: adminUsuario, clave: CLAVE_ADMIN } })).estado, 200);
    const publico = await pedir(ctx, `/api/v1/empresas/validar/${codigo}`);
    assert.ok(!JSON.stringify(publico.json).includes(adminId));
    const servicio = await pedir(ctx, '/api/v1/servicios', { method: 'POST', token, body: { nombre: 'Corte', duracionMin: 30, precio: 20000 } });
    const fecha = (await fila(ctx, `SELECT to_char((now() AT TIME ZONE 'America/Bogota')::date + 1, 'YYYY-MM-DD') AS f`)).f;
    const horas = await pedir(ctx, `/api/v1/citas/disponibilidad?empresaId=${empresaId}&barberoId=${adminId}&servicioId=${servicio.json.id}&fecha=${fecha}`);
    assert.equal(horas.estado, 404);

    // Editar otro dato con la atención pendiente: la sigue mostrando
    const editado = await pedir(ctx, `/api/v1/equipo/${adminId}`, { method: 'PATCH', token, body: { nombre: 'Ana Admin' } });
    assert.equal(editado.estado, 200, editado.texto);
    assert.equal(editado.json.estado, 'atencion_pendiente_pago');
    assert.equal(editado.json.pago.referencia, r.json.pago.referencia);
    assert.equal(editado.json.pago.urlPago, undefined);
  });

  test('pago aprobado: empieza a atender, sube el puesto pagado y queda el cargo; repetir no duplica nada', async () => {
    const { token, empresaId, adminId } = await negocio(ctx, superadmin);
    const r = await atender(ctx, token, adminId, true);
    const antes = await empresa(ctx, empresaId);
    await pagarSimulado(ctx, r.json.pago.urlPago, 'aprobar');
    const c = await confirmar(ctx, token, r.json.pago.referencia);
    assert.equal(c.estado, 200, c.texto);
    assert.equal(c.json.activada, true);
    assert.equal(c.json.requiereRevision, null);
    assert.deepEqual(await barbero(ctx, adminId), { activo: true, atiende_clientes: true, orden_pago_id: null });
    const despues = await empresa(ctx, empresaId);
    assert.equal(despues.profesionales_pagados, antes.profesionales_pagados + 1);
    assert.equal(despues.fin, antes.fin, 'la fecha de fin del plan no cambia');
    assert.deepEqual(await cargos(ctx, empresaId), [{ monto: r.json.pago.monto, estado: 'pagado', pagado_por: 'pasarela', barbero_id: adminId }]);
    const lista = (await pedir(ctx, '/api/v1/equipo', { token })).json;
    assert.equal(lista.find((m: { id: string }) => m.id === adminId).estado, 'activo');

    const repetidos = await Promise.all([
      confirmar(ctx, token, r.json.pago.referencia),
      pedir(ctx, `/api/v1/pagos/ordenes/${r.json.pago.referencia}/estado?id=sim_${r.json.pago.referencia}`),
      pedir(ctx, `/api/v1/superadmin/pagos/${r.json.pago.referencia}/resincronizar`, { method: 'POST', token: superadmin }),
    ]);
    assert.deepEqual(repetidos.map((x) => x.estado), [200, 200, 200]);
    assert.equal((await empresa(ctx, empresaId)).profesionales_pagados, antes.profesionales_pagados + 1);
    assert.equal((await cargos(ctx, empresaId)).length, 1);
  });

  test('doble cobro: pedir atender otra vez o reintentar devuelve la misma orden; nunca hay dos pendientes', async () => {
    const { token, adminId } = await negocio(ctx, superadmin);
    const r = await atender(ctx, token, adminId, true);
    const [otra, reintento] = await Promise.all([atender(ctx, token, adminId, true), pedir(ctx, `/api/v1/equipo/${adminId}/pago`, { method: 'POST', token })]);
    assert.equal(otra.estado, 200, otra.texto);
    assert.equal(otra.json.pago.referencia, r.json.pago.referencia);
    assert.equal(otra.json.pago.urlPago, r.json.pago.urlPago);
    assert.equal(reintento.estado, 200, reintento.texto);
    assert.equal(reintento.json.mensaje, 'Paga el cargo para que empiece a atender clientes');
    assert.equal(reintento.json.pago.referencia, r.json.pago.referencia);
    assert.equal((await filas(ctx, 'SELECT 1 FROM ordenes_pago WHERE barbero_id = $1', [adminId])).length, 1);
  });

  test('dos solicitudes a la vez para empezar a atender: una sola orden, las dos responden con ella', async () => {
    const { token, adminId } = await negocio(ctx, superadmin);
    const [a, b] = await Promise.all([atender(ctx, token, adminId, true), atender(ctx, token, adminId, true)]);
    assert.deepEqual([a.estado, b.estado], [200, 200], a.texto + b.texto);
    assert.equal(a.json.estado, 'atencion_pendiente_pago');
    assert.equal(b.json.estado, 'atencion_pendiente_pago');
    assert.equal(a.json.pago.referencia, b.json.pago.referencia);
    assert.equal((await filas(ctx, 'SELECT 1 FROM ordenes_pago WHERE barbero_id = $1', [adminId])).length, 1);
  });

  test('rechazo y reintento: sigue sin atender; la orden nueva tiene el mismo monto y al aprobarla atiende', async () => {
    const { token, empresaId, adminId } = await negocio(ctx, superadmin);
    const r = await atender(ctx, token, adminId, true);
    await pagarSimulado(ctx, r.json.pago.urlPago, 'rechazar');
    assert.equal((await confirmar(ctx, token, r.json.pago.referencia)).json.estado, 'rechazada');
    assert.equal((await barbero(ctx, adminId)).atiende_clientes, false);
    const lista = (await pedir(ctx, '/api/v1/equipo', { token })).json;
    assert.equal(lista.find((m: { id: string }) => m.id === adminId).pago.estado, 'rechazada');

    const nueva = await pedir(ctx, `/api/v1/equipo/${adminId}/pago`, { method: 'POST', token });
    assert.equal(nueva.estado, 200, nueva.texto);
    assert.notEqual(nueva.json.pago.referencia, r.json.pago.referencia);
    assert.equal(nueva.json.pago.monto, r.json.pago.monto);
    assert.equal((await orden(ctx, nueva.json.pago.referencia)).tarifa_id, (await orden(ctx, r.json.pago.referencia)).tarifa_id);
    const pagados = (await empresa(ctx, empresaId)).profesionales_pagados;
    await pagarSimulado(ctx, nueva.json.pago.urlPago, 'aprobar');
    assert.equal((await confirmar(ctx, token, nueva.json.pago.referencia)).json.activada, true);
    assert.equal((await barbero(ctx, adminId)).atiende_clientes, true);
    assert.equal((await empresa(ctx, empresaId)).profesionales_pagados, pagados + 1);
  });

  test('cancelar y pagar después: sigue sin atender y la orden queda "requiere revisión"; atiendeClientes false también cancela', async () => {
    const { token, empresaId, adminId } = await negocio(ctx, superadmin);
    const r = await atender(ctx, token, adminId, true);
    const antes = await empresa(ctx, empresaId);
    const cancelar = await pedir(ctx, `/api/v1/equipo/${adminId}/invitacion`, { method: 'DELETE', token });
    assert.equal(cancelar.estado, 200, cancelar.texto);
    assert.deepEqual(cancelar.json, { mensaje: 'Pago cancelado: sigue sin atender clientes' });
    assert.deepEqual(await barbero(ctx, adminId), { activo: true, atiende_clientes: false, orden_pago_id: null });
    assert.ok((await orden(ctx, r.json.pago.referencia)).cancelada_en);
    const lista = (await pedir(ctx, '/api/v1/equipo', { token })).json;
    assert.equal(lista.find((m: { id: string }) => m.id === adminId).estado, 'activo', 'sigue en el equipo, sin atender');

    await pagarSimulado(ctx, r.json.pago.urlPago, 'aprobar');
    const c = await confirmar(ctx, token, r.json.pago.referencia);
    assert.equal(c.json.estado, 'aprobada');
    assert.equal(c.json.activada, false);
    assert.equal(c.json.requiereRevision, 'invitacion_cancelada');
    assert.equal((await barbero(ctx, adminId)).atiende_clientes, false);
    assert.deepEqual(await empresa(ctx, empresaId), antes);
    assert.equal((await cargos(ctx, empresaId)).length, 0);
    const p = (await pedir(ctx, `/api/v1/superadmin/pagos?negocio=${empresaId}`, { token: superadmin })).json.datos.find(
      (x: { referencia: string }) => x.referencia === r.json.pago.referencia,
    );
    assert.equal(p.requiereRevision, 'invitacion_cancelada');

    // Pedirla otra vez y apagarla con PATCH: también cancela el pago
    const otra = await atender(ctx, token, adminId, true);
    assert.equal(otra.json.estado, 'atencion_pendiente_pago');
    assert.notEqual(otra.json.pago.referencia, r.json.pago.referencia);
    const apagar = await atender(ctx, token, adminId, false);
    assert.equal(apagar.estado, 200, apagar.texto);
    assert.equal(apagar.json.estado, 'activo');
    assert.equal(apagar.json.pago, null);
    assert.ok((await orden(ctx, otra.json.pago.referencia)).cancelada_en);
    assert.equal((await barbero(ctx, adminId)).orden_pago_id, null);
  });

  test('cancelar con el plan vencido funciona; eliminar a alguien con la atención pendiente cancela su pago', async () => {
    const { token, empresaId, adminId } = await negocio(ctx, superadmin);
    const r = await atender(ctx, token, adminId, true);
    await ctx.pool.query(`UPDATE empresas SET suscripcion_fin = (now() AT TIME ZONE zona_horaria)::date WHERE id = $1`, [empresaId]);
    assert.equal((await pedir(ctx, `/api/v1/equipo/${adminId}/pago`, { method: 'POST', token })).estado, 402);
    assert.equal((await pedir(ctx, `/api/v1/equipo/${adminId}/invitacion`, { method: 'DELETE', token })).estado, 200);
    assert.ok((await orden(ctx, r.json.pago.referencia)).cancelada_en);

    // Otro negocio: eliminar del equipo a quien tiene la atención pendiente
    const otro = await negocio(ctx, superadmin);
    const a = await atender(ctx, otro.token, otro.adminId, true);
    assert.equal((await pedir(ctx, `/api/v1/equipo/${otro.adminId}`, { method: 'DELETE', token: otro.token })).estado, 200);
    assert.deepEqual(await barbero(ctx, otro.adminId), { activo: false, atiende_clientes: false, orden_pago_id: null });
    assert.ok((await orden(ctx, a.json.pago.referencia)).cancelada_en);
    const lista = (await pedir(ctx, '/api/v1/equipo', { token: otro.token })).json;
    assert.ok(!lista.some((m: { id: string }) => m.id === otro.adminId), 'no queda como invitación pendiente');
    // Su usuario quedó libre (no ocupa nada como pendiente)
    assert.equal((await alta(ctx, otro.token, { usuario: otro.adminUsuario, rol: 'empleado' })).estado, 201);
  });

  test('pasar a empleado a quien no atiende, si atender tiene cargo, se rechaza (400) sin crear nada', async () => {
    const { token, adminId } = await negocio(ctx, superadmin);
    const r = await pedir(ctx, `/api/v1/equipo/${adminId}`, { method: 'PATCH', token, body: { atiendeClientes: true, rol: 'empleado' } });
    assert.equal(r.estado, 400, r.texto);
    assert.match(r.json.error, /paga el cargo y después cambia su rol/);
    assert.equal((await filas(ctx, 'SELECT 1 FROM ordenes_pago WHERE barbero_id = $1', [adminId])).length, 0);
  });

  test('"Yo también atiendo" con cargo: el perfil queda pendiente de pago; al aprobar atiende; apagarlo cancela', async () => {
    const { token, empresaId } = await negocio(ctx, superadmin);
    const proximo = (await pedir(ctx, '/api/v1/funciones', { token })).json.proximoProfesional;
    const r = await yoAtiendo(ctx, token, true);
    assert.equal(r.estado, 200, r.texto);
    assert.equal(r.json.mensaje, 'Paga el cargo para empezar a atender clientes');
    assert.equal(r.json.atiendeClientes, false);
    assert.equal(r.json.perfil.estado, 'atencion_pendiente_pago');
    assert.equal(r.json.perfil.cuentaAdministradora, true);
    assert.equal(r.json.perfil.pago.monto, proximo.cargoHoy);
    assert.ok(r.json.perfil.pago.urlPago);
    const perfilId = r.json.barberoId as string;
    const o = await orden(ctx, r.json.perfil.pago.referencia);
    assert.deepEqual(await barbero(ctx, perfilId), { activo: true, atiende_clientes: false, orden_pago_id: o.id });

    // Consultar y pedirlo otra vez: la misma orden
    const estado = await pedir(ctx, '/api/v1/equipo/yo-atiendo', { token });
    assert.equal(estado.json.perfil.estado, 'atencion_pendiente_pago');
    assert.equal(estado.json.perfil.pago.referencia, r.json.perfil.pago.referencia);
    assert.equal((await yoAtiendo(ctx, token, true)).json.perfil.pago.referencia, r.json.perfil.pago.referencia);
    assert.equal((await filas(ctx, 'SELECT 1 FROM ordenes_pago WHERE barbero_id = $1', [perfilId])).length, 1);

    // Apagarlo cancela el pago y desactiva el perfil (no tiene citas)
    const apagar = await yoAtiendo(ctx, token, false);
    assert.equal(apagar.estado, 200, apagar.texto);
    assert.ok((await orden(ctx, r.json.perfil.pago.referencia)).cancelada_en);
    assert.deepEqual(await barbero(ctx, perfilId), { activo: false, atiende_clientes: false, orden_pago_id: null });

    // Pedirlo de nuevo: orden nueva; aprobada, atiende
    const otra = await yoAtiendo(ctx, token, true);
    assert.equal(otra.json.perfil.estado, 'atencion_pendiente_pago');
    const pagados = (await empresa(ctx, empresaId)).profesionales_pagados;
    await pagarSimulado(ctx, otra.json.perfil.pago.urlPago, 'aprobar');
    assert.equal((await confirmar(ctx, token, otra.json.perfil.pago.referencia)).json.activada, true);
    const final = await pedir(ctx, '/api/v1/equipo/yo-atiendo', { token });
    assert.equal(final.json.atiendeClientes, true);
    assert.equal(final.json.perfil.estado, 'activo');
    assert.equal((await empresa(ctx, empresaId)).profesionales_pagados, pagados + 1);
  });

  test('"Yo también atiendo": cancelar desde Equipo (DELETE invitación) deja el perfil sin atender', async () => {
    const { token } = await negocio(ctx, superadmin);
    const r = await yoAtiendo(ctx, token, true);
    const c = await pedir(ctx, `/api/v1/equipo/${r.json.barberoId}/invitacion`, { method: 'DELETE', token });
    assert.equal(c.estado, 200, c.texto);
    assert.equal((await pedir(ctx, '/api/v1/equipo/yo-atiendo', { token })).json.atiendeClientes, false);
    assert.equal((await barbero(ctx, r.json.barberoId)).orden_pago_id, null);
  });
});

describe('atención pendiente: máximo de profesionales', () => {
  let ctx: Contexto;
  let superadmin: string;
  before(async () => {
    ctx = await iniciar({ entorno: { URL_PAGOS, PROVEEDOR_PAGO: 'simulado' } });
    superadmin = await crearSuperadmin(ctx);
    const t = await pedir(ctx, '/api/v1/superadmin/tarifas', {
      method: 'POST',
      token: superadmin,
      body: { precioPrimerProfesional: 35000, precioProfesionalAdicional: 25000, descuentoAnual: 0.1, cargoMinimo: 10000, maxProfesionales: 2, motivo: 'prueba de máximo' },
    });
    assert.equal(t.estado, 201, t.texto);
  });
  after(() => ctx.cerrar());

  test('la atención pendiente ocupa su lugar: con máximo 2, nadie más puede atender', async () => {
    const { token, adminId } = await negocio(ctx, superadmin);
    assert.equal((await atender(ctx, token, adminId, true)).json.estado, 'atencion_pendiente_pago');
    const yo = await yoAtiendo(ctx, token, true);
    assert.equal(yo.estado, 409, yo.texto);
    assert.match(yo.json.error, /hasta 2 profesionales/);
    assert.equal((await alta(ctx, token, { rol: 'empleado' })).estado, 409);
  });

  test('una orden vieja que se aprueba después no activa ni borra la orden vigente: requiere revisión', async () => {
    const { token, empresaId, adminId } = await negocio(ctx, superadmin);
    const a = await atender(ctx, token, adminId, true);
    assert.equal((await atender(ctx, token, adminId, false)).estado, 200);
    const b = await atender(ctx, token, adminId, true);
    assert.equal(b.json.estado, 'atencion_pendiente_pago');
    const ordenB = await orden(ctx, b.json.pago.referencia);
    const antes = await empresa(ctx, empresaId);

    // La pasarela aprueba la orden A (vieja): no es la que tiene guardada el integrante
    await pagarSimulado(ctx, a.json.pago.urlPago, 'aprobar');
    const c = await confirmar(ctx, token, a.json.pago.referencia);
    assert.equal(c.estado, 200, c.texto);
    assert.equal(c.json.activada, false);
    assert.equal(c.json.requiereRevision, 'invitacion_cancelada');
    assert.deepEqual(await barbero(ctx, adminId), { activo: true, atiende_clientes: false, orden_pago_id: ordenB.id });
    assert.deepEqual(await empresa(ctx, empresaId), antes);
    assert.equal((await cargos(ctx, empresaId)).length, 0);

    // La orden B (la vigente) sí activa al aprobarse
    await pagarSimulado(ctx, b.json.pago.urlPago, 'aprobar');
    const cb = await confirmar(ctx, token, b.json.pago.referencia);
    assert.equal(cb.json.activada, true, cb.texto);
    assert.deepEqual(await barbero(ctx, adminId), { activo: true, atiende_clientes: true, orden_pago_id: null });
    assert.equal((await empresa(ctx, empresaId)).profesionales_pagados, antes.profesionales_pagados + 1);
  });

  test('un plan que ya cubre al profesional pendiente: aprobar su cargo no suma otro puesto pagado', async () => {
    const { token, empresaId, adminId } = await negocio(ctx, superadmin);
    const r = await atender(ctx, token, adminId, true);
    assert.equal(r.json.estado, 'atencion_pendiente_pago');
    // Antes de pagar el cargo, se paga un plan para 2 profesionales
    const plan = await pedir(ctx, '/api/v1/pagos/ordenes', { method: 'POST', token, body: { profesionales: 2, periodo: 'mensual' } });
    assert.equal(plan.estado, 201, plan.texto);
    await pagarSimulado(ctx, plan.json.urlPago, 'aprobar');
    assert.equal((await confirmar(ctx, token, plan.json.referencia)).json.activada, true);
    assert.equal((await empresa(ctx, empresaId)).profesionales_pagados, 2);

    await pagarSimulado(ctx, r.json.pago.urlPago, 'aprobar');
    const c = await confirmar(ctx, token, r.json.pago.referencia);
    assert.equal(c.json.activada, true, c.texto);
    assert.equal((await barbero(ctx, adminId)).atiende_clientes, true);
    const cobrados = (await fila(ctx, 'SELECT count(*)::int AS n FROM barberos WHERE empresa_id = $1 AND activo AND atiende_clientes', [empresaId])).n;
    assert.equal(cobrados, 2);
    assert.equal((await empresa(ctx, empresaId)).profesionales_pagados, 2, 'no queda un puesto pagado de más');
  });
});

describe('atención pendiente: webhook repetido', () => {
  let ctx: Contexto;
  let superadmin: string;
  const aprobadas = new Set<string>();
  const proveedor: ProveedorPago = {
    nombre: 'simulado',
    crearPago: async (o) => ({ url: `https://pasarela.test/${o.referencia}` }),
    consultarPago: async ({ referencia }): Promise<ResultadoPago | null> => {
      const f = (await ctx.pool.query('SELECT monto_centavos FROM ordenes_pago WHERE referencia = $1', [referencia])).rows[0];
      return { estado: aprobadas.has(referencia) ? 'aprobada' : 'pendiente', referencia, montoCentavos: Number(f.monto_centavos), moneda: 'COP', idExterno: `tx_${referencia}` };
    },
    verificarEvento: async (cuerpo) => ({ referencia: (cuerpo as { referencia: string }).referencia, idExterno: null }),
  };
  before(async () => {
    ctx = await iniciar({ entorno: { URL_PAGOS }, proveedorPago: proveedor });
    superadmin = await crearSuperadmin(ctx);
  });
  after(() => ctx.cerrar());

  test('el mismo evento llega varias veces (también a la vez): empieza a atender una sola vez', async () => {
    const { token, empresaId, adminId } = await negocio(ctx, superadmin);
    const r = await atender(ctx, token, adminId, true);
    assert.equal(r.json.estado, 'atencion_pendiente_pago');
    const pagados = (await empresa(ctx, empresaId)).profesionales_pagados;
    const evento = () => pedir(ctx, '/api/v1/pagos/webhook', { method: 'POST', body: { referencia: r.json.pago.referencia } });
    assert.equal((await evento()).estado, 200);
    assert.equal((await barbero(ctx, adminId)).atiende_clientes, false);
    aprobadas.add(r.json.pago.referencia);
    assert.deepEqual((await Promise.all([evento(), evento(), evento()])).map((x) => x.estado), [200, 200, 200]);
    assert.equal((await barbero(ctx, adminId)).atiende_clientes, true);
    assert.equal((await empresa(ctx, empresaId)).profesionales_pagados, pagados + 1);
    assert.equal((await filas(ctx, `SELECT 1 FROM cargos WHERE empresa_id = $1 AND pagado_por = 'pasarela'`, [empresaId])).length, 1);
  });
});

describe('eliminar la cuenta con pagos de cargo pendientes', () => {
  let ctx: Contexto;
  let superadmin: string;
  before(async () => {
    ctx = await iniciar({ entorno: { URL_PAGOS, PROVEEDOR_PAGO: 'simulado' } });
    superadmin = await crearSuperadmin(ctx);
  });
  after(() => ctx.cerrar());

  const eliminar = (token: string, body: Record<string, unknown>) =>
    pedir(ctx, '/api/v1/cuentas/eliminar', { method: 'POST', token, body: { clave: CLAVE_ADMIN, ...body } });

  test('el negocio sigue: la orden pendiente de su "Yo también atiendo" queda cancelada', async () => {
    const { token } = await negocio(ctx, superadmin);
    const yo = await yoAtiendo(ctx, token, true);
    assert.equal(yo.json.perfil.estado, 'atencion_pendiente_pago', yo.texto);
    const r = await eliminar(token, {});
    assert.equal(r.estado, 200, r.texto);
    const o = await orden(ctx, yo.json.perfil.pago.referencia);
    assert.equal(o.estado, 'pendiente');
    assert.ok(o.cancelada_en, 'la orden abierta queda cancelada');
  });

  test('cierra el negocio: se cancelan las órdenes abiertas del equipo y las aprobadas quedan intactas', async () => {
    const r = await registrarEmpresa(ctx, { correo: `atencion${++n}@central.co` });
    const token = r.json.token as string;
    const empresaId = r.json.empresa.id as string;
    assert.equal((await alta(ctx, token, { rol: 'empleado' })).estado, 201);
    const p = await pedir(ctx, `/api/v1/superadmin/negocios/${empresaId}/plan`, { method: 'POST', token: superadmin, body: { periodo: 'mensual' } });
    assert.equal(p.estado, 200, p.texto);
    // Un profesional invitado cuyo pago se aprobó (historial) y otro todavía pendiente
    const pagado = await alta(ctx, token, { rol: 'empleado' });
    await pagarSimulado(ctx, pagado.json.pago.urlPago, 'aprobar');
    assert.equal((await confirmar(ctx, token, pagado.json.pago.referencia)).json.activada, true);
    const pendiente = await alta(ctx, token, { rol: 'empleado' });
    assert.equal(pendiente.json.estado, 'pendiente_pago', pendiente.texto);
    const yo = await yoAtiendo(ctx, token, true);
    assert.equal(yo.json.perfil.estado, 'atencion_pendiente_pago', yo.texto);

    const e = await eliminar(token, { eliminarNegocio: true });
    assert.equal(e.estado, 200, e.texto);
    for (const ref of [pendiente.json.pago.referencia, yo.json.perfil.pago.referencia]) {
      const o = await orden(ctx, ref);
      assert.equal(o.estado, 'pendiente');
      assert.ok(o.cancelada_en, `${ref} queda cancelada`);
    }
    const aprobada = await orden(ctx, pagado.json.pago.referencia);
    assert.equal(aprobada.estado, 'aprobada');
    assert.equal(aprobada.cancelada_en, null, 'la aprobada no se toca');
  });
});

describe('/funciones con un pago de cargo pendiente', () => {
  let ctx: Contexto;
  let superadmin: string;
  before(async () => {
    ctx = await iniciar({ entorno: { URL_PAGOS, PROVEEDOR_PAGO: 'simulado' } });
    superadmin = await crearSuperadmin(ctx);
  });
  after(() => ctx.cerrar());

  test('el precio del siguiente profesional es el del próximo puesto: el pendiente ocupa el suyo', async () => {
    const { token, adminId } = await negocio(ctx, superadmin);
    const empleado = (await pedir(ctx, '/api/v1/equipo', { token })).json.find((m: { rol: string }) => m.rol === 'empleado');
    const r = await atender(ctx, token, adminId, true);
    assert.equal(r.json.estado, 'atencion_pendiente_pago', r.texto);
    // Sin nadie que atienda, el pendiente sigue ocupando el puesto 2: el siguiente sería el 3 (precio adicional)
    assert.equal((await pedir(ctx, `/api/v1/equipo/${empleado.id}`, { method: 'DELETE', token })).estado, 200);
    const planes = (await pedir(ctx, '/api/v1/planes')).json;
    const f = (await pedir(ctx, '/api/v1/funciones', { token })).json;
    assert.equal(f.profesionales.cobrados, 0);
    assert.equal(f.precio.siguienteProfesionalMensual, planes.precioProfesionalAdicional);
    assert.equal(f.precio.siguienteProfesionalAnual, planes.precios[1].anual - planes.precios[0].anual);
  });
});
