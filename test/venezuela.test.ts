import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { hoyEn, sumarDiasAFecha } from '../src/shared/zonaHoraria.js';
import { indicativoDePais, normalizarTelefonoDeNegocio, TELEFONO_INVALIDO } from '../src/shared/telefonos.js';
import { type Contexto, iniciar, pedir, registrarCliente, registrarEmpresa, CLAVE_CLIENTE } from './apoyo/servidor.js';

const CARACAS = 'America/Caracas';

describe('indicativo según el país del negocio (cálculo)', () => {
  test('sale del país: CO → 57, VE → 58; sin país o desconocido, 57', () => {
    assert.equal(indicativoDePais('CO'), '57');
    assert.equal(indicativoDePais('VE'), '58');
    assert.equal(indicativoDePais('ve'), '58');
    assert.equal(indicativoDePais('XX'), '57');
    assert.equal(indicativoDePais(null), '57');
  });

  test('un número venezolano sin "+" queda en E.164, también con el 0 inicial', () => {
    for (const escrito of ['4141234567', '0414 123 4567', '584141234567']) {
      assert.deepEqual(normalizarTelefonoDeNegocio(escrito, undefined, 'VE'), { telefono: '+584141234567', indicativo: '58' }, escrito);
    }
  });

  test('un número con "+" o con indicativo enviado no cambia por el país del negocio', () => {
    assert.deepEqual(normalizarTelefonoDeNegocio('+57 300 123 4567', undefined, 'VE'), { telefono: '+573001234567', indicativo: '57' });
    assert.deepEqual(normalizarTelefonoDeNegocio('3001234567', '57', 'VE'), { telefono: '+573001234567', indicativo: '57' });
    assert.equal(normalizarTelefonoDeNegocio('3001234567', undefined, 'VE'), null, 'un celular colombiano sin "+" no es venezolano');
  });

  test('el mensaje de teléfono inválido es neutro', () => {
    assert.equal(TELEFONO_INVALIDO, 'Número de teléfono no válido');
  });
});

describe('negocio de Venezuela (API)', () => {
  let ctx: Contexto;
  type Negocio = { token: string; id: string; barberoId: string; servicioId: string };
  let caracas: Negocio;
  let bogota: Negocio;

  const abiertoTodosLosDias = [0, 1, 2, 3, 4, 5, 6].map((dia) => ({ dia, abierto: true, apertura: '08:00', cierre: '19:00' }));
  const crearNegocio = async (n: number, cambios: Record<string, unknown>): Promise<Negocio> => {
    const r = await registrarEmpresa(ctx, { correo: `ve${n}@central.co`, horario: abiertoTodosLosDias, ...cambios });
    assert.equal(r.estado, 201, r.texto);
    const token = r.json.token;
    const servicio = await pedir(ctx, '/api/v1/servicios', { method: 'POST', token, body: { nombre: 'Corte', duracionMin: 30, precio: 20000 } });
    const profesional = await pedir(ctx, '/api/v1/equipo', {
      method: 'POST',
      token,
      body: { nombre: 'Profesional', usuario: `profesional.ve${n}`, clave: 'Clave-segura-1' },
    });
    assert.deepEqual([servicio.estado, profesional.estado], [201, 201]);
    return { token, id: r.json.empresa.id, barberoId: profesional.json.id, servicioId: servicio.json.id };
  };
  const reservar = (negocio: Negocio, hora: string, telefono: string, extra: Record<string, unknown> = {}, token?: string) =>
    pedir(ctx, '/api/v1/citas', {
      method: 'POST',
      token,
      body: {
        empresaId: negocio.id,
        barberoId: negocio.barberoId,
        servicioId: negocio.servicioId,
        fecha: sumarDiasAFecha(hoyEn(negocio === caracas ? CARACAS : 'America/Bogota'), 2),
        hora,
        nombre: 'Cliente',
        telefono,
        aceptaPoliticaDatos: true,
        aceptaTerminos: true,
        ...extra,
      },
    });

  before(async () => {
    ctx = await iniciar();
    caracas = await crearNegocio(1, {
      pais: 've',
      departamento: 'Distrito Capital',
      ciudad: 'Caracas',
      whatsappContacto: '0414 123 4567',
    });
    bogota = await crearNegocio(2, { whatsappContacto: '300 123 4567' });
    const { rows } = await ctx.pool.query('SELECT whatsapp_contacto FROM empresas WHERE id = $1', [bogota.id]);
    assert.equal(rows[0].whatsapp_contacto, '+573001234567', 'registro en Colombia sin "+": +57 como siempre');
  });
  after(() => ctx.cerrar());

  test('registro con país VE: ubicación como texto libre, zona America/Caracas y WhatsApp con +58', async () => {
    const { rows } = await ctx.pool.query(
      'SELECT pais, zona_horaria, departamento, ciudad, whatsapp_contacto FROM empresas WHERE id = $1',
      [caracas.id],
    );
    assert.deepEqual(rows[0], {
      pais: 'VE',
      zona_horaria: CARACAS,
      departamento: 'Distrito Capital',
      ciudad: 'Caracas',
      whatsapp_contacto: '+584141234567',
    });
    const perfil = await pedir(ctx, '/api/v1/admin/empresa', { token: caracas.token });
    assert.equal(perfil.estado, 200, perfil.texto);
    assert.equal(perfil.json.whatsappUrl, 'https://wa.me/584141234567');
    const suscripcion = await pedir(ctx, '/api/v1/admin/empresa/suscripcion', { token: caracas.token });
    assert.equal(suscripcion.json.zonaHoraria, CARACAS);
  });

  test('registro con país VE: un WhatsApp inválido responde 400 con el mensaje neutro', async () => {
    const r = await registrarEmpresa(ctx, { correo: 've9@central.co', pais: 'VE', departamento: 'Zulia', ciudad: 'Maracaibo', whatsappContacto: '12' });
    assert.equal(r.estado, 400, r.texto);
    assert.deepEqual(r.json, { error: TELEFONO_INVALIDO });
  });

  test('Mi negocio: un WhatsApp sin "+" usa el indicativo del país guardado (VE → 58, CO → 57)', async () => {
    const ve = await pedir(ctx, '/api/v1/admin/empresa', { method: 'PATCH', token: caracas.token, body: { whatsappContacto: '412 765 4321' } });
    assert.equal(ve.estado, 200, ve.texto);
    assert.equal(ve.json.whatsappContacto, '+584127654321');
    const co = await pedir(ctx, '/api/v1/admin/empresa', { method: 'PATCH', token: bogota.token, body: { whatsappContacto: '310 000 0099' } });
    assert.equal(co.estado, 200, co.texto);
    assert.equal(co.json.whatsappContacto, '+573100000099');
    // Con "+" o con indicativo enviado manda el número escrito
    const conMas = await pedir(ctx, '/api/v1/admin/empresa', { method: 'PATCH', token: caracas.token, body: { whatsappContacto: '+57 300 123 4567' } });
    assert.equal(conMas.json.whatsappContacto, '+573001234567');
    const conIndicativo = await pedir(ctx, '/api/v1/admin/empresa', {
      method: 'PATCH',
      token: caracas.token,
      body: { whatsappContacto: '3001234567', indicativoWhatsapp: '57' },
    });
    assert.equal(conIndicativo.json.whatsappContacto, '+573001234567');
    // Inválido: 400 neutro y no cambia nada
    const malo = await pedir(ctx, '/api/v1/admin/empresa', { method: 'PATCH', token: caracas.token, body: { whatsappContacto: '3001234567' } });
    assert.equal(malo.estado, 400, malo.texto);
    assert.deepEqual(malo.json, { error: TELEFONO_INVALIDO });
    const malIndicativo = await pedir(ctx, '/api/v1/admin/empresa', {
      method: 'PATCH',
      token: caracas.token,
      body: { whatsappContacto: '4141234567', indicativoWhatsapp: '12345' },
    });
    assert.equal(malIndicativo.estado, 400, malIndicativo.texto);
    const { rows } = await ctx.pool.query('SELECT whatsapp_contacto FROM empresas WHERE id = $1', [caracas.id]);
    assert.equal(rows[0].whatsapp_contacto, '+573001234567');
    // Quitarlo sigue funcionando
    const quitar = await pedir(ctx, '/api/v1/admin/empresa', { method: 'PATCH', token: caracas.token, body: { whatsappContacto: null } });
    assert.equal(quitar.json.whatsappContacto, null);
  });

  test('reserva de invitado en VE con teléfono sin "+": se guarda con +58', async () => {
    const r = await reservar(caracas, '09:00 AM', '0414-555-0101');
    assert.equal(r.estado, 201, r.texto);
    assert.equal(r.json.cita.telefono, '+584145550101');
    assert.equal(r.json.cita.indicativo, '58');
    const { rows } = await ctx.pool.query('SELECT telefono, indicativo FROM clientes WHERE empresa_id = $1', [caracas.id]);
    assert.deepEqual(rows, [{ telefono: '+584145550101', indicativo: '58' }]);
  });

  test('reserva en VE: con "+" o con indicativo enviado manda el número escrito; inválido responde 400 neutro', async () => {
    const conMas = await reservar(caracas, '10:00 AM', '+57 310 000 0001');
    assert.equal(conMas.estado, 201, conMas.texto);
    assert.equal(conMas.json.cita.telefono, '+573100000001');
    const conIndicativo = await reservar(caracas, '11:00 AM', '3100000002', { indicativo: '57' });
    assert.equal(conIndicativo.estado, 201, conIndicativo.texto);
    assert.equal(conIndicativo.json.cita.telefono, '+573100000002');
    const malo = await reservar(caracas, '12:00 PM', '3100000003');
    assert.equal(malo.estado, 400, malo.texto);
    assert.deepEqual(malo.json, { error: TELEFONO_INVALIDO });
  });

  test('Colombia sigue igual: un teléfono sin "+" ni indicativo se guarda con +57', async () => {
    const r = await reservar(bogota, '09:00 AM', '300 777 0000');
    assert.equal(r.estado, 201, r.texto);
    assert.equal(r.json.cita.telefono, '+573007770000');
    assert.equal(r.json.cita.indicativo, '57');
    const { rows } = await ctx.pool.query('SELECT whatsapp_contacto, pais, zona_horaria FROM empresas WHERE id = $1', [bogota.id]);
    assert.deepEqual(rows[0], { whatsapp_contacto: '+573100000099', pais: 'CO', zona_horaria: 'America/Bogota' });
  });

  test('cita desde el panel en VE con teléfono sin "+": se guarda con +58', async () => {
    const fecha = sumarDiasAFecha(hoyEn(CARACAS), 3);
    const r = await pedir(ctx, '/api/v1/citas/panel', {
      method: 'POST',
      token: caracas.token,
      body: {
        barberoId: caracas.barberoId,
        servicioId: caracas.servicioId,
        fecha,
        hora: '09:00 AM',
        nombre: 'Cliente Panel',
        telefono: '0424 555 0202',
        autorizacion_registrada_por_negocio: true,
      },
    });
    assert.equal(r.estado, 201, r.texto);
    assert.equal(r.json.cita.telefono, '+584245550202');
    assert.equal(r.json.cita.indicativo, '58');
    const malo = await pedir(ctx, '/api/v1/citas/panel', {
      method: 'POST',
      token: caracas.token,
      body: {
        barberoId: caracas.barberoId,
        servicioId: caracas.servicioId,
        fecha,
        hora: '10:00 AM',
        nombre: 'Cliente Panel',
        telefono: '12',
        autorizacion_registrada_por_negocio: true,
      },
    });
    assert.equal(malo.estado, 400, malo.texto);
    assert.deepEqual(malo.json, { error: TELEFONO_INVALIDO });
  });

  test('sin negocio de contexto (cuenta de cliente) sigue usando 57', async () => {
    const r = await registrarCliente(ctx, 've.cliente@correo.com', CLAVE_CLIENTE, { telefono: '3100000555' });
    assert.equal(r.estado, 201, r.texto);
    assert.equal(r.json.usuario.telefono, '+573100000555');
    assert.equal(r.json.usuario.indicativo, '57');
    // Con su sesión, la reserva en un negocio de VE usa el teléfono de la cuenta, tal cual
    const cita = await reservar(caracas, '01:00 PM', 'ignorado', {}, r.json.token);
    assert.equal(cita.estado, 400, 'un teléfono inválido en el cuerpo se rechaza aunque se use el de la cuenta, como antes');
    const ok = await reservar(caracas, '01:00 PM', '4141112233', {}, r.json.token);
    assert.equal(ok.estado, 201, ok.texto);
    assert.equal(ok.json.cita.telefono, '+573100000555');
    assert.equal(ok.json.cita.indicativo, '57');
  });

  test('GET /ubicaciones: igual para Colombia y [] para otro país', async () => {
    const todas = await pedir(ctx, '/api/v1/ubicaciones');
    const co = await pedir(ctx, '/api/v1/ubicaciones?pais=co');
    assert.equal(todas.estado, 200);
    assert.equal(todas.json.length, 33);
    assert.deepEqual(co.json, todas.json);
    const ve = await pedir(ctx, '/api/v1/ubicaciones?pais=VE');
    assert.equal(ve.estado, 200);
    assert.deepEqual(ve.json, []);
  });
});
