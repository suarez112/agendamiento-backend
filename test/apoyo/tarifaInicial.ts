import type { Tarifa } from '../../src/config/planes.js';

// Los valores EXACTOS que tenía src/config/planes.ts antes del historial de tarifas (migración 039 los siembra).
// Las pruebas comparan contra estos números escritos a mano: si la tarifa sembrada cambia, deben fallar.
export const TARIFA_INICIAL: Tarifa = {
  id: '1',
  precioPrimerProfesional: 35000,
  precioProfesionalAdicional: 25000,
  descuentoAnual: 0.1,
  cargoProporcionalMinimo: 10000,
  maxProfesionales: 10,
  vigenteDesde: new Date('2000-01-01T00:00:00Z'),
};
