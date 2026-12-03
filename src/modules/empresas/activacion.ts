import type pg from 'pg';
import { type Periodo, planParaPersonas, precioPara, type Tarifa } from '../../config/planes.js';
import { tarifaVigente } from '../tarifas/tarifas.js';
import { contarEquipoCobrable, marcarCargosPagados } from './cobro.js';

export type { Periodo };
// Origen de una activación nueva. 'manual' = el superadmin registró un pago fuera de la pasarela (transferencia,
// efectivo o cortesía) desde el panel. Las filas 'manual' de antes (flujo retirado) no tienen método de pago.
export type OrigenActivacion = 'panel' | 'comando' | 'pasarela' | 'manual';

// Lo que realmente se cobró (pasarela): profesionales cubiertos, precio pagado y la tarifa con la que se calculó la
// orden (null en órdenes anteriores al historial de tarifas). Sin esto, salen del equipo de hoy y de la tarifa vigente.
export type PagoRecibido = { profesionales: number; precio: number; tarifaId: string | null };

// Métodos de pago que el superadmin puede registrar a mano (nunca 'wompi': ese lo registra la pasarela)
export const METODOS_PAGO_MANUAL = ['transferencia', 'efectivo', 'cortesia'] as const;
export type MetodoPagoManual = (typeof METODOS_PAGO_MANUAL)[number];

// Cómo se cobró una activación registrada desde el panel. Todo opcional: sin método es el comportamiento de antes.
export type RegistroPago = {
  metodoPago?: MetodoPagoManual;
  montoCobrado?: number;
  referenciaPago?: string;
  registradoPor?: string;
};

// Deja la empresa 'activa' con el plan de hoy (fecha en la zona del negocio). El precio sale de los
// profesionales que atienden clientes en este momento (mínimo uno) y el nivel, de ese número.
// Pagar el plan también deja pagados los cargos proporcionales pendientes: el equipo actual ya va incluido.
// El plan dura 1 mes o 1 año contados desde:
// - el fin de la prueba, si paga durante la prueba (no pierde los días gratis que le quedaban;
//   se guardan en dias_prueba_sumados),
// - el fin del plan actual, si renueva antes de que venza (no pierde días),
// - hoy, en cualquier otro caso.
// Debe correr dentro de una transacción: bloquea la fila de la empresa mientras decide.
// Cada activación queda en el historial (activaciones_plan) con el precio de ese momento y los
// profesionales que cubría, para estimar los ingresos. Devuelve false si la empresa no existe.
export const activarPlanEmpresa = async (
  tx: pg.PoolClient,
  empresaId: string,
  periodo: Periodo,
  origen: OrigenActivacion = 'comando',
  pago?: PagoRecibido,
  registroPago: RegistroPago = {},
  // Sin pago de la pasarela: la tarifa con que se calcula el precio (la que se le mostró a quien confirma). Sin ella, la vigente.
  tarifaMostrada?: Tarifa,
): Promise<boolean> => {
  const existe = (await tx.query('SELECT 1 FROM empresas WHERE id = $1 FOR UPDATE', [empresaId])).rowCount;
  if (!existe) return false;
  const { cobrados } = await contarEquipoCobrable(tx, empresaId);
  const profesionales = pago?.profesionales ?? Math.max(cobrados, 1);
  // El precio de lista sale de UNA tarifa y queda amarrado a ella (tarifa_id)
  const tarifa = pago ? null : (tarifaMostrada ?? (await tarifaVigente(tx)));
  const precio = pago ? pago.precio : precioPara(tarifa!, profesionales, periodo);
  const tarifaId = pago ? pago.tarifaId : tarifa!.id;
  await tx.query(
    `UPDATE empresas e
     SET estado_suscripcion = 'activa',
         plan_suscripcion = $2::varchar,
         fecha_pago = hoy.fecha,
         plan_equipo = $3::varchar,
         profesionales_pagados = $4::int,
         suscripcion_fin = (
           GREATEST(hoy.fecha, CASE e.estado_suscripcion
                                 WHEN 'activa' THEN e.suscripcion_fin
                                 WHEN 'trial' THEN (e.trial_ends_at AT TIME ZONE e.zona_horaria)::date
                               END)
           + CASE $2::varchar WHEN 'mensual' THEN interval '1 month' ELSE interval '1 year' END
         )::date,
         dias_prueba_sumados = CASE e.estado_suscripcion
                                 WHEN 'trial' THEN GREATEST((e.trial_ends_at AT TIME ZONE e.zona_horaria)::date - hoy.fecha, 0)
                                 WHEN 'activa' THEN e.dias_prueba_sumados
                               END
     FROM (SELECT (now() AT TIME ZONE zona_horaria)::date AS fecha FROM empresas WHERE id = $1) hoy
     WHERE e.id = $1`,
    [empresaId, periodo, planParaPersonas(profesionales).id, profesionales],
  );
  // Con un pago de la pasarela, los cargos pendientes solo quedan cubiertos si lo pagado alcanza para el equipo de hoy
  if (profesionales >= cobrados) await marcarCargosPagados(tx, empresaId, 'activacion');
  const final = (
    await tx.query<{ codigo_acceso: string; nombre: string; fecha: string }>(
      `SELECT codigo_acceso, nombre, to_char((now() AT TIME ZONE zona_horaria)::date, 'YYYY-MM-DD') AS fecha
       FROM empresas WHERE id = $1`,
      [empresaId],
    )
  ).rows[0];
  await tx.query(
    `INSERT INTO activaciones_plan (empresa_id, empresa_codigo, empresa_nombre, plan_equipo, periodo, precio, fecha, origen, profesionales,
                                    metodo_pago, monto_cobrado, referencia_pago, registrado_por, tarifa_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7::date, $8, $9, $10, $11, $12, $13, $14::bigint)`,
    [
      empresaId,
      final.codigo_acceso,
      final.nombre,
      planParaPersonas(profesionales).id,
      periodo,
      precio,
      final.fecha,
      origen,
      profesionales,
      registroPago.metodoPago ?? null,
      registroPago.montoCobrado ?? null,
      registroPago.referenciaPago ?? null,
      registroPago.registradoPor ?? null,
      tarifaId,
    ],
  );
  return true;
};
