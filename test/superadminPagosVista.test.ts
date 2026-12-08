import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { ProveedorPago, ResultadoPago } from '../src/modules/pagos/proveedor.js';
import { type Contexto, crearSuperadmin, iniciar, pedir, registrarEmpresa } from './apoyo/servidor.js';

// Sin llaves ni llamadas reales a Wompi: el proveedor es un doble que responde lo que decida cada prueba
let respuesta: (referencia: string, montoCentavos: number) => ResultadoPago | null | Error;
let ctx: Contexto;
let token: string;
let contador = 0;

const proveedor: ProveedorPago = {
  nombre: 'simulado',
  crearPago: async (o) => ({ url: `https://pasarela.test/${o.referencia}` }),
  consultarPago: async ({ referencia }) => {
    const f = (await ctx.pool.query('SELECT monto_centavos FROM ordenes_pago WHERE referencia = $1', [referencia])).rows[0];
    const r = respuesta(referencia, Number(f.monto_centavos));
    if (r instanceof Error) throw r;
    return r;
  },
};

const filas = async (sql: string, params: unknown[] = []) => (await ctx.pool.query(sql, params)).rows;

const negocioNuevo = async () => {
  const r = await registrarEmpresa(ctx, { correo: `vistapagos${++contador}@central.co`, nombre: `Negocio vista ${contador}` });
  assert.equal(r.estado, 201, r.texto);
  return { id: r.json.empresa.id as string, nombre: r.json.empresa.nombre as string, token: r.json.token as string };
};

// Inserta una orden directamente (la creación real de órdenes ya la prueban pagos.test.ts)
const ordenNueva = async (
  empresaId: string,
  cambios: { estado?: string; creada?: string; monto?: number; profesionales?: number; periodo?: string; idExterno?: string } = {},
) => {
  const referencia = `AGD-VISTA-${++contador}-${Math.random().toString(16).slice(2, 10)}`.toUpperCase();
  await ctx.pool.query(
    `INSERT INTO ordenes_pago (referencia, empresa_id, empresa_codigo, proveedor, profesionales, periodo, monto_centavos, estado, id_externo, creada_en)
     VALUES ($1, $2, 'COD', 'simulado', $3, $4, $5, $6, $7, COALESCE($8::timestamptz, now()))`,
    [
      referencia,
      empresaId,
      cambios.profesionales ?? 2,
      cambios.periodo ?? 'mensual',
      (cambios.monto ?? 60000) * 100,
      cambios.estado ?? 'pendiente',
      cambios.idExterno ?? null,
      cambios.creada ?? null,
    ],
  );
  return referencia;
};

const resincronizar = (referencia: string, t: string | null = token) =>
  pedir(ctx, `/api/v1/superadmin/pagos/${referencia}/resincronizar`, { method: 'POST', token: t ?? undefined });
const listar = (consulta = '', t: string | null = token) => pedir(ctx, `/api/v1/superadmin/pagos${consulta}`, { token: t ?? undefined });
const aprobada = (referencia: string, monto: number, cambios: Partial<ResultadoPago> = {}): ResultadoPago => ({
  estado: 'aprobada',
  referencia,
  montoCentavos: monto,
  moneda: 'COP',
  idExterno: `tx_${referencia}`,
  ...cambios,
});
const activaciones = async (empresaId: string) => (await filas('SELECT 1 FROM activaciones_plan WHERE empresa_id = $1', [empresaId])).length;
const estadoEmpresa = async (id: string) => (await filas('SELECT estado_suscripcion FROM empresas WHERE id = $1', [id]))[0].estado_suscripcion;
const registros = (referencia: string) =>
  filas("SELECT superadmin_correo, detalle FROM actividad_superadmin WHERE accion = 'resincronizar_pago' AND referencia = $1 ORDER BY id", [referencia]);

before(async () => {
  ctx = await iniciar({ proveedorPago: proveedor });
  token = await crearSuperadmin(ctx);
});
after(() => ctx.cerrar());

describe('GET /superadmin/pagos', () => {
  test('lista cada orden con negocio, monto en pesos y fechas, de la más reciente a la más antigua', async () => {
    const n = await negocioNuevo();
    const vieja = await ordenNueva(n.id, { creada: '2026-01-10T15:00:00Z', monto: 35000, profesionales: 1 });
    const nueva = await ordenNueva(n.id, { creada: '2026-03-05T15:00:00Z', monto: 648000, profesionales: 3, periodo: 'anual', idExterno: 'tx_1' });
    const r = await listar(`?negocio=${n.id}`);
    assert.equal(r.estado, 200, r.texto);
    assert.equal(r.json.total, 2);
    assert.deepEqual(
      r.json.datos.map((d: { referencia: string }) => d.referencia),
      [nueva, vieja],
    );
    const fila = r.json.datos[0];
    assert.equal(fila.negocio.id, n.id);
    assert.equal(fila.negocio.nombre, n.nombre);
    assert.equal(fila.proveedor, 'simulado');
    assert.equal(fila.periodo, 'anual');
    assert.equal(fila.profesionales, 3);
    assert.equal(fila.monto, 648000);
    assert.equal(fila.estado, 'pendiente');
    assert.equal(fila.idExterno, 'tx_1');
    assert.equal(fila.activadaEn, null);
    assert.match(fila.creadaEn, /^2026-03-05T/);
    assert.equal(r.headers.get('cache-control'), 'no-store');
  });

  test('filtra por estado, por negocio y por mes', async () => {
    const a = await negocioNuevo();
    const b = await negocioNuevo();
    const aprobadaA = await ordenNueva(a.id, { estado: 'aprobada', creada: '2025-05-10T15:00:00Z' });
    const rechazadaA = await ordenNueva(a.id, { estado: 'rechazada', creada: '2025-06-10T15:00:00Z' });
    const pendienteB = await ordenNueva(b.id, { estado: 'pendiente', creada: '2025-06-20T15:00:00Z' });
    const refs = async (consulta: string) => (await listar(consulta)).json.datos.map((d: { referencia: string }) => d.referencia);

    assert.deepEqual(await refs(`?negocio=${a.id}&estado=aprobada`), [aprobadaA]);
    assert.deepEqual(await refs(`?negocio=${a.id}`), [rechazadaA, aprobadaA]);
    assert.deepEqual(await refs('?mes=2025-06'), [pendienteB, rechazadaA]);
    assert.deepEqual(await refs('?mes=2025-06&estado=pendiente'), [pendienteB]);
    assert.deepEqual(await refs('?mes=2024-01'), []);
    // Un filtro vacío cuenta como si no se hubiera enviado
    assert.equal((await listar(`?negocio=${a.id}&estado=`)).json.total, 2);
  });

  test('pagina con límite máximo y rechaza filtros inválidos con mensajes claros', async () => {
    const n = await negocioNuevo();
    for (let i = 1; i <= 5; i++) await ordenNueva(n.id, { creada: `2025-08-0${i}T15:00:00Z` });
    const p1 = await listar(`?negocio=${n.id}&limite=2&pagina=1`);
    const p3 = await listar(`?negocio=${n.id}&limite=2&pagina=3`);
    assert.equal(p1.json.total, 5);
    assert.equal(p1.json.datos.length, 2);
    assert.equal(p3.json.datos.length, 1);
    assert.equal(p3.json.pagina, 3);
    assert.equal(p3.json.limite, 2);
    const todas = (await listar(`?negocio=${n.id}&limite=100`)).json.datos.map((d: { referencia: string }) => d.referencia);
    assert.equal(new Set(todas).size, 5);

    const mensaje = async (consulta: string) => {
      const r = await listar(consulta);
      assert.equal(r.estado, 400, consulta);
      return r.json.error as string;
    };
    assert.match(await mensaje('?limite=101'), /entre 1 y 100/);
    assert.match(await mensaje('?pagina=0'), /desde 1/);
    assert.match(await mensaje('?estado=perdida'), /pendiente, aprobada, rechazada, anulada/);
    assert.match(await mensaje('?mes=2026-13'), /AAAA-MM/);
  });

  test('solo el superadmin: sin sesión 401; una administradora de negocio no entra', async () => {
    assert.equal((await listar("", null)).estado, 401);
    const n = await negocioNuevo();
    const r = await listar('', n.token);
    assert.ok([401, 403].includes(r.estado), `estado ${r.estado}`);
  });
});

describe('POST /superadmin/pagos/:referencia/resincronizar', () => {
  test('aprobada en la pasarela: activa el plan una sola vez y lo deja en el registro de actividad', async () => {
    const n = await negocioNuevo();
    const ref = await ordenNueva(n.id);
    respuesta = (r, m) => aprobada(r, m);
    const r = await resincronizar(ref);
    assert.equal(r.estado, 200, r.texto);
    assert.equal(r.json.resultado, 'activada');
    assert.match(r.json.mensaje, /plan quedó activado/);
    assert.equal(r.json.pago.estado, 'aprobada');
    assert.equal(r.json.pago.monto, 60000);
    assert.ok(r.json.pago.activadaEn);
    assert.equal(await estadoEmpresa(n.id), 'activa');
    assert.equal(await activaciones(n.id), 1);
    const [fila] = await registros(ref);
    assert.equal(fila.superadmin_correo, 'superadmin@plataforma.co');
    assert.equal(fila.detalle.resultado, 'activada');
    assert.equal(fila.detalle.estadoAnterior, 'pendiente');
  });

  test('repetida: responde sin cambios y no duplica la activación', async () => {
    const n = await negocioNuevo();
    const ref = await ordenNueva(n.id);
    respuesta = (r, m) => aprobada(r, m);
    assert.equal((await resincronizar(ref)).json.resultado, 'activada');
    const antes = await filas('SELECT suscripcion_fin, activada_en FROM empresas e, ordenes_pago o WHERE e.id = $1 AND o.referencia = $2', [n.id, ref]);
    // Aunque la pasarela se rompa, una orden ya aprobada ni siquiera se consulta
    respuesta = () => new Error('no debe consultarse');
    const r = await resincronizar(ref);
    assert.equal(r.estado, 200, r.texto);
    assert.equal(r.json.resultado, 'ya_aprobada');
    assert.match(r.json.mensaje, /ya está aprobada/);
    assert.equal(await activaciones(n.id), 1);
    assert.deepEqual(await filas('SELECT suscripcion_fin, activada_en FROM empresas e, ordenes_pago o WHERE e.id = $1 AND o.referencia = $2', [n.id, ref]), antes);
    assert.equal((await filas("SELECT 1 FROM actividad_superadmin WHERE accion = 'pago_aprobado' AND referencia = $1", [ref])).length, 1);
  });

  test('rechazada: actualiza el estado y no activa; si luego se aprueba, se activa', async () => {
    const n = await negocioNuevo();
    const ref = await ordenNueva(n.id);
    respuesta = (r, m) => aprobada(r, m, { estado: 'rechazada', idExterno: 'tx_intento_1' });
    const r = await resincronizar(ref);
    assert.equal(r.estado, 200, r.texto);
    assert.equal(r.json.resultado, 'rechazada');
    assert.match(r.json.mensaje, /rechazado/);
    assert.equal(r.json.pago.estado, 'rechazada');
    assert.equal(r.json.pago.idExterno, 'tx_intento_1');
    assert.equal(await estadoEmpresa(n.id), 'trial');
    assert.equal(await activaciones(n.id), 0);

    respuesta = (ref2, m) => aprobada(ref2, m, { idExterno: 'tx_intento_2' });
    assert.equal((await resincronizar(ref)).json.resultado, 'activada');
    assert.equal(await activaciones(n.id), 1);
    assert.deepEqual((await registros(ref)).map((f) => f.detalle.resultado), ['rechazada', 'activada']);
  });

  test('pendiente o desconocida en la pasarela: no cambia nada', async () => {
    const n = await negocioNuevo();
    const ref = await ordenNueva(n.id);
    respuesta = (r, m) => aprobada(r, m, { estado: 'pendiente' });
    const p = await resincronizar(ref);
    assert.equal(p.estado, 200, p.texto);
    assert.equal(p.json.resultado, 'pendiente');
    assert.equal(p.json.pago.estado, 'pendiente');
    respuesta = () => null;
    const d = await resincronizar(ref);
    assert.equal(d.json.resultado, 'sin_registro');
    assert.equal(d.json.pago.estado, 'pendiente');
    assert.equal(await estadoEmpresa(n.id), 'trial');
    assert.equal(await activaciones(n.id), 0);
  });

  test('Wompi falla o no responde: 502 con mensaje claro y la orden queda igual', async () => {
    const n = await negocioNuevo();
    const ref = await ordenNueva(n.id);
    respuesta = () => new Error('ECONNRESET');
    const r = await resincronizar(ref);
    assert.equal(r.estado, 502);
    assert.match(r.json.error, /No se pudo consultar la pasarela de pagos\. No se cambió nada/);
    assert.equal((await filas('SELECT estado, id_externo, activada_en FROM ordenes_pago WHERE referencia = $1', [ref]))[0].estado, 'pendiente');
    assert.equal(await estadoEmpresa(n.id), 'trial');
    assert.equal(await activaciones(n.id), 0);
    assert.deepEqual((await registros(ref)).map((f) => f.detalle.resultado), ['error_pasarela']);
  });

  test('si lo cobrado no coincide con la orden: 409 y no se activa', async () => {
    const n = await negocioNuevo();
    const ref = await ordenNueva(n.id);
    respuesta = (r, m) => aprobada(r, m - 100);
    const r = await resincronizar(ref);
    assert.equal(r.estado, 409);
    assert.match(r.json.error, /no coincide/);
    assert.equal(await activaciones(n.id), 0);
    assert.equal(await estadoEmpresa(n.id), 'trial');
  });

  test('referencia inexistente: 404; orden de otra pasarela o manual: 409', async () => {
    respuesta = () => null;
    assert.equal((await resincronizar('AGD-NO-EXISTE')).estado, 404);
    const n = await negocioNuevo();
    const ref = await ordenNueva(n.id);
    await ctx.pool.query("UPDATE ordenes_pago SET proveedor = 'manual' WHERE referencia = $1", [ref]);
    const r = await resincronizar(ref);
    assert.equal(r.estado, 409);
    assert.match(r.json.error, /manual/);
  });

  test('solo el superadmin: sin sesión 401 y una administradora de negocio no entra; nada cambia', async () => {
    const n = await negocioNuevo();
    const ref = await ordenNueva(n.id);
    respuesta = (r, m) => aprobada(r, m);
    assert.equal((await resincronizar(ref, null)).estado, 401);
    const r = await resincronizar(ref, n.token);
    assert.ok([401, 403].includes(r.estado), `estado ${r.estado}`);
    assert.equal(await activaciones(n.id), 0);
    assert.equal((await filas('SELECT estado FROM ordenes_pago WHERE referencia = $1', [ref]))[0].estado, 'pendiente');
  });
});

describe('sin pasarela configurada', () => {
  test('resincronizar responde 503 y no toca nada', async () => {
    const sin = await iniciar({ proveedorPago: 'ausente' });
    try {
      const t = await crearSuperadmin(sin);
      const r = await pedir(sin, '/api/v1/superadmin/pagos/AGD-X/resincronizar', { method: 'POST', token: t ?? undefined });
      assert.equal(r.estado, 503);
      assert.match(r.json.error, /no están disponibles/);
    } finally {
      await sin.cerrar();
    }
  });
});
