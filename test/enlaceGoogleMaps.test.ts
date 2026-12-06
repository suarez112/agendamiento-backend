import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { enlaceGoogleMaps } from '../src/modules/empresas/empresas.servicio.js';

// Sin pin, una dirección que no sirve para buscar en el mapa (una sola palabra sin números, o de menos de
// 5 caracteres) no da enlace: null, y la app oculta el botón.

type Perfil = Parameters<typeof enlaceGoogleMaps>[0];
const perfil = (direccion: string | null, coordenadas?: [string, string]) =>
  ({
    direccion,
    ciudad: 'BUCARAMANGA',
    departamento: 'SANTANDER',
    latitud: coordenadas?.[0] ?? null,
    longitud: coordenadas?.[1] ?? null,
  }) as unknown as Perfil;
const consulta = (url: string | null) => (url === null ? null : decodeURIComponent(new URL(url).searchParams.get('query') ?? ''));

describe('enlace de Google Maps', () => {
  test('sin pin, una sola palabra sin números no da enlace', () => {
    for (const direccion of ['Centro', '  Centro  ', 'Cabecera', 'Bucaramanga']) {
      assert.equal(enlaceGoogleMaps(perfil(direccion)), null, direccion);
    }
  });

  test('sin pin, una dirección de menos de 5 caracteres no da enlace (aunque tenga números o espacios)', () => {
    for (const direccion of ['', '   ', 'Cra', 'Cl 1', 'C 12', 'x']) {
      assert.equal(enlaceGoogleMaps(perfil(direccion)), null, JSON.stringify(direccion));
    }
    assert.equal(enlaceGoogleMaps(perfil(null)), null);
  });

  test('sin pin, una dirección útil sí da enlace con la dirección, el municipio y el departamento', () => {
    assert.equal(consulta(enlaceGoogleMaps(perfil('Cra 5 #3'))), 'Cra 5 #3, BUCARAMANGA, SANTANDER');
    assert.equal(consulta(enlaceGoogleMaps(perfil('Calle 10 # 20-30'))), 'Calle 10 # 20-30, BUCARAMANGA, SANTANDER');
    assert.equal(consulta(enlaceGoogleMaps(perfil('Calle10'))), 'Calle10, BUCARAMANGA, SANTANDER', 'una palabra con números sirve');
    assert.equal(consulta(enlaceGoogleMaps(perfil('Centro Comercial'))), 'Centro Comercial, BUCARAMANGA, SANTANDER', 'dos palabras sirven');
    assert.equal(
      enlaceGoogleMaps(perfil('Cra 5 #3')),
      'https://www.google.com/maps/search/?api=1&query=Cra%205%20%233%2C%20BUCARAMANGA%2C%20SANTANDER',
    );
  });

  test('con pin siempre da enlace con las coordenadas, aunque la dirección no sirva', () => {
    for (const direccion of ['Centro', 'x', null]) {
      assert.equal(
        enlaceGoogleMaps(perfil(direccion, ['7.119349', '-73.122741'])),
        'https://www.google.com/maps/search/?api=1&query=7.119349%2C-73.122741',
      );
    }
  });
});
