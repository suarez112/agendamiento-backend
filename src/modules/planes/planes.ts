import { Router } from 'express';
import type { Consultable } from '../../db/pool.js';
import { MAX_ADMINS_SIN_ATENDER, PLANES, precioPara, profesionalesHastaNivel } from '../../config/planes.js';
import { tarifaVigente } from '../tarifas/tarifas.js';

// Cobro por profesional, niveles y lo que cuesta cada cantidad de profesionales, con la tarifa vigente.
// Es la misma función que usan las órdenes de pago: /planes y una orden nueva siempre dan el mismo número.
export const resumenDePlanes = async (db: Consultable) => {
  const tarifa = await tarifaVigente(db);
  return {
    moneda: 'COP',
    precioPrimerProfesional: tarifa.precioPrimerProfesional,
    precioProfesionalAdicional: tarifa.precioProfesionalAdicional,
    maximoProfesionales: tarifa.maxProfesionales,
    maximoAdminsSinAtender: MAX_ADMINS_SIN_ATENDER,
    descuentoAnual: tarifa.descuentoAnual,
    // Mínimo de un cargo proporcional al agregar un profesional a mitad del periodo (tarifa vigente)
    cargoMinimo: tarifa.cargoProporcionalMinimo,
    niveles: PLANES.map((p) => ({ id: p.id, nombre: p.nombre, profesionalesDesde: p.personasDesde, profesionalesHasta: profesionalesHastaNivel(p, tarifa.maxProfesionales) })),
    precios: Array.from({ length: tarifa.maxProfesionales }, (_, i) => ({
      profesionales: i + 1,
      mensual: precioPara(tarifa, i + 1, 'mensual'),
      anual: precioPara(tarifa, i + 1, 'anual'),
    })),
  };
};

// GET /api/v1/planes (público)
export const crearRutasPlanes = (db: Consultable) => {
  const rutas = Router();
  rutas.get('/', async (_req, res) => {
    res.json(await resumenDePlanes(db));
  });
  return rutas;
};
