import { cargoProporcional, MAX_ADMINS_SIN_ATENDER, planParaPersonas, type Periodo, type Tarifa } from '../../config/planes.js';
import { ZONA_PLATAFORMA } from '../../config/plataforma.js';
import type { Consultable } from '../../db/pool.js';
import { errores } from '../../shared/errores.js';
import { buscarTarifa, tarifaVigente } from '../tarifas/tarifas.js';

// Cobro por profesional. Cobrados = integrantes activos que atienden clientes. Los administradores que no
// atienden no se cobran (hasta MAX_ADMINS_SIN_ATENDER por negocio). Ver src/config/planes.ts.

export type ConteoEquipo = { cobrados: number; adminsSinAtender: number };

export const contarEquipoCobrable = async (db: Consultable, empresaId: string): Promise<ConteoEquipo> => {
  const f = (
    await db.query<{ cobrados: number; admins_sin_atender: number }>(
      `SELECT count(*) FILTER (WHERE atiende_clientes)::int AS cobrados,
              count(*) FILTER (WHERE NOT atiende_clientes AND es_admin)::int AS admins_sin_atender
       FROM barberos WHERE empresa_id = $1 AND activo`,
      [empresaId],
    )
  ).rows[0];
  return { cobrados: f.cobrados, adminsSinAtender: f.admins_sin_atender };
};

// El máximo de profesionales sale de la tarifa vigente
export const mensajeMaximo = (maximo: number) =>
  `Un negocio puede tener hasta ${maximo} profesionales que atienden clientes. Para agregar a alguien más, quita primero a quien ya no trabaje en el negocio.`;
export const MENSAJE_MAXIMO_ADMINS = `Solo puedes tener hasta ${MAX_ADMINS_SIN_ATENDER} administradores que no atienden clientes.`;
export const MENSAJE_SOLO_ADMIN_SIN_ATENDER = 'Solo un administrador puede no atender clientes. Un empleado debe atender clientes.';

// Verifica los topes con el conteo ANTES del cambio y lo que el cambio suma a cada número (+1 o -1).
// El máximo de profesionales es el de la tarifa vigente (consulta la base: va con await).
export const validarTopes = async (db: Consultable, antes: ConteoEquipo, cambio: { cobrados?: number; adminsSinAtender?: number }) => {
  const cobrados = cambio.cobrados ?? 0;
  const admins = cambio.adminsSinAtender ?? 0;
  if (cobrados > 0) {
    const { maxProfesionales } = await tarifaVigente(db);
    if (antes.cobrados + cobrados > maxProfesionales) throw errores.conflicto(mensajeMaximo(maxProfesionales));
  }
  if (admins > 0 && antes.adminsSinAtender + admins > MAX_ADMINS_SIN_ATENDER) {
    throw errores.conflicto(MENSAJE_MAXIMO_ADMINS);
  }
};

// Tarifa con la que el negocio pagó su periodo en curso: la de su última activación. Las activaciones anteriores al
// historial de tarifas (o una tarifa que no se encuentre) usan la vigente.
export const tarifaDelPeriodo = async (db: Consultable, empresaId: string): Promise<Tarifa> => {
  const ultima = (
    await db.query<{ tarifa_id: string | null }>(
      `SELECT tarifa_id::text AS tarifa_id FROM activaciones_plan WHERE empresa_id = $1 ORDER BY creado_en DESC, id DESC LIMIT 1`,
      [empresaId],
    )
  ).rows[0];
  return (ultima?.tarifa_id ? await buscarTarifa(db, ultima.tarifa_id) : null) ?? (await tarifaVigente(db));
};

type FilaCobro = {
  codigo_acceso: string;
  nombre: string;
  estado_suscripcion: string;
  numero_empleados: number;
  plan_suscripcion: Periodo | null;
  pagados: number;
  dias_restantes: number | null;
  dias_periodo: number | null;
};

// Lo que hace falta para cobrar: periodo pagado, profesionales ya pagados y los días del periodo (zona del negocio)
const leerCobro = async (db: Consultable, empresaId: string) =>
  (
    await db.query<FilaCobro>(
      `SELECT e.codigo_acceso, e.nombre, e.estado_suscripcion, e.numero_empleados, e.plan_suscripcion,
              e.profesionales_pagados AS pagados,
              CASE WHEN e.estado_suscripcion = 'activa' THEN e.suscripcion_fin - h.hoy END AS dias_restantes,
              CASE WHEN e.estado_suscripcion = 'activa'
                   THEN e.suscripcion_fin - (e.suscripcion_fin - CASE e.plan_suscripcion WHEN 'anual' THEN interval '1 year' ELSE interval '1 month' END)::date
              END AS dias_periodo
       FROM empresas e
       CROSS JOIN LATERAL (SELECT (now() AT TIME ZONE e.zona_horaria)::date AS hoy) h
       WHERE e.id = $1`,
      [empresaId],
    )
  ).rows[0];

export type CargoCalculado = { k: number; monto: number };
export type CalculoCargos = {
  // Periodo pagado y vigente que se prorratea; null si no hay (prueba, vencido o activo antiguo sin fecha de fin)
  periodo: { plan: Periodo; diasRestantes: number; diasPeriodo: number } | null;
  tarifa: Tarifa | null;
  cargos: CargoCalculado[];
};

// ÚNICO cálculo de los cargos proporcionales: lo usan el cobro real (reajustarCobro) y la vista previa de /funciones.
// Con el plan pagado y vigente, cada profesional por encima de lo ya pagado (puestos pagados+1 … cobrados) paga
// su puesto proporcional a los días que faltan, con el cargo mínimo. Tarifa: la de la última activación del negocio
// (con la que pagó el periodo); si esa activación es anterior al historial de tarifas, la vigente.
const calcularCargos = async (db: Consultable, empresaId: string, f: FilaCobro, cobrados: number): Promise<CalculoCargos> => {
  if (!f.plan_suscripcion || !f.dias_periodo || f.dias_restantes === null || f.dias_restantes <= 0) {
    return { periodo: null, tarifa: null, cargos: [] };
  }
  const periodo = { plan: f.plan_suscripcion, diasRestantes: f.dias_restantes, diasPeriodo: f.dias_periodo };
  const tarifa = await tarifaDelPeriodo(db, empresaId);
  const cargos: CargoCalculado[] = [];
  for (let k = f.pagados + 1; k <= cobrados; k++) {
    cargos.push({ k, monto: cargoProporcional(tarifa, k, periodo.plan, periodo.diasRestantes, periodo.diasPeriodo) });
  }
  return { periodo, tarifa, cargos };
};

// Vista previa: lo que se cobraría HOY si se agrega un profesional que atiende clientes (mismo cálculo que el cobro real).
// null si la empresa no existe.
export const simularAgregarProfesional = async (db: Consultable, empresaId: string) => {
  const f = await leerCobro(db, empresaId);
  if (!f) return null;
  const { cobrados } = await contarEquipoCobrable(db, empresaId);
  return { cobrados, planSuscripcion: f.plan_suscripcion, ...(await calcularCargos(db, empresaId, f, cobrados + 1)) };
};

// Debe correr dentro de la transacción que cambió al equipo, con la empresa bloqueada (FOR UPDATE):
// 1) recalcula el nivel con los profesionales cobrados (en la prueba, también el número de empleados del registro);
// 2) crea un cargo 'pendiente' por cada profesional por encima de lo ya pagado (calcularCargos).
//    Reemplazar a alguien sin pasar de lo ya pagado no cuesta. Quitar a alguien no devuelve nada.
export const reajustarCobro = async (db: Consultable, empresaId: string, barberoId: string | null = null) => {
  const f = await leerCobro(db, empresaId);
  if (!f) return;
  const { cobrados } = await contarEquipoCobrable(db, empresaId);
  const nivel = planParaPersonas(Math.max(cobrados, f.estado_suscripcion === 'trial' ? f.numero_empleados : 0));
  await db.query('UPDATE empresas SET plan_equipo = $2 WHERE id = $1', [empresaId, nivel.id]);

  const { periodo, cargos } = await calcularCargos(db, empresaId, f, cobrados);
  if (!periodo || cargos.length === 0) return;
  for (const { k, monto } of cargos) {
    await db.query(
      `INSERT INTO cargos (empresa_id, empresa_codigo, empresa_nombre, barbero_id, concepto, periodo, dias_restantes, dias_periodo, monto, fecha)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, (now() AT TIME ZONE '${ZONA_PLATAFORMA}')::date)`,
      [
        empresaId,
        f.codigo_acceso,
        f.nombre,
        barberoId,
        `Profesional ${k} del plan ${periodo.plan}: ${periodo.diasRestantes} de ${periodo.diasPeriodo} días`,
        periodo.plan,
        periodo.diasRestantes,
        periodo.diasPeriodo,
        monto,
      ],
    );
  }
  await db.query('UPDATE empresas SET profesionales_pagados = $2 WHERE id = $1', [empresaId, cobrados]);
};

// Marca como pagados los cargos pendientes de una empresa (o uno solo). Devuelve los que cambió.
export const marcarCargosPagados = async (
  db: Consultable,
  empresaId: string,
  pagadoPor: 'comando' | 'activacion' | 'panel',
  cargoId?: string,
) =>
  (
    await db.query<{ id: string; concepto: string; monto: string }>(
      `UPDATE cargos
       SET estado = 'pagado', pagado_en = now(), fecha_pago = (now() AT TIME ZONE '${ZONA_PLATAFORMA}')::date, pagado_por = $2
       WHERE empresa_id = $1 AND estado = 'pendiente' AND ($3::bigint IS NULL OR id = $3::bigint)
       RETURNING id, concepto, monto`,
      [empresaId, pagadoPor, cargoId ?? null],
    )
  ).rows;
