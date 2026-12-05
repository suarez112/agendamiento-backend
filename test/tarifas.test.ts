import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import {
  aCentavos,
  cargoProporcional,
  dividirRedondeando,
  precioAnualDe,
  precioMensualPara,
  precioPara,
  precioPuesto,
  type Tarifa,
} from '../src/config/planes.js';
import { aplicarMigraciones } from '../src/db/migraciones.js';
import type { ProveedorPago } from '../src/modules/pagos/proveedor.js';
import { crearBaseDePrueba } from './apoyo/baseDePrueba.js';
import { type Contexto, CLAVE_ADMIN, crearSuperadmin, iniciar, pagarCargoPendiente, pedir, registrarEmpresa } from './apoyo/servidor.js';
import { TARIFA_INICIAL } from './apoyo/tarifaInicial.js';

const URL_PAGOS = 'https://app.agendaya.test/pagos';
const esperar = (ms: number) => new Promise((resolver) => setTimeout(resolver, ms));
const filas = async (ctx: Contexto, sql: string, params: unknown[] = []) => (await ctx.pool.query(sql, params)).rows;

// Precios de hoy, escritos a mano (no calculados con el código que se prueba)
const MENSUAL_HOY = [35000, 60000, 85000, 110000, 135000, 160000, 185000, 210000, 235000, 260000];
const ANUAL_HOY = [378000, 648000, 918000, 1188000, 1458000, 1728000, 1998000, 2268000, 2538000, 2808000];

// Una tarifa nueva para las pruebas: todo distinto de la inicial
const NUEVA = {
  precioPrimerProfesional: 40000,
  precioProfesionalAdicional: 30000,
  descuentoAnual: 0.2,
  cargoMinimo: 12000,
  maxProfesionales: 12,
  motivo: 'Ajuste de precios de prueba',
};

const crearTarifa = (ctx: Contexto, token: string, cuerpo: unknown) =>
  pedir(ctx, '/api/v1/superadmin/tarifas', { method: 'POST', token, body: cuerpo });

let contadorCorreo = 0;
const negocioNuevo = async (ctx: Contexto) => {
  const r = await registrarEmpresa(ctx, { correo: `tarifas${++contadorCorreo}@central.co` });
  assert.equal(r.estado, 201, r.texto);
  return { token: r.json.token as string, empresaId: r.json.empresa.id as string };
};

const crearOrden = (ctx: Contexto, token: string, cuerpo: unknown) =>
  pedir(ctx, '/api/v1/pagos/ordenes', { method: 'POST', token, body: cuerpo });

describe('cálculo con una tarifa (funciones puras)', () => {
  test('con la tarifa inicial los precios son idénticos a los de antes', () => {
    for (let n = 1; n <= 10; n++) {
      assert.equal(precioPara(TARIFA_INICIAL, n, 'mensual'), MENSUAL_HOY[n - 1], `${n} mensual`);
      assert.equal(precioPara(TARIFA_INICIAL, n, 'anual'), ANUAL_HOY[n - 1], `${n} anual`);
    }
    assert.equal(precioMensualPara(TARIFA_INICIAL, 0), 35000);
    assert.equal(precioPuesto(TARIFA_INICIAL, 1, 'mensual'), 35000);
    assert.equal(precioPuesto(TARIFA_INICIAL, 2, 'mensual'), 25000);
    assert.equal(precioPuesto(TARIFA_INICIAL, 2, 'anual'), 270000);
    assert.equal(precioAnualDe(TARIFA_INICIAL, 35000), 378000);
  });

  test('cargos proporcionales con la tarifa inicial: mismos montos que antes, con el mínimo de $10.000', () => {
    assert.equal(cargoProporcional(TARIFA_INICIAL, 2, 'mensual', 15, 30), 12500);
    assert.equal(cargoProporcional(TARIFA_INICIAL, 2, 'mensual', 3, 30), 10000);
    // 270000 × 100 / 365 = 73972,6 → 73973
    assert.equal(cargoProporcional(TARIFA_INICIAL, 2, 'anual', 100, 365), 73973);
    // 35000 × 45 / 30 = 52500 (primer puesto)
    assert.equal(cargoProporcional(TARIFA_INICIAL, 1, 'mensual', 45, 30), 52500);
  });

  test('redondeo con descuento anual: un solo punto, pesos enteros y mitad hacia arriba', () => {
    const t = (cambios: Partial<Tarifa>): Tarifa => ({ ...TARIFA_INICIAL, ...cambios });
    // 33333 × 12 × 0,85 = 339996,6 → 339997
    assert.equal(precioAnualDe(t({ descuentoAnual: 0.15 }), 33333), 339997);
    // 35001 × 12 × 0,875 = 367510,5 → 367511 (la mitad sube)
    assert.equal(precioAnualDe(t({ descuentoAnual: 0.125 }), 35001), 367511);
    // 60000 × 12 × 0,9 en coma flotante da 647999,99…; con enteros es exacto
    assert.equal(precioAnualDe(t({ descuentoAnual: 0.1 }), 60000), 648000);
    // Sin descuento y con el máximo (50 %)
    assert.equal(precioAnualDe(t({ descuentoAnual: 0 }), 35000), 420000);
    assert.equal(precioAnualDe(t({ descuentoAnual: 0.5 }), 35001), 210006);
    // 4 decimales: 0,1234 → 35000 × 12 × 0,8766 = 368172
    assert.equal(precioAnualDe(t({ descuentoAnual: 0.1234 }), 35000), 368172);
    assert.equal(dividirRedondeando(5, 2), 3);
    assert.equal(dividirRedondeando(4, 2), 2);
    assert.throws(() => dividirRedondeando(1.5, 2));
  });

  test('a centavos: siempre enteros', () => {
    assert.equal(aCentavos(918000), 91800000);
    assert.ok(Number.isInteger(aCentavos(precioPara({ ...TARIFA_INICIAL, descuentoAnual: 0.15 }, 7, 'anual'))));
    assert.throws(() => aCentavos(10.5));
    assert.throws(() => aCentavos(-1));
  });
});

describe('tarifas: inicial, permisos, validaciones e historial', () => {
  let ctx: Contexto;
  let superadmin: string;
  before(async () => {
    ctx = await iniciar({ entorno: { URL_PAGOS, PROVEEDOR_PAGO: 'simulado' } });
    superadmin = await crearSuperadmin(ctx);
  });
  after(() => ctx.cerrar());

  test('la migración siembra una sola tarifa con los valores exactos de antes, vigente desde el pasado', async () => {
    const t = await filas(
      ctx,
      `SELECT precio_primer_profesional, precio_adicional, descuento_anual::text, cargo_minimo, max_profesionales,
              vigente_desde < now() AS pasada, creada_por
       FROM tarifas`,
    );
    assert.equal(t.length, 1);
    assert.deepEqual(
      { ...t[0] },
      {
        precio_primer_profesional: 35000,
        precio_adicional: 25000,
        descuento_anual: '0.1000',
        cargo_minimo: 10000,
        max_profesionales: 10,
        pasada: true,
        creada_por: 'sistema',
      },
    );
  });

  test('GET /planes con la tarifa inicial: idéntico a la respuesta de antes', async () => {
    const r = await pedir(ctx, '/api/v1/planes');
    assert.equal(r.estado, 200);
    assert.deepEqual(r.json, {
      moneda: 'COP',
      precioPrimerProfesional: 35000,
      precioProfesionalAdicional: 25000,
      maximoProfesionales: 10,
      maximoAdminsSinAtender: 2,
      descuentoAnual: 0.1,
      cargoMinimo: 10000,
      niveles: [
        { id: 'emprendedor', nombre: 'Emprendedor', profesionalesDesde: 1, profesionalesHasta: 1 },
        { id: 'equipo', nombre: 'Equipo', profesionalesDesde: 2, profesionalesHasta: 5 },
        { id: 'pro', nombre: 'Pro', profesionalesDesde: 6, profesionalesHasta: 10 },
      ],
      precios: MENSUAL_HOY.map((mensual, i) => ({ profesionales: i + 1, mensual, anual: ANUAL_HOY[i] })),
    });
  });

  test('con la tarifa inicial, una orden, /funciones y /suscripcion dan los mismos precios de antes', async () => {
    const { token } = await negocioNuevo(ctx);
    const orden = await crearOrden(ctx, token, { profesionales: 3, periodo: 'anual' });
    assert.equal(orden.estado, 201, orden.texto);
    assert.equal(orden.json.monto, 918000);
    const [fila] = await filas(ctx, 'SELECT monto_centavos, tarifa_id::text FROM ordenes_pago WHERE referencia = $1', [orden.json.referencia]);
    assert.equal(Number(fila.monto_centavos), 91800000);
    assert.equal(fila.tarifa_id, (await filas(ctx, 'SELECT min(id)::text AS id FROM tarifas'))[0].id);

    const f = await pedir(ctx, '/api/v1/funciones', { token });
    assert.equal(f.estado, 200);
    // Negocio nuevo sin profesionales que atienden: paga como mínimo uno; el siguiente es el 1.º
    assert.deepEqual(f.json.precio, {
      moneda: 'COP',
      mensual: 35000,
      anual: 378000,
      siguienteProfesionalMensual: 35000,
      siguienteProfesionalAnual: 378000,
    });
    assert.equal(f.json.profesionales.maximo, 10);
    assert.equal(f.json.profesionales.maximoAdminsSinAtender, 2);
    const s = await pedir(ctx, '/api/v1/admin/empresa/suscripcion', { token });
    assert.equal(s.json.cupoDisponible, 10);
  });

  test('solo el superadmin ve y crea tarifas', async () => {
    const { token: admin } = await negocioNuevo(ctx);
    for (const token of [undefined, admin]) {
      const ver = await pedir(ctx, '/api/v1/superadmin/tarifas', { token });
      assert.ok([401, 403].includes(ver.estado), `GET ${ver.estado}`);
      const crear = await crearTarifa(ctx, token as string, NUEVA);
      assert.ok([401, 403].includes(crear.estado), `POST ${crear.estado}`);
    }
    assert.equal((await filas(ctx, 'SELECT count(*)::int AS n FROM tarifas'))[0].n, 1);

    const r = await pedir(ctx, '/api/v1/superadmin/tarifas', { token: superadmin });
    assert.equal(r.estado, 200);
    assert.equal(r.json.vigente.precioPrimerProfesional, 35000);
    assert.equal(r.json.vigente.estado, 'vigente');
    assert.equal(r.json.historial.length, 1);
    assert.deepEqual(r.json.programadas, []);
  });

  test('no hay forma de editar ni borrar una tarifa: ni por la API ni en la base', async () => {
    const [{ id }] = await filas(ctx, 'SELECT min(id)::text AS id FROM tarifas');
    for (const method of ['PUT', 'PATCH', 'DELETE']) {
      for (const ruta of ['/api/v1/superadmin/tarifas', `/api/v1/superadmin/tarifas/${id}`]) {
        const r = await pedir(ctx, ruta, { method, token: superadmin, body: NUEVA });
        assert.equal(r.estado, 404, `${method} ${ruta}`);
      }
    }
    // TRUNCATE CASCADE llega al trigger (un TRUNCATE simple lo frena antes la llave foránea de las órdenes)
    for (const sql of ['UPDATE tarifas SET precio_primer_profesional = 1', 'DELETE FROM tarifas', 'TRUNCATE tarifas CASCADE']) {
      await assert.rejects(ctx.pool.query(sql), /solo de inserción/, sql);
    }
    await assert.rejects(ctx.pool.query('TRUNCATE tarifas'));
    const [t] = await filas(ctx, 'SELECT count(*)::int AS n, min(precio_primer_profesional) AS p FROM tarifas');
    assert.deepEqual({ ...t }, { n: 1, p: 35000 });
  });

  test('validaciones al crear una tarifa', async () => {
    const enUnAnio = new Date(Date.now() + 366 * 24 * 3600 * 1000).toISOString();
    const haceUnaHora = new Date(Date.now() - 3600 * 1000).toISOString();
    const casos: [Record<string, unknown>, RegExp][] = [
      [{ ...NUEVA, precioPrimerProfesional: 0 }, /precioPrimerProfesional/],
      [{ ...NUEVA, precioPrimerProfesional: -5 }, /precioPrimerProfesional/],
      [{ ...NUEVA, precioPrimerProfesional: 1.5 }, /precioPrimerProfesional/],
      [{ ...NUEVA, precioPrimerProfesional: '40000' }, /precioPrimerProfesional/],
      [{ ...NUEVA, precioProfesionalAdicional: 0 }, /precioProfesionalAdicional/],
      [{ ...NUEVA, cargoMinimo: 0 }, /cargoMinimo/],
      [{ ...NUEVA, descuentoAnual: -0.1 }, /descuento anual/],
      [{ ...NUEVA, descuentoAnual: 0.51 }, /descuento anual/],
      [{ ...NUEVA, descuentoAnual: 0.12345 }, /descuento anual/],
      [{ ...NUEVA, maxProfesionales: 0 }, /máximo de profesionales/],
      [{ ...NUEVA, maxProfesionales: 51 }, /máximo de profesionales/],
      [{ ...NUEVA, maxProfesionales: 2.5 }, /máximo de profesionales/],
      [{ ...NUEVA, motivo: '' }, /motivo/],
      [{ ...NUEVA, motivo: '   ' }, /motivo/],
      [{ ...NUEVA, motivo: undefined }, /motivo/],
      [{ ...NUEVA, vigenteDesde: 'mañana' }, /vigenteDesde/],
      [{ ...NUEVA, vigenteDesde: enUnAnio }, /más de 1 año/],
      [{ ...NUEVA, vigenteDesde: haceUnaHora }, /pasado/],
    ];
    for (const [cuerpo, mensaje] of casos) {
      const r = await crearTarifa(ctx, superadmin, cuerpo);
      assert.equal(r.estado, 400, JSON.stringify(cuerpo));
      assert.match(r.json.error, mensaje, JSON.stringify(cuerpo));
    }
    assert.equal((await filas(ctx, 'SELECT count(*)::int AS n FROM tarifas'))[0].n, 1, 'ninguna se guardó');
    // Los límites sí se aceptan (se comprueba más abajo con la programada, aquí solo el descuento 0 y 0.5 sin guardar más)
  });

  test('una tarifa programada a futuro no se usa hasta su fecha; luego /planes y las órdenes la usan', async () => {
    const vigenteDesde = new Date(Date.now() + 4000).toISOString();
    const r = await crearTarifa(ctx, superadmin, { ...NUEVA, descuentoAnual: 0.5, maxProfesionales: 50, vigenteDesde });
    assert.equal(r.estado, 201, r.texto);
    assert.equal(r.json.mensaje, 'Tarifa programada');
    assert.equal(r.json.tarifa.estado, 'programada');

    const lista = await pedir(ctx, '/api/v1/superadmin/tarifas', { token: superadmin });
    assert.equal(lista.json.vigente.precioPrimerProfesional, 35000);
    assert.equal(lista.json.programadas.length, 1);
    assert.equal(lista.json.programadas[0].precioPrimerProfesional, 40000);
    assert.equal(lista.json.historial.length, 2);

    // Antes de su fecha: todo sigue con la tarifa inicial
    assert.equal((await pedir(ctx, '/api/v1/planes')).json.precios[0].mensual, 35000);
    const { token } = await negocioNuevo(ctx);
    assert.equal((await crearOrden(ctx, token, { profesionales: 1, periodo: 'mensual' })).json.monto, 35000);

    await esperar(Date.parse(vigenteDesde) - Date.now() + 500);

    const planes = (await pedir(ctx, '/api/v1/planes')).json;
    assert.equal(planes.precioPrimerProfesional, 40000);
    assert.equal(planes.maximoProfesionales, 50);
    assert.equal(planes.precios.length, 50);
    // 40000 × 12 × 0,5 = 240000
    assert.equal(planes.precios[0].anual, 240000);
    const orden = await crearOrden(ctx, token, { profesionales: 1, periodo: 'anual' });
    assert.equal(orden.json.monto, planes.precios[0].anual);

    const despues = await pedir(ctx, '/api/v1/superadmin/tarifas', { token: superadmin });
    assert.equal(despues.json.vigente.precioPrimerProfesional, 40000);
    assert.deepEqual(despues.json.programadas, []);
    assert.deepEqual(
      despues.json.historial.map((t: { estado: string }) => t.estado),
      ['vigente', 'anterior'],
    );

    const actividad = await filas(ctx, "SELECT referencia, superadmin_correo, motivo, detalle FROM actividad_superadmin WHERE accion = 'crear_tarifa'");
    assert.equal(actividad.length, 1);
    assert.equal(actividad[0].referencia, r.json.tarifa.id);
    assert.equal(actividad[0].superadmin_correo, 'superadmin@plataforma.co');
    assert.equal(actividad[0].motivo, NUEVA.motivo);
    assert.equal(actividad[0].detalle.tarifa.precioPrimerProfesional, 40000);
    assert.equal(actividad[0].detalle.anteriorVigente.precioPrimerProfesional, 35000);
  });
});

describe('tarifas: el cargo mínimo no puede superar el precio del profesional adicional', () => {
  let ctx: Contexto;
  let superadmin: string;
  before(async () => {
    ctx = await iniciar({ entorno: { URL_PAGOS, PROVEEDOR_PAGO: 'simulado' } });
    superadmin = await crearSuperadmin(ctx);
  });
  after(() => ctx.cerrar());

  const cuantas = async () => (await filas(ctx, 'SELECT count(*)::int AS n FROM tarifas'))[0].n as number;

  test('mayor: 400 con mensaje claro y no se guarda nada', async () => {
    const r = await crearTarifa(ctx, superadmin, { ...NUEVA, precioProfesionalAdicional: 30000, cargoMinimo: 30001 });
    assert.equal(r.estado, 400);
    assert.equal(
      r.json.error,
      'El cargo mínimo no puede ser mayor que el precio del profesional adicional ("cargoMinimo" debe ser menor o igual que "precioProfesionalAdicional")',
    );
    assert.equal(await cuantas(), 1);
    assert.equal((await filas(ctx, "SELECT count(*)::int AS n FROM actividad_superadmin WHERE accion = 'crear_tarifa'"))[0].n, 0);
  });

  test('igual: se acepta', async () => {
    const r = await crearTarifa(ctx, superadmin, { ...NUEVA, precioProfesionalAdicional: 30000, cargoMinimo: 30000 });
    assert.equal(r.estado, 201, r.texto);
    assert.equal(r.json.tarifa.cargoMinimo, 30000);
    assert.equal(await cuantas(), 2);
  });

  test('menor: se acepta y /planes muestra el cargo mínimo nuevo', async () => {
    const r = await crearTarifa(ctx, superadmin, { ...NUEVA, precioProfesionalAdicional: 30000, cargoMinimo: 5000 });
    assert.equal(r.estado, 201, r.texto);
    assert.equal(await cuantas(), 3);
    assert.equal((await pedir(ctx, '/api/v1/planes')).json.cargoMinimo, 5000);
  });
});

describe('cambio de tarifa: órdenes pendientes, órdenes nuevas y cargos proporcionales', () => {
  let ctx: Contexto;
  let superadmin: string;
  before(async () => {
    ctx = await iniciar({ entorno: { URL_PAGOS, PROVEEDOR_PAGO: 'simulado' } });
    superadmin = await crearSuperadmin(ctx);
  });
  after(() => ctx.cerrar());

  test('una orden pendiente creada antes del cambio se aprueba con su monto original; una nueva usa el de /planes', async () => {
    const [{ id: inicial }] = await filas(ctx, 'SELECT min(id)::text AS id FROM tarifas');
    const { token, empresaId } = await negocioNuevo(ctx);
    const vieja = await crearOrden(ctx, token, { profesionales: 3, periodo: 'mensual' });
    assert.equal(vieja.json.monto, 85000);

    const nueva = await crearTarifa(ctx, superadmin, NUEVA);
    assert.equal(nueva.estado, 201, nueva.texto);
    assert.equal(nueva.json.mensaje, 'Tarifa creada: ya está vigente');

    // /planes y una orden nueva dan el mismo número con la tarifa nueva (40000 + 2 × 30000)
    const planes = (await pedir(ctx, '/api/v1/planes')).json;
    assert.equal(planes.precios[2].mensual, 100000);
    // 100000 × 12 × 0,8 = 960000
    assert.equal(planes.precios[2].anual, 960000);
    const otra = await crearOrden(ctx, token, { profesionales: 3, periodo: 'anual' });
    assert.equal(otra.json.monto, planes.precios[2].anual);
    assert.equal(
      (await filas(ctx, 'SELECT tarifa_id::text FROM ordenes_pago WHERE referencia = $1', [otra.json.referencia]))[0].tarifa_id,
      nueva.json.tarifa.id,
    );

    // La orden vieja sigue con su monto y su tarifa
    const [antes] = await filas(ctx, 'SELECT monto_centavos, tarifa_id::text FROM ordenes_pago WHERE referencia = $1', [vieja.json.referencia]);
    assert.equal(Number(antes.monto_centavos), 8500000);
    assert.equal(antes.tarifa_id, inicial);

    // Se paga la orden vieja: se activa con el monto original y queda amarrada a la tarifa inicial
    await fetch(`${ctx.url}${new URL(vieja.json.urlPago).pathname}/aprobar`, { redirect: 'manual' });
    const c = await pedir(ctx, `/api/v1/pagos/ordenes/${vieja.json.referencia}/confirmar`, { method: 'POST', token });
    assert.equal(c.estado, 200, c.texto);
    assert.equal(c.json.estado, 'aprobada');
    assert.equal(c.json.monto, 85000);
    const [activacion] = await filas(ctx, 'SELECT precio, tarifa_id::text, origen FROM activaciones_plan WHERE empresa_id = $1', [empresaId]);
    assert.equal(Number(activacion.precio), 85000);
    assert.equal(activacion.tarifa_id, inicial);
    assert.equal(activacion.origen, 'pasarela');
  });

  test('el cargo por agregar un profesional usa la tarifa con la que el negocio pagó, no la vigente', async () => {
    const [{ id: vigenteAntes }] = await filas(ctx, 'SELECT max(id)::text AS id FROM tarifas');
    const { token, empresaId } = await negocioNuevo(ctx);
    // Paga (desde el panel) con la tarifa vigente en ese momento
    const activar = await pedir(ctx, `/api/v1/superadmin/negocios/${empresaId}/plan`, { method: 'POST', token: superadmin, body: { periodo: 'mensual' } });
    assert.equal(activar.estado, 200, activar.texto);
    const [activacion] = await filas(ctx, 'SELECT precio, tarifa_id::text FROM activaciones_plan WHERE empresa_id = $1', [empresaId]);
    assert.equal(activacion.tarifa_id, vigenteAntes);
    assert.equal(Number(activacion.precio), 40000);

    // Cambia la tarifa después de pagar
    const otra = await crearTarifa(ctx, superadmin, { ...NUEVA, precioPrimerProfesional: 90000, precioProfesionalAdicional: 80000, cargoMinimo: 1000 });
    assert.equal(otra.estado, 201);

    for (const n of [1, 2]) {
      const r = await pedir(ctx, '/api/v1/equipo', {
        method: 'POST',
        token,
        body: { nombre: `Profesional ${n}`, usuario: `prof.tarifa.${empresaId.slice(0, 6)}.${n}`, clave: CLAVE_ADMIN, rol: 'empleado' },
      });
      assert.equal(r.estado, 201, r.texto);
      // El 2.º queda pendiente de pago: se paga y su cargo queda guardado
      await pagarCargoPendiente(ctx, token, r);
    }
    const cargos = await filas(ctx, 'SELECT monto, dias_restantes, dias_periodo FROM cargos WHERE empresa_id = $1', [empresaId]);
    assert.equal(cargos.length, 1, 'el 1.º ya estaba pagado; el 2.º genera cargo');
    const { dias_restantes: dr, dias_periodo: dp } = cargos[0];
    // Tarifa con la que pagó: adicional 30000 y mínimo 12000 (la vigente tiene 80000 y 1000)
    assert.equal(Number(cargos[0].monto), Math.max(12000, Math.round((30000 * dr) / dp)));
    assert.notEqual(Number(cargos[0].monto), Math.max(1000, Math.round((80000 * dr) / dp)));
  });
});

describe('webhook tras un cambio de tarifa', () => {
  let ctx: Contexto;
  let superadmin: string;
  // Lo que la pasarela dice haber cobrado (null = el monto guardado en la orden)
  let montoCobrado: number | null = null;
  const proveedor: ProveedorPago = {
    nombre: 'wompi',
    async crearPago(o) {
      return { url: `https://pasarela.test/pagar/${o.referencia}` };
    },
    async consultarPago({ referencia }) {
      const fila = (await ctx.pool.query('SELECT monto_centavos FROM ordenes_pago WHERE referencia = $1', [referencia])).rows[0];
      if (!fila) return null;
      return {
        estado: 'aprobada',
        referencia,
        montoCentavos: montoCobrado ?? Number(fila.monto_centavos),
        moneda: 'COP',
        idExterno: `tx-${referencia}`,
      };
    },
    async verificarEvento(cuerpo) {
      const referencia = (cuerpo as { referencia?: string })?.referencia;
      return referencia ? { referencia, idExterno: `tx-${referencia}` } : null;
    },
  };
  before(async () => {
    ctx = await iniciar({ entorno: { URL_PAGOS }, proveedorPago: proveedor });
    superadmin = await crearSuperadmin(ctx);
  });
  after(() => ctx.cerrar());

  test('rechaza el monto de la tarifa nueva para una orden vieja y activa solo con el monto guardado', async () => {
    const { token, empresaId } = await negocioNuevo(ctx);
    const orden = await crearOrden(ctx, token, { profesionales: 2, periodo: 'mensual' });
    assert.equal(orden.json.monto, 60000);
    assert.equal((await crearTarifa(ctx, superadmin, NUEVA)).estado, 201);

    // La pasarela dice que cobró el precio nuevo (40000 + 30000): no coincide con la orden → no se activa
    montoCobrado = 7000000;
    const r = await pedir(ctx, '/api/v1/pagos/webhook', { method: 'POST', body: { referencia: orden.json.referencia } });
    assert.equal(r.estado, 200);
    assert.equal((await filas(ctx, 'SELECT estado FROM ordenes_pago WHERE referencia = $1', [orden.json.referencia]))[0].estado, 'pendiente');
    assert.equal((await filas(ctx, 'SELECT estado_suscripcion FROM empresas WHERE id = $1', [empresaId]))[0].estado_suscripcion, 'trial');

    // Con el monto original sí se activa, con su precio y su tarifa
    montoCobrado = null;
    await pedir(ctx, '/api/v1/pagos/webhook', { method: 'POST', body: { referencia: orden.json.referencia } });
    assert.equal((await filas(ctx, 'SELECT estado FROM ordenes_pago WHERE referencia = $1', [orden.json.referencia]))[0].estado, 'aprobada');
    const [a] = await filas(ctx, 'SELECT precio, tarifa_id::text FROM activaciones_plan WHERE empresa_id = $1', [empresaId]);
    assert.equal(Number(a.precio), 60000);
    assert.equal(a.tarifa_id, (await filas(ctx, 'SELECT min(id)::text AS id FROM tarifas'))[0].id);
  });
});

describe('migración 039: tarifas', () => {
  test('amarra a la tarifa inicial solo las filas cuyo precio coincide con ella; no cambia nada más', async () => {
    const base = await crearBaseDePrueba({ hasta: '038' });
    try {
      await base.pool.query(
        `INSERT INTO activaciones_plan (empresa_id, empresa_codigo, empresa_nombre, plan_equipo, periodo, precio, fecha, origen, profesionales) VALUES
           ('emp_a', 'NEGA', 'Negocio A', 'equipo', 'mensual', 60000, '2026-10-01', 'panel', 2),
           ('emp_a', 'NEGA', 'Negocio A', 'equipo', 'anual', 648000, '2026-10-02', 'comando', 2),
           ('emp_b', 'NEGB', 'Negocio B', 'equipo', 'mensual', 50000, '2026-09-01', 'historico', 2),
           ('emp_b', 'NEGB', 'Negocio B', 'emprendedor', 'anual', 378001, '2026-09-02', 'historico', 1)`,
      );
      await base.pool.query(
        `INSERT INTO ordenes_pago (referencia, empresa_id, empresa_codigo, proveedor, profesionales, periodo, monto_centavos) VALUES
           ('AGD-1', 'emp_a', 'NEGA', 'simulado', 3, 'anual', 91800000),
           ('AGD-2', 'emp_a', 'NEGA', 'simulado', 1, 'mensual', 3000000)`,
      );
      const foto = async (tabla: string) =>
        (await base.pool.query<{ fila: Record<string, unknown> }>(`SELECT to_jsonb(t) AS fila FROM ${tabla} t ORDER BY id`)).rows.map(
          (r) => r.fila,
        );
      const antes = { activaciones: await foto('activaciones_plan'), ordenes: await foto('ordenes_pago') };

      await aplicarMigraciones(base.pool, { hasta: '039' });

      const [{ id: inicial }] = (await base.pool.query('SELECT min(id) AS id FROM tarifas')).rows;
      const despues = { activaciones: await foto('activaciones_plan'), ordenes: await foto('ordenes_pago') };
      assert.deepEqual(
        despues.activaciones.map((f) => f.tarifa_id),
        [inicial, inicial, null, null].map((v) => (v === null ? null : Number(v))),
      );
      assert.deepEqual(
        despues.ordenes.map((f) => f.tarifa_id),
        [Number(inicial), null],
      );
      const sinTarifa = (filas: Record<string, unknown>[]) =>
        filas.map((f) => Object.fromEntries(Object.entries(f).filter(([c]) => c !== 'tarifa_id')));
      assert.deepEqual(sinTarifa(despues.activaciones), antes.activaciones);
      assert.deepEqual(sinTarifa(despues.ordenes), antes.ordenes);

      // El tope de profesionales de una orden ahora es el de la base (50); el de la tarifa lo revisa el servicio
      await base.pool.query(
        "INSERT INTO ordenes_pago (referencia, empresa_id, proveedor, profesionales, periodo, monto_centavos) VALUES ('AGD-3', 'emp_a', 'simulado', 50, 'mensual', 100)",
      );
      await assert.rejects(
        base.pool.query(
          "INSERT INTO ordenes_pago (referencia, empresa_id, proveedor, profesionales, periodo, monto_centavos) VALUES ('AGD-4', 'emp_a', 'simulado', 51, 'mensual', 100)",
        ),
        { code: '23514' },
      );
      // Una tarifa que no cumple los CHECK no entra ni escribiendo directo en la base
      const tarifa = (valores: string) =>
        base.pool.query(
          `INSERT INTO tarifas (precio_primer_profesional, precio_adicional, descuento_anual, cargo_minimo, max_profesionales, vigente_desde, creada_por, motivo)
           VALUES (${valores}, now(), 'x@y.co', 'prueba')`,
        );
      for (const v of ['0, 1, 0.1, 1, 10', '1, 0, 0.1, 1, 10', '1, 1, 0.6, 1, 10', '1, 1, 0.1, 0, 10', '1, 1, 0.1, 1, 51', '1, 1, -0.1, 1, 10']) {
        await assert.rejects(tarifa(v), { code: '23514' }, v);
      }
    } finally {
      await base.destruir();
    }
  });
});
