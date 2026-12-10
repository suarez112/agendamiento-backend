import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { fechaEnDias } from './apoyo/baseDePrueba.js';
import {
  CLAVE_CLIENTE,
  type Contexto,
  iniciar,
  iniciarSesionCuenta,
  pedir,
  registrarCliente,
  reservaValida,
} from './apoyo/servidor.js';

// Con sesión de cliente manda el teléfono de la cuenta: el del cuerpo no puede rechazar la reserva
describe('reserva con cuenta de cliente y teléfono del cuerpo', () => {
  let ctx: Contexto;
  let token: string;
  let telefonoCuenta: string;

  before(async () => {
    ctx = await iniciar();
    const r = await registrarCliente(ctx, 'tel.cuenta@correo.com', CLAVE_CLIENTE);
    assert.equal(r.estado, 201, r.texto);
    telefonoCuenta = r.json.usuario.telefono;
    assert.match(telefonoCuenta, /^\+57\d+$/);
    const login = await iniciarSesionCuenta(ctx, 'tel.cuenta@correo.com', CLAVE_CLIENTE);
    token = login.json.token;
  });
  after(() => ctx.cerrar());

  const reservar = (cambios: Record<string, unknown>) =>
    pedir(ctx, '/api/v1/citas', { method: 'POST', body: reservaValida(cambios), token });

  test('un teléfono inválido en el cuerpo se ignora y la cita queda con el de la cuenta', async () => {
    const r = await reservar({ telefono: 'abc', fecha: fechaEnDias(2), hora: '08:00 AM' });
    assert.equal(r.estado, 201, r.texto);
    assert.equal(r.json.cita.telefono, telefonoCuenta);
  });

  test('un teléfono sobrante pero válido en el cuerpo tampoco cambia el de la cuenta', async () => {
    const r = await reservar({ telefono: '3009998877', fecha: fechaEnDias(2), hora: '09:00 AM' });
    assert.equal(r.estado, 201, r.texto);
    assert.equal(r.json.cita.telefono, telefonoCuenta);
  });

  test('un invitado con teléfono inválido sigue recibiendo 400', async () => {
    const r = await pedir(ctx, '/api/v1/citas', {
      method: 'POST',
      body: reservaValida({ telefono: 'abc', fecha: fechaEnDias(2), hora: '10:00 AM' }),
    });
    assert.equal(r.estado, 400);
    assert.deepEqual(r.json, { error: 'Número de teléfono no válido' });
  });
});
