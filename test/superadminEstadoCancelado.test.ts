import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { type Contexto, crearSuperadmin, iniciar, pedir, registrarEmpresa } from './apoyo/servidor.js';

// Superadmin: "cancelado" es un estado propio (cuenta eliminada con eliminarNegocio), distinto de "vencido" y de
// "suspendido". No cuenta como vencido, por vencer ni activo, aunque su fecha de fin sea futura.
describe('superadmin: estado cancelado', () => {
  let ctx: Contexto;
  let token: string;
  const ids: Record<string, string> = {};

  before(async () => {
    ctx = await iniciar();
    token = await crearSuperadmin(ctx);
    const crear = async (clave: string, codigo: string) => {
      const r = await registrarEmpresa(ctx, { correo: `${clave}@central.co`, usuario: `est.${clave}`, codigoAcceso: codigo });
      assert.equal(r.estado, 201, r.texto);
      ids[clave] = r.json.empresa.id as string;
    };
    await crear('prueba', 'ESTPRU');
    await crear('activa', 'ESTACT');
    await crear('canfut', 'ESTCANF');
    await crear('canpas', 'ESTCANP');
    await crear('cansusp', 'ESTCANS');
    await crear('vencida', 'ESTVEN');

    const sql = (texto: string, id: string) => ctx.pool.query(texto, [id]);
    // Activa con plan vigente
    await sql(`UPDATE empresas SET estado_suscripcion = 'activa', plan_suscripcion = 'mensual', fecha_pago = current_date,
                      suscripcion_fin = current_date + 20 WHERE id = $1`, ids.activa);
    // Cancelada con fecha de fin futura (cuenta eliminada en plena prueba) y con fecha ya pasada
    await sql(`UPDATE empresas SET estado_suscripcion = 'cancelada' WHERE id = $1`, ids.canfut);
    await sql(`UPDATE empresas SET estado_suscripcion = 'cancelada', trial_ends_at = now() - interval '10 days' WHERE id = $1`, ids.canpas);
    // Cancelada y además suspendida por el superadmin: manda "suspendido"
    await sql(`UPDATE empresas SET estado_suscripcion = 'cancelada', suspendida_en = now(), suspension_motivo = 'prueba' WHERE id = $1`, ids.cansusp);
    // Prueba terminada (vencida de verdad)
    await sql(`UPDATE empresas SET trial_ends_at = now() - interval '5 days' WHERE id = $1`, ids.vencida);
  });
  after(() => ctx.cerrar());

  const lista = async (consulta = '') => {
    const r = await pedir(ctx, `/api/v1/superadmin/negocios?limite=100${consulta}`, { token });
    assert.equal(r.estado, 200, r.texto);
    return r.json.datos as { id: string; estado: string; fechaFin: string | null; diasRestantes: number | null }[];
  };
  const estadoDe = (filas: { id: string; estado: string }[], clave: string) => filas.find((n) => n.id === ids[clave])?.estado;

  test('la lista y el detalle devuelven cada estado', async () => {
    const filas = await lista();
    assert.equal(estadoDe(filas, 'prueba'), 'prueba');
    assert.equal(estadoDe(filas, 'activa'), 'activo');
    assert.equal(estadoDe(filas, 'vencida'), 'vencido');
    assert.equal(estadoDe(filas, 'canfut'), 'cancelado');
    assert.equal(estadoDe(filas, 'canpas'), 'cancelado');
    assert.equal(estadoDe(filas, 'cansusp'), 'suspendido');

    for (const [clave, esperado] of [['canfut', 'cancelado'], ['canpas', 'cancelado'], ['cansusp', 'suspendido'], ['prueba', 'prueba']]) {
      const d = await pedir(ctx, `/api/v1/superadmin/negocios/${ids[clave]}`, { token });
      assert.equal(d.estado, 200, d.texto);
      assert.equal(d.json.estado, esperado, clave);
    }
  });

  test('un cancelado conserva su fechaFin (aunque sea futura)', async () => {
    const fila = (await lista()).find((n) => n.id === ids.canfut)!;
    assert.match(fila.fechaFin ?? '', /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(fila.estado, 'cancelado');
  });

  test('el filtro "cancelado" devuelve solo cancelados y "vencido" no los incluye', async () => {
    const cancelados = await lista('&estado=cancelado');
    assert.deepEqual(cancelados.map((n) => n.id).sort(), [ids.canfut, ids.canpas].sort());
    assert.ok(cancelados.every((n) => n.estado === 'cancelado'));

    const vencidos = await lista('&estado=vencido');
    assert.deepEqual(vencidos.map((n) => n.id), [ids.vencida]);

    const suspendidos = await lista('&estado=suspendido');
    assert.deepEqual(suspendidos.map((n) => n.id), [ids.cansusp]);

    // No aparece en "por_vencer" aunque su fecha sea cercana
    const porVencer = await lista('&estado=por_vencer');
    assert.ok(!porVencer.some((n) => n.id === ids.canfut || n.id === ids.canpas));
  });

  test('un estado inválido responde 400 y el mensaje incluye "cancelado"', async () => {
    const r = await pedir(ctx, '/api/v1/superadmin/negocios?estado=eliminado', { token });
    assert.equal(r.estado, 400);
    assert.match(r.json.error, /cancelado/);
  });

  test('resumen y estadísticas cuentan los cancelados aparte', async () => {
    // La base de pruebas trae negocios propios (activos): se descuentan para comparar solo los de este archivo
    const ajenos = (await lista()).filter((n) => !Object.values(ids).includes(n.id));
    assert.ok(ajenos.every((n) => n.estado === 'activo'));
    const resumen = (await pedir(ctx, '/api/v1/superadmin/resumen', { token })).json;
    assert.equal(resumen.cancelados, 2);
    assert.equal(resumen.vencidos, 1);
    assert.equal(resumen.suspendidos, 1);
    assert.equal(resumen.activos, 1 + ajenos.length);
    assert.equal(resumen.enPrueba, 1);
    assert.equal(resumen.totalNegocios, 6 + ajenos.length);
    assert.equal(resumen.enPrueba + resumen.activos + resumen.vencidos + resumen.suspendidos + resumen.cancelados, resumen.totalNegocios);

    const est = (await pedir(ctx, '/api/v1/superadmin/estadisticas', { token })).json;
    const porEstado = Object.fromEntries(est.negociosPorEstado.map((f: { estado: string; total: number }) => [f.estado, f.total]));
    assert.deepEqual(porEstado, { prueba: 1, activo: 1 + ajenos.length, vencido: 1, suspendido: 1, cancelado: 2 });
    // Ni "por vencer" ni los planes activos los cuentan
    const ventana = est.vencenEn7Dias.negocios.map((n: { id: string }) => n.id);
    assert.ok(!ventana.includes(ids.canfut) && !ventana.includes(ids.canpas));
    assert.equal(est.negociosPorPlan.reduce((s: number, p: { activos: number }) => s + p.activos, 0), 1 + ajenos.length);
  });
});
