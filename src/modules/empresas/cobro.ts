import { cargoProporcional, MAX_ADMINS_SIN_ATENDER, planParaPersonas, type Periodo, type Tarifa } from '../../config/planes.js';
import { ZONA_PLATAFORMA } from '../../config/plataforma.js';
import type { Consultable } from '../../db/pool.js';
import { errores } from '../../shared/errores.js';
import { registro } from '../../shared/registro.js';
import { buscarTarifa, tarifaVigente } from '../tarifas/tarifas.js';

// Cobro por profesional. Cobrados = integrantes activos que atienden clientes. Los administradores que no
// atienden no se cobran (hasta MAX_ADMINS_SIN_ATENDER por negocio). Ver src/config/planes.ts.

// pendientes = profesionales pendientes de pago (inactivos, con su orden de pago abierta) y atenciones pendientes de
// pago (integrantes activos que aún no atienden, con la orden de su cargo). No se cobran ni cuentan para el nivel
// hasta que se aprueba su pago, pero sí ocupan un lugar en el máximo de profesionales (validarTopes).
export type ConteoEquipo = { cobrados: number; adminsSinAtender: number; pendientes?: number };

export const contarEquipoCobrable = async (db: Consultable, empresaId: string): Promise<ConteoEquipo> => {
  const f = (
    await db.query<{ cobrados: number; admins_sin_atender: number; pendientes: number }>(
      `SELECT count(*) FILTER (WHERE activo AND atiende_clientes)::int AS cobrados,
              count(*) FILTER (WHERE activo AND NOT atiende_clientes AND es_admin)::int AS admins_sin_atender,
              count(*) FILTER (WHERE orden_pago_id IS NOT NULL)::int AS pendientes
       FROM barberos WHERE empresa_id = $1 AND (activo OR orden_pago_id IS NOT NULL)`,
      [empresaId],
    )
  ).rows[0];
  return { cobrados: f.cobrados, adminsSinAtender: f.admins_sin_atender, pendientes: f.pendientes };
};

// El máximo de profesionales sale de la tarifa vigente
export const mensajeMaximo = (maximo: number) =>
  `Un negocio puede tener hasta ${maximo} profesionales que atienden clientes. Para agregar a alguien más, quita primero a quien ya no trabaje en el negocio.`;
export const MENSAJE_MAXIMO_ADMINS = `Solo puedes tener hasta ${MAX_ADMINS_SIN_ATENDER} administradores que no atienden clientes.`;
export const MENSAJE_SOLO_ADMIN_SIN_ATENDER = 'Solo un administrador puede no atender clientes. Un empleado debe atender clientes.';

// Verifica los topes con el conteo ANTES del cambio y lo que el cambio suma a cada número (+1 o -1).
// El máximo de profesionales es el de la tarifa vigente (consulta la base: va con await). Los pendientes de pago
// ocupan su lugar: así dos invitaciones abiertas no pueden pasar juntas del máximo al aprobarse.
export const validarTopes = async (db: Consultable, antes: ConteoEquipo, cambio: { cobrados?: number; adminsSinAtender?: number }) => {
  const cobrados = cambio.cobrados ?? 0;
  const admins = cambio.adminsSinAtender ?? 0;
  if (cobrados > 0) {
    const { maxProfesionales } = await tarifaVigente(db);
    if (antes.cobrados + (antes.pendientes ?? 0) + cobrados > maxProfesionales) throw errores.conflicto(mensajeMaximo(maxProfesionales));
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

// Lo que se cobraría HOY si se agrega un profesional que atiende clientes. Es la vista previa de /funciones y
// también el cobro real de POST /equipo (cargoAlAgregar): un solo cálculo. Los pendientes de pago ocupan su puesto
// (k = cobrados + pendientes + 1), así cada invitación abierta paga el suyo. cargos trae solo el puesto nuevo
// (vacío si no se cobra nada: prueba, vencido o puesto ya pagado). null si la empresa no existe.
export const simularAgregarProfesional = async (db: Consultable, empresaId: string) => {
  const f = await leerCobro(db, empresaId);
  if (!f) return null;
  const { cobrados, pendientes = 0 } = await contarEquipoCobrable(db, empresaId);
  const k = cobrados + pendientes + 1;
  const calculo = await calcularCargos(db, empresaId, f, k);
  return { cobrados, planSuscripcion: f.plan_suscripcion, ...calculo, cargos: calculo.cargos.filter((c) => c.k === k) };
};

export type CargoAlAgregar = {
  k: number;
  monto: number;
  periodo: Periodo;
  diasRestantes: number;
  diasPeriodo: number;
  tarifaId: string;
};

// Cargo que se cobra por adelantado al agregar un profesional que atiende clientes; null = no se cobra nada.
// Debe correr con la empresa bloqueada (misma transacción que crea al profesional).
export const cargoAlAgregar = async (db: Consultable, empresaId: string): Promise<CargoAlAgregar | null> => {
  const s = await simularAgregarProfesional(db, empresaId);
  const cargo = s?.cargos[0];
  if (!s || !cargo || !s.periodo || !s.tarifa || cargo.monto <= 0) return null;
  return {
    k: cargo.k,
    monto: cargo.monto,
    periodo: s.periodo.plan,
    diasRestantes: s.periodo.diasRestantes,
    diasPeriodo: s.periodo.diasPeriodo,
    tarifaId: s.tarifa.id,
  };
};

// Única fórmula del nivel: los profesionales cobrados y, durante la prueba gratuita, el número de empleados del
// registro si es mayor. La usan reajustarCobro (nivel guardado) y nivelAlAgregar (nivel resultante de un alta).
const nivelSegun = (f: Pick<FilaCobro, 'estado_suscripcion' | 'numero_empleados'>, cobrados: number) =>
  planParaPersonas(Math.max(cobrados, f.estado_suscripcion === 'trial' ? f.numero_empleados : 0));

// Nivel que tendría el negocio al agregar a una persona: suma un profesional solo si atiende clientes (un
// administrador que no atiende no cambia el nivel). Un pendiente de pago se cuenta como si ya estuviera pagado:
// solo se activa cuando se aprueba ese pago. Debe correr con la empresa bloqueada (misma transacción que el alta).
export const nivelAlAgregar = async (db: Consultable, empresaId: string, conteo: ConteoEquipo, atiende: boolean) => {
  const f = await leerCobro(db, empresaId);
  if (!f) throw errores.noEncontrado('Establecimiento no encontrado');
  return nivelSegun(f, conteo.cobrados + (atiende ? 1 : 0));
};

// Debe correr dentro de la transacción que cambió al equipo, con la empresa bloqueada (FOR UPDATE):
// 1) recalcula el nivel con los profesionales cobrados (en la prueba, también el número de empleados del registro);
// 2) crea un cargo 'pendiente' por cada profesional por encima de lo ya pagado (calcularCargos).
//    Reemplazar a alguien sin pasar de lo ya pagado no cuesta. Quitar a alguien no devuelve nada.
export const reajustarCobro = async (db: Consultable, empresaId: string, barberoId: string | null = null) => {
  const f = await leerCobro(db, empresaId);
  if (!f) return;
  const { cobrados } = await contarEquipoCobrable(db, empresaId);
  const nivel = nivelSegun(f, cobrados);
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

// ---- Profesional pendiente de pago ----

export type OrdenDeCargo = {
  id: string;
  referencia: string;
  empresaId: string;
  barberoId: string;
  montoCentavos: number;
  periodo: Periodo;
  diasRestantes: number;
  diasPeriodo: number;
  k: number;
};

export type MotivoRevision = 'invitacion_cancelada' | 'profesional_ya_activo' | 'profesional_no_existe';

// La pasarela aprobó el cargo de un profesional pendiente (o de la atención pendiente de un integrante activo). Corre dentro de la transacción que bloqueó la orden
// (pagos.servicio.ts, aplicar) y bloquea después la empresa y al profesional (mismo orden que activarPlanEmpresa).
// Nunca activa ni cambia el plan. Si el profesional ya no está pendiente (invitación cancelada, ya activo por otra
// orden o no existe) no hace nada y devuelve el motivo: la orden queda "requiere revisión".
// Si cambiaron las condiciones (plan vencido, máximo alcanzado) lo activa igual, porque ya pagó, y deja aviso.
export const activarProfesionalPagado = async (
  db: Consultable,
  o: OrdenDeCargo,
): Promise<{ activado: true } | { activado: false; motivo: MotivoRevision }> => {
  await db.query('SELECT id FROM empresas WHERE id = $1 FOR UPDATE', [o.empresaId]);
  const b = (
    await db.query<{ activo: boolean; atiende_clientes: boolean; orden_pago_id: string | null }>(
      'SELECT activo, atiende_clientes, orden_pago_id::text AS orden_pago_id FROM barberos WHERE id = $1 AND empresa_id = $2 FOR UPDATE',
      [o.barberoId, o.empresaId],
    )
  ).rows[0];
  if (!b) return { activado: false, motivo: 'profesional_no_existe' };
  // Ya no está pendiente: si ya atiende (lo activó otra orden) es un pago repetido; si no, se canceló
  if (b.orden_pago_id === null) {
    return { activado: false, motivo: b.activo && b.atiende_clientes ? 'profesional_ya_activo' : 'invitacion_cancelada' };
  }
  // Sigue pendiente, pero con otra orden (esta se canceló o se reemplazó): no activa ni toca la orden vigente
  if (b.orden_pago_id !== o.id) return { activado: false, motivo: 'invitacion_cancelada' };

  const f = await leerCobro(db, o.empresaId);
  const { cobrados } = await contarEquipoCobrable(db, o.empresaId);
  const { maxProfesionales } = await tarifaVigente(db);
  const avisos: string[] = [];
  if (!f || f.estado_suscripcion !== 'activa' || f.dias_restantes === null || f.dias_restantes <= 0) avisos.push('plan_no_vigente');
  if (cobrados + 1 > maxProfesionales) avisos.push('maximo_profesionales');
  if (avisos.length) {
    registro.warn('cargo_aprobado_condiciones_cambiadas', { referencia: o.referencia, empresaId: o.empresaId, avisos });
  }

  // Profesional pendiente: queda activo. Atención pendiente (ya activo): empieza a atender clientes.
  await db.query(
    b.activo
      ? 'UPDATE barberos SET atiende_clientes = true, orden_pago_id = NULL WHERE id = $1'
      : 'UPDATE barberos SET activo = true, orden_pago_id = NULL WHERE id = $1',
    [o.barberoId],
  );
  // El puesto queda pagado solo ahora, con el pago aprobado. Si lo pagado ya cubre a los que atienden con él (p. ej. un
  // plan pagado para más profesionales mientras su cargo estaba pendiente), no se suma otro puesto.
  await db.query(
    `UPDATE empresas
     SET profesionales_pagados = CASE WHEN profesionales_pagados >= $2::int THEN profesionales_pagados ELSE profesionales_pagados + 1 END
     WHERE id = $1`,
    [o.empresaId, cobrados + 1],
  );
  await db.query(
    `INSERT INTO cargos (empresa_id, empresa_codigo, empresa_nombre, barbero_id, concepto, periodo, dias_restantes, dias_periodo,
                         monto, fecha, estado, fecha_pago, pagado_en, pagado_por, orden_pago_id)
     SELECT e.id, e.codigo_acceso, e.nombre, $2, $3, $4, $5, $6, $7, h.hoy, 'pagado', h.hoy, now(), 'pasarela', $8::bigint
     FROM empresas e CROSS JOIN (SELECT (now() AT TIME ZONE '${ZONA_PLATAFORMA}')::date AS hoy) h
     WHERE e.id = $1`,
    [
      o.empresaId,
      o.barberoId,
      `Profesional ${o.k} del plan ${o.periodo}: ${o.diasRestantes} de ${o.diasPeriodo} días (pago en línea)`,
      o.periodo,
      o.diasRestantes,
      o.diasPeriodo,
      o.montoCentavos / 100,
      o.id,
    ],
  );
  // Nivel con el profesional ya activo (no crea cargos: su puesto ya quedó pagado)
  await reajustarCobro(db, o.empresaId, o.barberoId);
  return { activado: true };
};
