import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { CODIGOS_RESERVADOS, MENSAJE_CODIGO_RESERVADO } from '../src/config/codigosReservados.js';
import { comisionPasarela, precioPara } from '../src/config/planes.js';
import { aplicarMigraciones } from '../src/db/migraciones.js';
import { crearBaseDePrueba, fechaEnDias } from './apoyo/baseDePrueba.js';
import { type Contexto, crearSuperadmin, iniciar, pedir, registrarEmpresa } from './apoyo/servidor.js';
import { TARIFA_INICIAL } from './apoyo/tarifaInicial.js';

const CORREO_SUPERADMIN = 'superadmin@plataforma.co';
let contadorCorreo = 0;
const negocioNuevo = async (ctx: Contexto, cambios: Record<string, unknown> = {}) => {
  const r = await registrarEmpresa(ctx, { correo: `reales${++contadorCorreo}@central.co`, ...cambios });
  assert.equal(r.estado, 201, r.texto);
  return { id: r.json.empresa.id as string, token: r.json.token as string };
};
const filas = async (ctx: Contexto, sql: string, params: unknown[] = []) => (await ctx.pool.query(sql, params)).rows;

describe('migración 038: pagos reales', () => {
  test('solo agrega columnas vacías: las activaciones que ya existían no cambian ni reciben método', async () => {
    const base = await crearBaseDePrueba({ hasta: '037' });
    try {
      await base.pool.query(
        `INSERT INTO activaciones_plan (empresa_id, empresa_codigo, empresa_nombre, plan_equipo, periodo, precio, fecha, origen, profesionales) VALUES
           ('emp_a', 'NEGA', 'Negocio A', 'equipo', 'mensual', 60000, '2026-10-01', 'panel', 2),
           ('emp_a', 'NEGA', 'Negocio A', 'equipo', 'anual', 648000, '2026-10-02', 'comando', 2),
           ('emp_b', 'NEGB', 'Negocio B', 'emprendedor', 'mensual', 35000, '2026-09-01', 'historico', 1),
           ('emp_b', 'NEGB', 'Negocio B', 'emprendedor', 'mensual', 35000, '2026-11-09', 'pasarela', 1),
           ('emp_b', 'NEGB', 'Negocio B', 'emprendedor', 'mensual', 35000, '2026-11-10', 'manual', 1)`,
      );
      const foto = async () =>
        (await base.pool.query<{ fila: Record<string, unknown> }>('SELECT to_jsonb(a) AS fila FROM activaciones_plan a ORDER BY id')).rows.map(
          (r) => r.fila,
        );
      const antes = await foto();

      // Solo la 038: la 039 (tarifas) sí amarra las filas a la tarifa inicial y tiene su propia prueba
      await aplicarMigraciones(base.pool, { hasta: '038' });

      const despues = await foto();
      assert.equal(despues.length, antes.length);
      const nuevas = ['metodo_pago', 'monto_cobrado', 'referencia_pago', 'registrado_por'];
      despues.forEach((fila, i) => {
        for (const columna of nuevas) assert.equal(fila[columna], null, `${columna} de la fila ${i}`);
        const sinNuevas = Object.fromEntries(Object.entries(fila).filter(([c]) => !nuevas.includes(c)));
        assert.deepEqual(sinNuevas, antes[i]);
      });

      // Los CHECK nuevos protegen los datos que se escriban de aquí en adelante
      const invalido = (sql: string) => assert.rejects(base.pool.query(sql), { code: '23514' }); // check_violation
      const fila = `INSERT INTO activaciones_plan (empresa_id, plan_equipo, periodo, precio, fecha, origen, metodo_pago, monto_cobrado)
                    VALUES ('emp_a', 'equipo', 'mensual', 60000, '2026-11-30', 'manual'`;
      await invalido(`${fila}, 'nequi', 1000)`);
      await invalido(`${fila}, 'cortesia', 1000)`);
      await invalido(`${fila}, 'transferencia', 0)`);
      await invalido(`${fila}, 'efectivo', NULL)`);
      await invalido(`${fila}, 'cortesia', NULL)`);
    } finally {
      await base.destruir();
    }
  });
});

describe('superadmin: activar plan con pago manual', () => {
  let ctx: Contexto;
  let token: string;
  before(async () => {
    ctx = await iniciar();
    token = await crearSuperadmin(ctx);
  });
  after(() => ctx.cerrar());

  const activar = (id: string, body: unknown) =>
    pedir(ctx, `/api/v1/superadmin/negocios/${id}/plan`, { method: 'POST', token, body });
  const ultimaActivacion = async (id: string) =>
    (
      await filas(
        ctx,
        `SELECT origen, metodo_pago, monto_cobrado::float AS monto_cobrado, referencia_pago, registrado_por, precio::float AS precio
         FROM activaciones_plan WHERE empresa_id = $1 ORDER BY id DESC LIMIT 1`,
        [id],
      )
    )[0];

  test('sin metodoPago (panel anterior) se comporta como siempre: origen panel y precio de lista', async () => {
    const { id } = await negocioNuevo(ctx);
    const r = await activar(id, { periodo: 'mensual' });
    assert.equal(r.estado, 200, r.texto);
    assert.equal(r.json.mensaje, 'Plan activado');
    const a = await ultimaActivacion(id);
    assert.equal(a.origen, 'panel');
    assert.equal(a.metodo_pago, null);
    assert.equal(a.monto_cobrado, null);
    assert.equal(a.referencia_pago, null);
    assert.equal(a.registrado_por, CORREO_SUPERADMIN);
    assert.equal(a.precio, precioPara(TARIFA_INICIAL, 1, 'mensual'));
  });

  test('cortesía: guarda monto 0 aunque llegue otro monto, origen manual', async () => {
    const { id } = await negocioNuevo(ctx);
    const r = await activar(id, { periodo: 'anual', metodoPago: 'cortesia', monto: 99999 });
    assert.equal(r.estado, 200, r.texto);
    const a = await ultimaActivacion(id);
    assert.equal(a.origen, 'manual');
    assert.equal(a.metodo_pago, 'cortesia');
    assert.equal(a.monto_cobrado, 0);
    assert.equal(a.registrado_por, CORREO_SUPERADMIN);
  });

  test('transferencia: guarda el monto y la referencia saneada; la actividad trae método, monto y referencia', async () => {
    const { id } = await negocioNuevo(ctx);
    const r = await activar(id, {
      periodo: 'mensual',
      metodoPago: 'Transferencia',
      monto: 30000.5,
      referenciaPago: '  Bancolombia\u0000\n  #123​45  ',
      motivo: 'Pagó por transferencia',
    });
    assert.equal(r.estado, 200, r.texto);
    const a = await ultimaActivacion(id);
    assert.equal(a.origen, 'manual');
    assert.equal(a.metodo_pago, 'transferencia');
    assert.equal(a.monto_cobrado, 30000.5);
    assert.equal(a.referencia_pago, 'Bancolombia #123 45');
    const [act] = await filas(
      ctx,
      `SELECT detalle, motivo FROM actividad_superadmin WHERE empresa_id = $1 AND accion = 'activar_plan' ORDER BY id DESC LIMIT 1`,
      [id],
    );
    assert.deepEqual(act.detalle.pago, { metodo: 'transferencia', monto: 30000.5, referencia: 'Bancolombia #123 45' });
    assert.equal(act.motivo, 'Pagó por transferencia');
  });

  test('efectivo con monto y sin referencia', async () => {
    const { id } = await negocioNuevo(ctx);
    assert.equal((await activar(id, { periodo: 'mensual', metodoPago: 'efectivo', monto: 35000, referenciaPago: '   ' })).estado, 200);
    const a = await ultimaActivacion(id);
    assert.equal(a.metodo_pago, 'efectivo');
    assert.equal(a.monto_cobrado, 35000);
    assert.equal(a.referencia_pago, null);
  });

  test('el monto llega al servicio redondeado a centavos', async () => {
    const { id } = await negocioNuevo(ctx);
    const r = await activar(id, { periodo: 'mensual', metodoPago: 'efectivo', monto: 1000.000000001 });
    assert.equal(r.estado, 200, r.texto);
    assert.equal((await ultimaActivacion(id)).monto_cobrado, 1000);
    const [act] = await filas(
      ctx,
      `SELECT detalle FROM actividad_superadmin WHERE empresa_id = $1 AND accion = 'activar_plan' ORDER BY id DESC LIMIT 1`,
      [id],
    );
    assert.equal(act.detalle.pago.monto, 1000);
  });

  test('rechaza datos inválidos sin activar nada', async () => {
    const { id } = await negocioNuevo(ctx);
    const casos: [unknown, RegExp][] = [
      [{ periodo: 'mensual', metodoPago: 'transferencia' }, /envía el monto cobrado en "monto" \(mayor que 0\)/],
      [{ periodo: 'mensual', metodoPago: 'efectivo', monto: 0 }, /mayor que 0/],
      [{ periodo: 'mensual', metodoPago: 'efectivo', monto: -5 }, /no puede ser negativo/],
      [{ periodo: 'mensual', metodoPago: 'efectivo', monto: '35000' }, /debe ser un número/],
      [{ periodo: 'mensual', metodoPago: 'efectivo', monto: 10.123 }, /máximo dos decimales/],
      // Positivo pero por debajo de un centavo: no es un monto cobrado
      [{ periodo: 'mensual', metodoPago: 'efectivo', monto: 0.000000001 }, /mayor que 0/],
      [{ periodo: 'mensual', metodoPago: 'wompi', monto: 35000 }, /se registran solos/],
      [{ periodo: 'mensual', metodoPago: 'nequi', monto: 35000 }, /"transferencia", "efectivo" o "cortesia"/],
      [{ periodo: 'mensual', monto: 35000 }, /Envía el método de pago en "metodoPago"/],
      [{ periodo: 'mensual', referenciaPago: 'abc' }, /Envía el método de pago en "metodoPago"/],
      [{ periodo: 'mensual', metodoPago: 'efectivo', monto: 1000, referenciaPago: 'x'.repeat(101) }, /máximo 100 caracteres/],
    ];
    for (const [cuerpo, mensaje] of casos) {
      const r = await activar(id, cuerpo);
      assert.equal(r.estado, 400, JSON.stringify(cuerpo));
      assert.match(r.json.error, mensaje, JSON.stringify(cuerpo));
    }
    assert.equal((await filas(ctx, 'SELECT 1 FROM activaciones_plan WHERE empresa_id = $1', [id])).length, 0);
  });
});

describe('superadmin: ingresos reales', () => {
  let ctx: Contexto;
  let token: string;
  before(async () => {
    ctx = await iniciar({ entorno: { URL_PAGOS: 'https://app.agendaya.test/pagos', PROVEEDOR_PAGO: 'simulado' } });
    token = await crearSuperadmin(ctx);
  });
  after(() => ctx.cerrar());

  test('suman pasarela, transferencia y efectivo; cortesías no; comisión solo a la pasarela; lo sin método va aparte', async () => {
    // Una sola fecha explícita para las activaciones y los cargos; se valida el mes y el año de esa fecha
    const fecha = (await filas(ctx, `SELECT to_char((now() AT TIME ZONE 'America/Bogota')::date, 'YYYY-MM-DD') AS f`))[0].f as string;
    const hoy = `'${fecha}'::date`;
    const fila = (origen: string, precio: number, metodo: string | null, monto: number | null) =>
      `('emp_a', 'NEGA', 'Negocio A', 'equipo', 'mensual', ${precio}, ${hoy}, '${origen}', 2, ${metodo ? `'${metodo}'` : 'NULL'}, ${monto ?? 'NULL'})`;
    await ctx.pool.query(
      `INSERT INTO activaciones_plan (empresa_id, empresa_codigo, empresa_nombre, plan_equipo, periodo, precio, fecha, origen, profesionales, metodo_pago, monto_cobrado)
       VALUES ${[
         fila('pasarela', 60000, null, null), // pasarela sin monto guardado: vale el precio pagado
         fila('pasarela', 60000, null, 58000), // con monto cobrado: vale lo cobrado
         fila('manual', 60000, 'transferencia', 50000),
         fila('manual', 60000, 'efectivo', 20000),
         fila('manual', 60000, 'cortesia', 0),
         fila('panel', 35000, null, null), // sin método: aparte
         fila('comando', 40000, null, null),
         fila('historico', 30000, null, null),
         fila('manual', 25000, null, null), // del flujo manual retirado: sin método
       ].join(', ')}`,
    );
    await ctx.pool.query(
      `INSERT INTO cargos (empresa_id, concepto, periodo, dias_restantes, dias_periodo, monto, estado, fecha, fecha_pago, pagado_por, pagado_en) VALUES
         ('emp_a', 'Profesional adicional', 'mensual', 10, 30, 12000, 'pagado', ${hoy}, ${hoy}, 'comando', now()),
         ('emp_a', 'Profesional adicional', 'mensual', 10, 30, 9000, 'pagado', ${hoy}, ${hoy}, 'activacion', now())`,
    );

    const r = await pedir(ctx, '/api/v1/superadmin/ingresos', { token });
    assert.equal(r.estado, 200, r.texto);
    const i = r.json;
    const pasarela = 60000 + 58000;
    const bruto = pasarela + 50000 + 20000;
    const comision = comisionPasarela(pasarela, 2);
    assert.equal(i.estimado, false);
    assert.equal(i.bruto, bruto);
    assert.equal(i.total, bruto);
    assert.equal(i.comisionPasarela, comision);
    assert.equal(i.neto, bruto - comision);
    assert.equal(i.activaciones, 4);
    assert.equal(i.cargosPagados, 0);
    assert.deepEqual(i.porMetodo, {
      pasarela: { monto: pasarela, cantidad: 2 },
      transferencia: { monto: 50000, cantidad: 1 },
      efectivo: { monto: 20000, cantidad: 1 },
      cortesia: { cantidad: 1 },
    });

    // El mes y el año de esa fecha traen lo mismo
    const mes = i.porMes.find((m: { mes: string }) => m.mes === fecha.slice(0, 7));
    assert.equal(mes.bruto, bruto);
    assert.equal(mes.comisionPasarela, comision);
    assert.equal(i.porAnio.find((a: { anio: number }) => a.anio === Number(fecha.slice(0, 4))).bruto, bruto);
    assert.equal(i.mejorMes.bruto, bruto);

    // Sin método: panel, comando, histórico, manual antiguo y el cargo del comando (el pagado con la activación no cuenta)
    assert.equal(i.sinClasificar.total, 35000 + 40000 + 30000 + 25000 + 12000);
    assert.equal(i.sinClasificar.activaciones, 4);
    assert.equal(i.sinClasificar.cargos, 1);
    assert.equal(i.sinClasificar.porMes.length, 12);
    assert.equal(i.sinClasificar.porMes.find((m: { mes: string }) => m.mes === mes.mes).total, i.sinClasificar.total);

    // Los campos de siempre siguen en la respuesta
    for (const campo of ['moneda', 'porMes', 'porAnio', 'mejorMes', 'mejorAnio', 'profesionales', 'ingresoPromedioPorNegocio', 'negociosPorProfesionales', 'mensualVsAnual', 'cargosProporcionalesDelMes', 'nota']) {
      assert.ok(campo in i, campo);
    }
  });

  test('un pago de la pasarela confirmado varias veces suma una sola vez (idempotencia intacta)', async () => {
    const antes = (await pedir(ctx, '/api/v1/superadmin/ingresos', { token })).json;
    const { token: admin } = await negocioNuevo(ctx);
    const orden = await pedir(ctx, '/api/v1/pagos/ordenes', { method: 'POST', token: admin, body: { profesionales: 2, periodo: 'mensual' } });
    assert.equal(orden.estado, 201, orden.texto);
    const pago = await fetch(`${ctx.url}${new URL(orden.json.urlPago).pathname}/aprobar`, { redirect: 'manual' });
    assert.equal(pago.status, 302);
    const confirmar = () => pedir(ctx, `/api/v1/pagos/ordenes/${orden.json.referencia}/confirmar`, { method: 'POST', token: admin });
    const respuestas = await Promise.all([confirmar(), confirmar(), confirmar()]);
    for (const r of respuestas) assert.equal(r.json.estado, 'aprobada');
    await confirmar();

    const despues = (await pedir(ctx, '/api/v1/superadmin/ingresos', { token })).json;
    assert.equal(despues.porMetodo.pasarela.cantidad, antes.porMetodo.pasarela.cantidad + 1);
    assert.equal(despues.porMetodo.pasarela.monto, antes.porMetodo.pasarela.monto + precioPara(TARIFA_INICIAL, 2, 'mensual'));
    assert.equal(despues.sinClasificar.total, antes.sinClasificar.total);
  });

  test('la proyección ingresoMensualEstimado de /estadisticas sigue marcada como estimada', async () => {
    const e = (await pedir(ctx, '/api/v1/superadmin/estadisticas', { token })).json;
    assert.equal(e.ingresoMensualEstimado.estimado, true);
  });
});

describe('superadmin: contacto y fin real de cada negocio', () => {
  let ctx: Contexto;
  let token: string;
  before(async () => {
    ctx = await iniciar();
    token = await crearSuperadmin(ctx);
  });
  after(() => ctx.cerrar());

  const detalle = async (id: string) => (await pedir(ctx, `/api/v1/superadmin/negocios/${id}`, { token })).json;
  const enLista = async (id: string, nombre: string) =>
    (await pedir(ctx, `/api/v1/superadmin/negocios?buscar=${encodeURIComponent(nombre)}`, { token })).json.datos.find(
      (n: { id: string }) => n.id === id,
    );

  test('el detalle trae el WhatsApp del negocio y su enlace; null si no tiene', async () => {
    const { id } = await negocioNuevo(ctx);
    assert.deepEqual((await detalle(id)).contacto, { whatsapp: null, whatsappUrl: null });
    await ctx.pool.query(`UPDATE empresas SET whatsapp_contacto = '+573001234567' WHERE id = $1`, [id]);
    assert.deepEqual((await detalle(id)).contacto, { whatsapp: '+573001234567', whatsappUrl: 'https://wa.me/573001234567' });
  });

  // Días desde hoy (zona del negocio) hasta "fin", leídos antes y después de la consulta: si pasa la medianoche en
  // medio, se acepta cualquiera de los dos
  const hoyServidor = async () => (await filas(ctx, `SELECT (now() AT TIME ZONE 'America/Bogota')::date::text AS f`))[0].f as string;
  const diasEntre = (desde: string, hasta: string) => Math.round((Date.parse(hasta) - Date.parse(desde)) / 86_400_000);
  const conTolerancia = async <T>(fin: string, consultar: () => Promise<T>) => {
    const antes = await hoyServidor();
    const resultado = await consultar();
    const despues = await hoyServidor();
    return { resultado, validos: [diasEntre(antes, fin), diasEntre(despues, fin)] };
  };

  test('negocio vencido: fechaFin es el fin real y diasDesdeFin es negativo; diasRestantes no cambia', async () => {
    const { id } = await negocioNuevo(ctx, { nombre: 'Barbería Vencida' });
    const fin = fechaEnDias(-5);
    // Plan vencido hace 5 días, con el estado guardado ya en "vencida" (sin "fin" para la regla de siempre)
    await ctx.pool.query(
      `UPDATE empresas SET estado_suscripcion = 'vencida', plan_suscripcion = 'mensual', fecha_pago = $2::date - 30, suscripcion_fin = $2::date
       WHERE id = $1`,
      [id, fin],
    );
    const { resultado: n, validos } = await conTolerancia(fin, () => enLista(id, 'Barbería Vencida'));
    assert.equal(n.estado, 'vencido');
    assert.equal(n.fechaFin, fin);
    assert.ok(validos.includes(n.diasDesdeFin), `${n.diasDesdeFin} en ${validos}`);
    assert.equal(n.diasRestantes, null);
    const { resultado: d, validos: validosD } = await conTolerancia(fin, () => detalle(id));
    assert.equal(d.fechaFin, fin);
    assert.ok(validosD.includes(d.diasDesdeFin), `${d.diasDesdeFin} en ${validosD}`);
    assert.equal(d.suscripcion.fechaFin, null);

    // Prueba vencida: el fin real sale de trial_ends_at
    const finPrueba = fechaEnDias(-3);
    await ctx.pool.query(
      `UPDATE empresas SET estado_suscripcion = 'trial', plan_suscripcion = NULL, suscripcion_fin = NULL,
              fecha_pago = NULL, trial_ends_at = ($2::date + time '12:00') AT TIME ZONE zona_horaria WHERE id = $1`,
      [id, finPrueba],
    );
    const { resultado: p, validos: validosP } = await conTolerancia(finPrueba, () => enLista(id, 'Barbería Vencida'));
    assert.equal(p.estado, 'vencido');
    assert.equal(p.fechaFin, finPrueba);
    assert.ok(validosP.includes(p.diasDesdeFin), `${p.diasDesdeFin} en ${validosP}`);
    assert.equal(p.diasRestantes, 0);
  });

  test('negocio en prueba: diasDesdeFin positivo e igual a diasRestantes', async () => {
    const { id } = await negocioNuevo(ctx, { nombre: 'Barbería En Prueba' });
    const n = await enLista(id, 'Barbería En Prueba');
    assert.equal(n.estado, 'prueba');
    assert.equal(n.diasDesdeFin, n.diasRestantes);
    assert.ok(n.diasDesdeFin > 0);
  });
});

describe('códigos reservados', () => {
  let ctx: Contexto;
  before(async () => {
    ctx = await iniciar();
  });
  after(() => ctx.cerrar());

  test('la lista solo tiene códigos con el formato válido (los demás ya se rechazan por formato)', () => {
    for (const codigo of CODIGOS_RESERVADOS) assert.match(codigo, /^[A-Z0-9]{1,10}$/, codigo);
    for (const codigo of ['LOGIN', 'REGISTRO', 'ADMIN', 'PANEL', 'SUPERADMIN', 'CLIENTE', 'AYUDA', 'PQRS', 'TERMINOS', 'API', 'PLANES', 'PAGAR', 'LEGALES']) {
      assert.ok(CODIGOS_RESERVADOS.has(codigo), codigo);
    }
  });

  test('el registro de empresa rechaza un código reservado sin distinguir mayúsculas', async () => {
    for (const codigo of ['login', 'Admin', 'PANEL']) {
      const r = await registrarEmpresa(ctx, { codigoAcceso: codigo, correo: `reservado.${codigo}@central.co` });
      assert.equal(r.estado, 400, codigo);
      assert.equal(r.json.error, MENSAJE_CODIGO_RESERVADO);
    }
    assert.equal((await filas(ctx, `SELECT 1 FROM empresas WHERE codigo_acceso IN ('LOGIN', 'ADMIN', 'PANEL')`)).length, 0);
  });

  test('codigo-disponible responde reservado', async () => {
    const r = await pedir(ctx, '/api/v1/empresas/codigo-disponible/ayuda');
    assert.deepEqual(r.json, { codigo: 'AYUDA', disponible: false, reservado: true });
    const libre = await pedir(ctx, '/api/v1/empresas/codigo-disponible/libre77');
    assert.deepEqual(libre.json, { codigo: 'LIBRE77', disponible: true, reservado: false });
  });

  test('Mi negocio rechaza cambiar a un código reservado, pero un negocio que ya lo tenía sigue editando', async () => {
    const { id, token } = await negocioNuevo(ctx);
    const cambiar = (body: unknown) => pedir(ctx, '/api/v1/admin/empresa', { method: 'PATCH', token, body });
    const r = await cambiar({ codigoAcceso: 'superadmin' });
    assert.equal(r.estado, 400);
    assert.equal(r.json.error, MENSAJE_CODIGO_RESERVADO);

    await ctx.pool.query(`UPDATE empresas SET codigo_acceso = 'PQRS' WHERE id = $1`, [id]);
    const mismo = await cambiar({ codigoAcceso: 'pqrs', nombre: 'Nombre nuevo' });
    assert.equal(mismo.estado, 200, mismo.texto);
    assert.equal(mismo.json.codigoAcceso, 'PQRS');
    assert.equal(mismo.json.nombre, 'Nombre nuevo');
    // Puede pasar a un código libre
    assert.equal((await cambiar({ codigoAcceso: 'LIBRE88' })).estado, 200);
  });
});
