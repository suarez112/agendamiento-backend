import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import bcrypt from 'bcryptjs';
import { iniciarRecordatorios } from '../src/modules/notificaciones/recordatorios.js';
import { actualizarUsoMensual, reconstruirUsoPasado } from '../src/modules/uso/uso.tarea.js';
import { fechaEnDias } from './apoyo/baseDePrueba.js';
import { type Contexto, crearSuperadmin, iniciar, iniciarSesion, pedir } from './apoyo/servidor.js';

// Instante de referencia: en Bogotá (UTC-5) todavía es 30 de noviembre; en Auckland (UTC+13) ya es 1 de diciembre
const AHORA = new Date('2026-12-01T03:00:00Z');
const TEL_CLIENTE = '3150000001';
const NOMBRE_CLIENTE = 'Cliente Secretisimo';

describe('uso mensual por negocio', () => {
  let ctx: Contexto;
  let token: string;

  const filas = async (empresa: string) =>
    (await ctx.pool.query(`SELECT *, to_char(mes, 'YYYY-MM') AS mes_txt FROM uso_mensual WHERE empresa_id = $1 ORDER BY uso_mensual.mes`, [empresa])).rows.map(
      (f) => ({ ...f, mes: f.mes_txt as string }),
    );
  const fila = async (empresa: string, mes: string) => (await filas(empresa)).find((f) => f.mes === mes);
  const totalFilas = async () => (await ctx.pool.query('SELECT count(*)::int AS n FROM uso_mensual')).rows[0].n as number;

  // Cada cita en su propia hora: un profesional no puede tener dos a la vez
  let horaSiguiente = 0;
  const cita = (id: string, empresa: string, barbero: string, servicio: string, creada: string, extra: { fecha?: string; estado?: string; completada?: string } = {}) =>
    ctx.pool.query(
      `INSERT INTO citas (id, empresa_id, barbero_id, servicio_id, cliente_id, fecha, hora_inicio, hora_fin, precio, estado, created_at, completada_en, porcentaje_ganancia)
       VALUES ($1, $2, $3, $4, $5, $6, $10::time, $10::time + interval '30 minutes', 20000, $7, $8, $9, CASE WHEN $7::varchar = 'COMPLETADA' THEN 50 END)`,
      [id, empresa, barbero, servicio, empresa === 'emp_a' ? 'cli_a1' : 'cli_c1', extra.fecha ?? '2026-10-01', extra.estado ?? 'CONFIRMADA', creada, extra.completada ?? null, `${String(8 + horaSiguiente++).padStart(2, '0')}:00`],
    );
  const delPanel = (citaId: string, empresa: string) =>
    ctx.pool.query(
      `INSERT INTO auditoria_autorizaciones (telefono, indicativo, empresa_id, cita_id, canal, version_politica, version_terminos, registrada_por_barbero_id)
       VALUES ($1, '57', $2, $3, 'registro_negocio', '1.1', '1.1', 'admin_a')`,
      [TEL_CLIENTE, empresa, citaId],
    );

  before(async () => {
    ctx = await iniciar();
    const q = (sql: string, p: unknown[] = []) => ctx.pool.query(sql, p);
    // emp_a (Bogotá): registrado en septiembre; emp_c (Auckland): registrado en septiembre
    await q(`UPDATE empresas SET created_at = '2026-09-10T15:00:00Z' WHERE id = 'emp_a'`);
    await q(`INSERT INTO empresas (id, nombre, codigo_acceso, zona_horaria, created_at, estado_suscripcion)
             VALUES ('emp_c', 'Negocio C', 'NEGC', 'Pacific/Auckland', '2026-09-20T00:00:00Z', 'activa')`);
    await q(`UPDATE barberos SET atiende_clientes = false WHERE id = 'admin_a'`);
    await q(`INSERT INTO barberos (id, empresa_id, nombre, usuario, password_hash, es_admin) VALUES ('barb_c', 'emp_c', 'Barbero C', 'barbero.c', 'x', false)`);
    await q(`INSERT INTO servicios (id, empresa_id, nombre, duracion_min, precio) VALUES ('serv_c', 'emp_c', 'Corte C', 30, 20000)`);
    await q(
      `INSERT INTO clientes (id, empresa_id, telefono, indicativo, nombre, total_citas, created_at) VALUES
         ('cli_a1', 'emp_a', '+57${TEL_CLIENTE}', '57', '${NOMBRE_CLIENTE}', 3, '2026-10-15T12:00:00Z'),
         ('cli_a2', 'emp_a', '+573150000002', '57', 'Otra Persona Privada', 0, '2026-11-20T12:00:00Z'),
         ('cli_c1', 'emp_c', '+64211234567', '64', 'Cliente de Nueva Zelanda', 2, '2026-11-30T10:00:00Z')`,
    );

    // emp_a, octubre: 3 citas creadas (una completada, una del panel); barb_a2 sin citas en los últimos 30 días
    await cita('a_oct1', 'emp_a', 'barb_a', 'serv_a', '2026-10-05T15:00:00Z', { fecha: fechaEnDias(-5), estado: 'COMPLETADA', completada: '2026-10-08T15:00:00Z' });
    await cita('a_oct2', 'emp_a', 'barb_a', 'serv_a', '2026-10-06T15:00:00Z');
    await cita('a_oct3', 'emp_a', 'barb_a2', 'serv_a', '2026-10-07T15:00:00Z', { fecha: fechaEnDias(-40) });
    await delPanel('a_oct2', 'emp_a');
    // emp_a, noviembre: una el día 3 y otra el 30 a las 20:00 de Bogotá (ya es diciembre en UTC y en Auckland)
    await cita('a_nov1', 'emp_a', 'barb_a', 'serv_a', '2026-11-03T15:00:00Z');
    await cita('a_nov2', 'emp_a', 'barb_a2', 'serv_a', '2026-12-01T01:00:00Z', { fecha: fechaEnDias(-50), estado: 'CANCELADA' });
    // emp_c: 10:00 UTC del 30 de noviembre = 23:00 del 30 en Auckland (noviembre); 20:00 UTC = 09:00 del 1 de diciembre
    await cita('c_nov', 'emp_c', 'barb_c', 'serv_c', '2026-11-30T10:00:00Z');
    await cita('c_dic', 'emp_c', 'barb_c', 'serv_c', '2026-11-30T20:00:00Z');

    token = await crearSuperadmin(ctx);
  });
  after(() => ctx.cerrar());

  test('reconstruye los meses pasados con cifras exactas y deja el equipo sin dato', async () => {
    const escritas = await reconstruirUsoPasado(ctx.pool, AHORA);
    assert.ok(escritas >= 5);

    // emp_a (Bogotá, hoy es 30 de noviembre): septiembre, octubre. Noviembre aún no es un mes pasado.
    assert.deepEqual((await filas('emp_a')).map((f) => f.mes), ['2026-09', '2026-10']);
    const oct = await fila('emp_a', '2026-10');
    assert.deepEqual(
      [oct.citas_creadas, oct.citas_panel, oct.citas_cliente, oct.citas_completadas, oct.clientes_nuevos],
      [3, 1, 2, 1, 1],
    );
    assert.deepEqual([oct.admins, oct.empleados, oct.profesionales_cobrados, oct.equipo_medido_en], [null, null, null, null]);
    const sep = await fila('emp_a', '2026-09');
    assert.deepEqual([sep.citas_creadas, sep.clientes_nuevos], [0, 0]);

    // emp_c (Auckland, ya es diciembre): hasta noviembre. La cita de las 23:00 del 30 cuenta en noviembre.
    assert.deepEqual((await filas('emp_c')).map((f) => f.mes), ['2026-09', '2026-10', '2026-11']);
    const nov = await fila('emp_c', '2026-11');
    assert.deepEqual([nov.citas_creadas, nov.clientes_nuevos], [1, 1]);
  });

  test('la tarea diaria rellena el mes en curso de cada negocio según su zona horaria', async () => {
    assert.equal(await actualizarUsoMensual(ctx.pool, { ahora: AHORA }), true);

    // emp_a sigue en noviembre: cuenta la cita de las 20:00 del día 30 aunque en UTC ya sea diciembre
    const nov = await fila('emp_a', '2026-11');
    assert.deepEqual([nov.citas_creadas, nov.citas_panel, nov.citas_cliente, nov.citas_completadas, nov.clientes_nuevos], [2, 0, 2, 0, 1]);
    // Equipo de hoy: 1 administrador (admin_a), 2 empleados, 2 profesionales cobrados (admin_a no atiende)
    assert.deepEqual([nov.admins, nov.empleados, nov.profesionales_cobrados], [1, 2, 2]);
    assert.ok(nov.equipo_medido_en);
    assert.equal(await fila('emp_a', '2026-12'), undefined);

    // emp_c ya está en diciembre: la cita de las 09:00 del día 1 cuenta en diciembre, no en noviembre
    const dic = await fila('emp_c', '2026-12');
    assert.deepEqual([dic.citas_creadas, dic.clientes_nuevos, dic.admins, dic.empleados, dic.profesionales_cobrados], [1, 0, 0, 1, 1]);
    assert.equal((await fila('emp_c', '2026-11')).citas_creadas, 1);

    // El mes anterior no pierde el equipo que no se mide (octubre sigue sin dato) ni las citas
    assert.equal((await fila('emp_a', '2026-10')).citas_creadas, 3);
    assert.equal((await fila('emp_a', '2026-10')).admins, null);
  });

  test('repetir la tarea o la reconstrucción no duplica filas ni cambia las cifras', async () => {
    const antes = await totalFilas();
    const noviembre = await fila('emp_a', '2026-11');

    // Sin forzar, una vez al día: la segunda vuelta de 15 minutos no hace nada
    assert.equal(await actualizarUsoMensual(ctx.pool, { ahora: new Date(AHORA.getTime() + 15 * 60_000) }), false);
    // Forzada y repetida: mismas filas y mismas cifras
    assert.equal(await actualizarUsoMensual(ctx.pool, { ahora: AHORA, forzar: true }), true);
    await actualizarUsoMensual(ctx.pool, { ahora: AHORA, forzar: true });
    await reconstruirUsoPasado(ctx.pool, AHORA);

    assert.equal(await totalFilas(), antes);
    const despues = await fila('emp_a', '2026-11');
    for (const campo of ['citas_creadas', 'citas_panel', 'citas_cliente', 'citas_completadas', 'clientes_nuevos', 'admins', 'empleados', 'profesionales_cobrados']) {
      assert.equal(despues[campo], noviembre[campo], campo);
    }
    // Al día siguiente (más de 20 horas después) vuelve a correr
    assert.equal(await actualizarUsoMensual(ctx.pool, { ahora: new Date(AHORA.getTime() + 24 * 3_600_000) }), true);
  });

  test('la tarea programada llama al uso mensual sin que un fallo afecte a los recordatorios', async () => {
    let llamadas = 0;
    const cero = async () => 0;
    const servicio = { enviarRecordatorios: cero, enviarAvisosPrueba: cero, borrarDispositivosVencidos: cero };
    const detener = iniciarRecordatorios(servicio, 3_600_000, async () => {
      llamadas++;
      throw new Error('falla a propósito');
    });
    try {
      await new Promise((r) => setTimeout(r, 200));
    } finally {
      detener();
    }
    assert.equal(llamadas, 1);
  });

  test('registra el último acceso al iniciar sesión, como máximo una vez cada pocas horas y sin más datos', async () => {
    const leer = async () => (await ctx.pool.query(`SELECT ultimo_acceso_en AS t FROM barberos WHERE id = 'barb_a'`)).rows[0].t as Date | null;
    assert.equal(await leer(), null);
    await iniciarSesion(ctx, 'barbero.a', 'clave-a');
    const primero = await leer();
    assert.ok(primero);
    // Otro inicio de sesión enseguida no escribe de nuevo
    await iniciarSesion(ctx, 'barbero.a', 'clave-a');
    assert.deepEqual(await leer(), primero);
    // Pasadas más de 6 horas sí se actualiza
    await ctx.pool.query(`UPDATE barberos SET ultimo_acceso_en = now() - interval '7 hours' WHERE id = 'barb_a'`);
    await iniciarSesion(ctx, 'barbero.a', 'clave-a');
    assert.ok(((await leer()) as Date).getTime() > Date.now() - 60_000);
    // Una contraseña errónea no cuenta como acceso
    await ctx.pool.query(`UPDATE barberos SET ultimo_acceso_en = NULL WHERE id = 'barb_a2'`);
    const mal = await pedir(ctx, '/api/v1/auth/login', { method: 'POST', body: { usuario: 'barbero.a2', clave: 'incorrecta' } });
    assert.equal(mal.estado, 401);
    assert.equal((await ctx.pool.query(`SELECT ultimo_acceso_en AS t FROM barberos WHERE id = 'barb_a2'`)).rows[0].t, null);
    // Solo se guarda el instante: no hay columnas de IP ni de agente en lo que se agregó
    const columnas = await ctx.pool.query(
      `SELECT column_name FROM information_schema.columns WHERE table_name = 'uso_mensual' AND (column_name ~ '(^|_)(ip|agente|usuario)(_|$)')`,
    );
    assert.equal(columnas.rowCount, 0);
  });

  test('cuenta de cliente y de administración también guardan su último acceso (login único)', async () => {
    await ctx.pool.query(
      `INSERT INTO usuarios (correo, usuario, password_hash, rol, empresa_id) VALUES ('cuenta.c@negocio.co', 'cuenta.c', $1, 'admin', 'emp_c')`,
      [await bcrypt.hash('Clave-cuenta-1!', 4)],
    );
    const r = await pedir(ctx, '/api/v1/login', { method: 'POST', body: { usuario: 'cuenta.c', clave: 'Clave-cuenta-1!' } });
    assert.equal(r.estado, 200, r.texto);
    assert.ok((await ctx.pool.query(`SELECT ultimo_acceso_en AS t FROM usuarios WHERE usuario = 'cuenta.c'`)).rows[0].t);
  });

  describe('endpoints del superadmin', () => {
    const uso = (query = '') => pedir(ctx, `/api/v1/superadmin/uso${query}`, { token });
    const nivelDeA = async () => (await ctx.pool.query(`SELECT plan_equipo FROM empresas WHERE id = 'emp_a'`)).rows[0].plan_equipo as string;

    test('lista el uso de un mes con cifras exactas, citas por profesional y profesionales sin citas', async () => {
      const r = await uso('?mes=2026-11');
      assert.equal(r.estado, 200, r.texto);
      assert.equal(r.json.mes, '2026-11');
      const a = r.json.datos.find((d: any) => d.negocio.id === 'emp_a');
      assert.equal(a.citasCreadas, 2);
      assert.equal(a.citasCliente, 2);
      assert.equal(a.clientesNuevos, 1);
      assert.deepEqual([a.admins, a.empleados, a.profesionalesCobrados], [1, 2, 2]);
      assert.deepEqual(a.porProfesional.map((p: any) => [p.barberoId, p.citas]).sort(), [['barb_a', 1], ['barb_a2', 1]]);
      // barb_a tiene una cita (sin cancelar) de hace 5 días; barb_a2 solo una cancelada y otra de hace 40 días
      assert.equal(a.profesionalesCobradosSinCitas30d, 1);
      assert.ok(a.ultimoAcceso, 'trae el último acceso del negocio');
      assert.equal(a.zonaHoraria, 'America/Bogota');
      assert.equal(a.negocio.nivel.id, await nivelDeA());
      assert.ok(a.negocio.nivel.nombre);
    });

    test('sin "mes" usa el mes en curso y responde vacío si aún no hay filas', async () => {
      const r = await uso();
      assert.equal(r.estado, 200, r.texto);
      assert.match(r.json.mes, /^\d{4}-\d{2}$/);
      assert.ok(Array.isArray(r.json.datos));
    });

    test('filtra por nivel y estado, ordena y pagina', async () => {
      const nivel = await nivelDeA();
      const otro = ['emprendedor', 'equipo', 'pro'].find((n) => n !== nivel)!;
      const ids = (r: any) => r.json.datos.map((d: any) => d.negocio.id);
      assert.ok(ids(await uso(`?mes=2026-11&nivel=${nivel}`)).includes('emp_a'));
      assert.deepEqual(ids(await uso(`?mes=2026-11&nivel=${otro}&estado=cancelado`)), []);

      // emp_b (sin citas) también tiene fila de noviembre: la foto del equipo se toma para todos los negocios
      assert.deepEqual(ids(await uso('?mes=2026-11&orden=citas')), ['emp_a', 'emp_c', 'emp_b']);
      assert.deepEqual(ids(await uso('?mes=2026-11&orden=nombre')), ['emp_a', 'emp_b', 'emp_c']);
      const pag2 = await uso('?mes=2026-11&orden=citas&limite=1&pagina=2');
      assert.equal(pag2.json.total, 3);
      assert.deepEqual(ids(pag2), ['emp_c']);
    });

    test('rechaza filtros inválidos con 400', async () => {
      for (const q of ['?mes=2026-13', '?mes=noviembre', '?nivel=oro', '?estado=raro', '?orden=drop', '?pagina=0']) {
        const r = await uso(q);
        assert.equal(r.estado, 400, `${q}: ${r.texto}`);
        assert.ok(r.json.error);
      }
    });

    test('serie mensual de un negocio: equipo sin dato en los meses reconstruidos y citas por profesional por mes', async () => {
      const r = await pedir(ctx, '/api/v1/superadmin/uso/emp_a?desde=2026-09&hasta=2026-11', { token });
      assert.equal(r.estado, 200, r.texto);
      assert.deepEqual(r.json.serie.map((s: any) => s.mes), ['2026-09', '2026-10', '2026-11']);
      const [sep, oct, nov] = r.json.serie;
      assert.deepEqual([sep.citasCreadas, sep.profesionalesCobrados], [0, null]);
      assert.deepEqual([oct.citasCreadas, oct.citasPanel, oct.citasCliente, oct.citasCompletadas, oct.clientesNuevos], [3, 1, 2, 1, 1]);
      assert.deepEqual(oct.porProfesional.map((p: any) => [p.barberoId, p.citas]).sort(), [['barb_a', 2], ['barb_a2', 1]]);
      assert.equal(oct.admins, null);
      assert.deepEqual([nov.admins, nov.empleados, nov.profesionalesCobrados], [1, 2, 2]);
      assert.equal(r.json.profesionalesCobradosSinCitas30d, 1);
      assert.equal(r.json.zonaHoraria, 'America/Bogota');
    });

    test('serie sin fechas: 12 meses hasta el mes en curso; valida el rango y el negocio', async () => {
      const r = await pedir(ctx, '/api/v1/superadmin/uso/emp_a', { token });
      assert.equal(r.estado, 200, r.texto);
      assert.equal(r.json.desde < r.json.hasta, true);
      for (const q of ['?desde=2026-11&hasta=2026-09', '?desde=2020-01&hasta=2026-11', '?desde=hoy']) {
        const mala = await pedir(ctx, `/api/v1/superadmin/uso/emp_a${q}`, { token });
        assert.equal(mala.estado, 400, `${q}: ${mala.texto}`);
      }
      assert.equal((await pedir(ctx, '/api/v1/superadmin/uso/no_existe', { token })).estado, 404);
    });

    test('ninguna respuesta trae nombres ni teléfonos de clientes', async () => {
      const respuestas = [
        await uso('?mes=2026-10'),
        await uso('?mes=2026-11'),
        await uso('?mes=2026-12'),
        await pedir(ctx, '/api/v1/superadmin/uso/emp_a?desde=2026-09&hasta=2026-12', { token }),
        await pedir(ctx, '/api/v1/superadmin/uso/emp_c', { token }),
        await pedir(ctx, '/api/v1/superadmin/actividad?accion=consultar_uso', { token }),
      ];
      for (const r of respuestas) {
        assert.equal(r.estado, 200, r.texto);
        const filtra = /Secretisimo|Otra Persona|Nueva Zelanda/.test(r.texto) || r.texto.replace(/\D/g, '').includes(TEL_CLIENTE) || r.texto.includes('3150000002') || r.texto.includes('64211234567');
        assert.equal(filtra, false, r.texto.slice(0, 300));
      }
    });

    test('solo el superadmin puede llamar: sin sesión, con sesión del personal o de cliente responde 401', async () => {
      const personal = await iniciarSesion(ctx, 'admin.a', '1234');
      for (const ruta of ['/api/v1/superadmin/uso', '/api/v1/superadmin/uso/emp_a']) {
        assert.equal((await pedir(ctx, ruta)).estado, 401, ruta);
        assert.equal((await pedir(ctx, ruta, { token: personal })).estado, 401, ruta);
        assert.equal((await pedir(ctx, ruta, { token: 'token-falso' })).estado, 401, ruta);
      }
    });

    test('cada consulta queda en la actividad del superadmin, con los filtros y sin datos de clientes', async () => {
      await uso('?mes=2026-11&orden=nombre');
      await pedir(ctx, '/api/v1/superadmin/uso/emp_a?desde=2026-10&hasta=2026-11', { token });
      const r = await pedir(ctx, '/api/v1/superadmin/actividad?accion=consultar_uso', { token });
      assert.equal(r.estado, 200, r.texto);
      const lista = r.json.datos.find((d: any) => d.detalle.orden === 'nombre');
      assert.equal(lista.detalle.mes, '2026-11');
      assert.equal(lista.superadmin, 'superadmin@plataforma.co');
      const detalle = r.json.datos.find((d: any) => d.negocio?.id === 'emp_a' && d.detalle.desde === '2026-10');
      assert.ok(detalle);
    });
  });
});
