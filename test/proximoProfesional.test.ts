import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { type Contexto, CLAVE_ADMIN, crearSuperadmin, iniciar, pagarCargoPendiente, pedir, registrarEmpresa } from './apoyo/servidor.js';

// GET /funciones → proximoProfesional: el cargo que se mostraría debe ser EXACTAMENTE el que se crea al agregar
// de verdad al profesional (mismo cálculo: simularAgregarProfesional / reajustarCobro en cobro.ts).

const filas = async (ctx: Contexto, sql: string, params: unknown[] = []) => (await ctx.pool.query(sql, params)).rows;
// Redondeo de pesos enteros, mitad hacia arriba (el de src/config/planes.ts), escrito aparte para comparar
const redondear = (num: number, den: number) => Math.floor((2 * num + den) / (2 * den));

let n = 0;
const negocio = async (ctx: Contexto) => {
  const r = await registrarEmpresa(ctx, { correo: `proximo${++n}@central.co` });
  assert.equal(r.estado, 201, r.texto);
  return { token: r.json.token as string, empresaId: r.json.empresa.id as string };
};

const activar = async (ctx: Contexto, superadmin: string, empresaId: string, periodo: 'mensual' | 'anual') => {
  const r = await pedir(ctx, `/api/v1/superadmin/negocios/${empresaId}/plan`, { method: 'POST', token: superadmin, body: { periodo } });
  assert.equal(r.estado, 200, r.texto);
};

const agregar = async (ctx: Contexto, token: string, empresaId: string, i: number) => {
  const r = await pedir(ctx, '/api/v1/equipo', {
    method: 'POST',
    token,
    body: { nombre: `Profesional ${i}`, usuario: `prox.${empresaId.slice(0, 8)}.${i}`, clave: CLAVE_ADMIN, rol: 'empleado' },
  });
  assert.equal(r.estado, 201, r.texto);
  // Con cargo queda pendiente de pago: se paga con el proveedor simulado y el cargo queda guardado
  await pagarCargoPendiente(ctx, token, r);
};

const proximo = async (ctx: Contexto, token: string) => {
  const r = await pedir(ctx, '/api/v1/funciones', { token });
  assert.equal(r.estado, 200, r.texto);
  return r.json.proximoProfesional;
};

const cargosDe = async (ctx: Contexto, empresaId: string) =>
  filas(ctx, 'SELECT monto::float8 AS monto, dias_restantes, dias_periodo, periodo FROM cargos WHERE empresa_id = $1 ORDER BY id', [empresaId]);

// Deja el plan con N días restantes (zona del negocio), sin tocar el periodo
const diasRestantes = (ctx: Contexto, empresaId: string, dias: number) =>
  ctx.pool.query(`UPDATE empresas SET suscripcion_fin = (now() AT TIME ZONE zona_horaria)::date + $2::int WHERE id = $1`, [empresaId, dias]);

// Agrega un profesional y comprueba que el cargo creado es idéntico al que mostraba /funciones justo antes
const agregarYComparar = async (ctx: Contexto, token: string, empresaId: string, i: number) => {
  const antes = await proximo(ctx, token);
  const previos = (await cargosDe(ctx, empresaId)).length;
  await agregar(ctx, token, empresaId, i);
  const nuevos = (await cargosDe(ctx, empresaId)).slice(previos);
  if (antes.cargoHoy === null) {
    assert.equal(nuevos.length, 0, 'sin cargo mostrado no se crea ningún cargo');
  } else {
    assert.equal(nuevos.length, 1);
    assert.equal(nuevos[0].monto, antes.cargoHoy, 'el cargo creado es idéntico al mostrado');
    assert.equal(nuevos[0].dias_restantes, antes.diasRestantes);
    assert.equal(nuevos[0].dias_periodo, antes.diasPeriodo);
    assert.equal(nuevos[0].periodo, antes.periodo);
  }
  return { antes, nuevos };
};

describe('/funciones → proximoProfesional', () => {
  let ctx: Contexto;
  let superadmin: string;
  before(async () => {
    ctx = await iniciar({ entorno: { URL_PAGOS: 'https://app.agendaya.test/pagos', PROVEEDOR_PAGO: 'simulado' } });
    superadmin = await crearSuperadmin(ctx);
  });
  after(() => ctx.cerrar());

  test('en la prueba gratuita no hay cargo; muestra el precio mensual con el profesional nuevo', async () => {
    const { token, empresaId } = await negocio(ctx);
    assert.deepEqual(await proximo(ctx, token), {
      cargoHoy: null,
      nuevoValorPeriodo: 35000,
      periodo: 'mensual',
      diasRestantes: null,
      diasPeriodo: null,
      cargoMinimo: 10000,
    });
    // Lo que ya devolvía /funciones sigue igual
    const f = (await pedir(ctx, '/api/v1/funciones', { token })).json;
    assert.deepEqual(f.precio, { moneda: 'COP', mensual: 35000, anual: 378000, siguienteProfesionalMensual: 35000, siguienteProfesionalAnual: 378000 });
    assert.equal(f.profesionales.maximo, 10);
    await agregarYComparar(ctx, token, empresaId, 1);
  });

  test('mensual: con un puesto pagado libre no cobra; después el cargo mostrado es el que se crea', async () => {
    const { token, empresaId } = await negocio(ctx);
    await activar(ctx, superadmin, empresaId, 'mensual');
    // Pagó 1 profesional (mínimo) y aún no tiene ninguno: el primero cabe en lo pagado
    const libre = await proximo(ctx, token);
    assert.equal(libre.cargoHoy, null);
    assert.equal(libre.periodo, 'mensual');
    assert.equal(libre.nuevoValorPeriodo, 35000);
    assert.ok(libre.diasRestantes > 0 && libre.diasPeriodo > 0, 'con plan vigente informa los días');
    await agregarYComparar(ctx, token, empresaId, 1);

    // El 2.º ya no cabe: puesto adicional (25000) proporcional, con el mínimo de 10000
    const { antes } = await agregarYComparar(ctx, token, empresaId, 2);
    assert.equal(antes.cargoHoy, Math.max(10000, redondear(25000 * antes.diasRestantes, antes.diasPeriodo)));
    assert.equal(antes.nuevoValorPeriodo, 60000);
    assert.equal(antes.cargoMinimo, 10000);
  });

  test('anual: mismo cálculo con el puesto anual (270000) y redondeo a pesos enteros', async () => {
    const { token, empresaId } = await negocio(ctx);
    await activar(ctx, superadmin, empresaId, 'anual');
    await agregar(ctx, token, empresaId, 1);
    await diasRestantes(ctx, empresaId, 100);
    const { antes } = await agregarYComparar(ctx, token, empresaId, 2);
    assert.equal(antes.periodo, 'anual');
    assert.equal(antes.diasRestantes, 100);
    // 270000 × 100 / díasDelPeriodo (365 o 366): no es exacto, se redondea
    assert.equal(antes.cargoHoy, redondear(270000 * 100, antes.diasPeriodo));
    assert.ok(Number.isInteger(antes.cargoHoy));
    assert.equal(antes.nuevoValorPeriodo, 648000);
  });

  test('aplica el cargo mínimo cuando faltan pocos días', async () => {
    const { token, empresaId } = await negocio(ctx);
    await activar(ctx, superadmin, empresaId, 'mensual');
    await agregar(ctx, token, empresaId, 1);
    await diasRestantes(ctx, empresaId, 2);
    const { antes } = await agregarYComparar(ctx, token, empresaId, 2);
    // 25000 × 2 / ~30 ≈ 1667 < 10000
    assert.equal(antes.cargoHoy, 10000);
  });

  test('plan vencido: no hay cargo', async () => {
    const { token, empresaId } = await negocio(ctx);
    await activar(ctx, superadmin, empresaId, 'mensual');
    await agregar(ctx, token, empresaId, 1);
    await diasRestantes(ctx, empresaId, 0);
    const p = await proximo(ctx, token);
    assert.equal(p.cargoHoy, null);
    assert.equal(p.diasRestantes, null);
    assert.equal(p.periodo, 'mensual');
  });
});

describe('/funciones → proximoProfesional con un cambio de tarifa', () => {
  let ctx: Contexto;
  let superadmin: string;
  before(async () => {
    ctx = await iniciar({ entorno: { URL_PAGOS: 'https://app.agendaya.test/pagos', PROVEEDOR_PAGO: 'simulado' } });
    superadmin = await crearSuperadmin(ctx);
  });
  after(() => ctx.cerrar());

  test('pagó con la tarifa A y luego se crea la B: el cargo usa A (como el cobro real); la renovación, B', async () => {
    const { token, empresaId } = await negocio(ctx);
    await activar(ctx, superadmin, empresaId, 'mensual');
    await agregar(ctx, token, empresaId, 1);

    const b = await pedir(ctx, '/api/v1/superadmin/tarifas', {
      method: 'POST',
      token: superadmin,
      body: {
        precioPrimerProfesional: 50000,
        precioProfesionalAdicional: 40000,
        descuentoAnual: 0.2,
        cargoMinimo: 1000,
        maxProfesionales: 12,
        motivo: 'Tarifa B de prueba',
      },
    });
    assert.equal(b.estado, 201, b.texto);

    const { antes } = await agregarYComparar(ctx, token, empresaId, 2);
    // Tarifa A: adicional 25000 y mínimo 10000
    assert.equal(antes.cargoHoy, Math.max(10000, redondear(25000 * antes.diasRestantes, antes.diasPeriodo)));
    assert.equal(antes.cargoMinimo, 10000);
    // Renovar con 2 profesionales se cobra con la tarifa vigente (B): 50000 + 40000
    assert.equal(antes.nuevoValorPeriodo, 90000);
  });

  test('el nivel Pro llega al máximo de profesionales de la tarifa vigente', async () => {
    const planes = (await pedir(ctx, '/api/v1/planes')).json;
    assert.equal(planes.maximoProfesionales, 12);
    assert.deepEqual(
      planes.niveles.map((x: { id: string; profesionalesDesde: number; profesionalesHasta: number }) => [x.id, x.profesionalesDesde, x.profesionalesHasta]),
      [
        ['emprendedor', 1, 1],
        ['equipo', 2, 5],
        ['pro', 6, 12],
      ],
    );
    assert.equal(planes.precios.length, 12);
  });
});
