import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { type Contexto, crearSuperadmin, iniciar, pedir, registrarEmpresa } from './apoyo/servidor.js';

// El país del negocio ("CO", "VE"…) viaja junto a la zona horaria en validar, actual y el panel del superadmin
describe('país del negocio en las respuestas', () => {
  let ctx: Contexto;
  let superadmin: string;
  let colombia: { token: string; id: string };
  let venezuela: { token: string; id: string };

  before(async () => {
    ctx = await iniciar();
    superadmin = await crearSuperadmin(ctx);
    const co = await registrarEmpresa(ctx, { correo: 'pais.co@central.co', usuario: 'pais.co', codigoAcceso: 'PAISCO' });
    assert.equal(co.estado, 201, co.texto);
    colombia = { token: co.json.token, id: co.json.empresa.id };
    const ve = await registrarEmpresa(ctx, {
      correo: 'pais.ve@central.co',
      usuario: 'pais.ve',
      codigoAcceso: 'PAISVE',
      pais: 'VE',
      departamento: 'Distrito Capital',
      ciudad: 'Caracas',
    });
    assert.equal(ve.estado, 201, ve.texto);
    venezuela = { token: ve.json.token, id: ve.json.empresa.id };
  });
  after(() => ctx.cerrar());

  test('/empresas/validar/:codigo trae el país y conserva la zona horaria', async () => {
    for (const [codigo, pais] of [['PAISCO', 'CO'], ['PAISVE', 'VE']]) {
      const r = await pedir(ctx, `/api/v1/empresas/validar/${codigo}`);
      assert.equal(r.estado, 200, r.texto);
      assert.equal(r.json.empresa.pais, pais);
      assert.equal(typeof r.json.empresa.zonaHoraria, 'string', 'la zona horaria sigue estando');
    }
  });

  test('/empresas/actual trae el país y conserva la zona horaria', async () => {
    for (const [negocio, pais] of [[colombia, 'CO'], [venezuela, 'VE']] as const) {
      const r = await pedir(ctx, '/api/v1/empresas/actual', { token: negocio.token });
      assert.equal(r.estado, 200, r.texto);
      assert.equal(r.json.empresa.pais, pais);
      assert.equal(typeof r.json.empresa.zonaHoraria, 'string');
    }
  });

  test('el superadmin ve el país en la lista y en el detalle del negocio', async () => {
    for (const [codigo, negocio, pais] of [['PAISCO', colombia, 'CO'], ['PAISVE', venezuela, 'VE']] as const) {
      const lista = await pedir(ctx, `/api/v1/superadmin/negocios?buscar=${codigo}`, { token: superadmin });
      assert.equal(lista.estado, 200, lista.texto);
      const fila = lista.json.datos.find((n: { id: string }) => n.id === negocio.id);
      assert.equal(fila.pais, pais);
      assert.equal(typeof fila.zonaHoraria, 'string');

      const detalle = await pedir(ctx, `/api/v1/superadmin/negocios/${negocio.id}`, { token: superadmin });
      assert.equal(detalle.estado, 200, detalle.texto);
      assert.equal(detalle.json.pais, pais);
      assert.equal(typeof detalle.json.zonaHoraria, 'string');
    }
  });
});
