import type { Consultable } from '../../db/pool.js';
import { DIAS_POR_VENCER, ESTADOS_NEGOCIO, NEGOCIOS } from '../superadmin/superadmin.repositorio.js';

// Uso mensual por negocio (tabla uso_mensual, migración 040). Solo cifras: ninguna consulta de este archivo
// devuelve nombres ni teléfonos de clientes.

export { ESTADOS_NEGOCIO };

// Primer día del mes en que cae el instante $1 en la zona del negocio (alias "e" o "n")
const mesDe = (alias: string) => `date_trunc('month', $1::timestamptz AT TIME ZONE ${alias}.zona_horaria)::date`;

export type RangoDeMeses = {
  // Instante de referencia (el mes en curso depende de la zona de cada negocio)
  ahora: Date;
  // Meses hacia atrás desde el mes en curso (0 = este mes); null = desde el mes en que se registró el negocio
  desdeMesesAtras: number | null;
  hastaMesesAtras: number;
};

// Recalcula las cifras de citas y clientes de cada negocio con created_at / completada_en, en la zona de cada negocio.
// Sirve para la tarea diaria (mes en curso y el anterior) y para reconstruir los meses pasados. Repetirla da el mismo
// resultado (upsert por empresa y mes) y nunca toca las cifras del equipo: esas no se pueden reconstruir.
//
// "Panel" = la cita tiene la autorización registrada por el negocio (canal registro_negocio, ver "Crear citas desde el
// panel"); el resto son reservas de clientes (invitado o con cuenta).
export const recalcularCitasYClientes = async (db: Consultable, r: RangoDeMeses) =>
  (
    await db.query(
      `WITH meses AS (
         SELECT e.id AS empresa_id, e.zona_horaria, m::date AS mes
         FROM empresas e
         CROSS JOIN LATERAL (
           SELECT date_trunc('month', COALESCE(e.created_at, (SELECT min(c.created_at) FROM citas c WHERE c.empresa_id = e.id), $1::timestamptz)
                                       AT TIME ZONE e.zona_horaria) AS registro
         ) reg
         CROSS JOIN LATERAL generate_series(
           GREATEST(
             CASE WHEN $2::int IS NULL THEN reg.registro ELSE ${mesDe('e')} - make_interval(months => $2::int) END,
             reg.registro
           ),
           ${mesDe('e')} - make_interval(months => $3::int),
           interval '1 month'
         ) m
       )
       INSERT INTO uso_mensual (empresa_id, mes, citas_creadas, citas_panel, citas_cliente, citas_completadas, clientes_nuevos)
       SELECT m.empresa_id, m.mes,
              ci.creadas, ci.panel, ci.creadas - ci.panel, co.completadas, cl.nuevos
       FROM meses m
       CROSS JOIN LATERAL (
         SELECT count(*)::int AS creadas,
                (count(*) FILTER (WHERE EXISTS (
                   SELECT 1 FROM auditoria_autorizaciones a WHERE a.cita_id = c.id AND a.canal = 'registro_negocio'
                )))::int AS panel
         FROM citas c
         WHERE c.empresa_id = m.empresa_id
           AND (c.created_at AT TIME ZONE m.zona_horaria) >= m.mes
           AND (c.created_at AT TIME ZONE m.zona_horaria) < m.mes + interval '1 month'
       ) ci
       CROSS JOIN LATERAL (
         SELECT count(*)::int AS completadas
         FROM citas c
         WHERE c.empresa_id = m.empresa_id AND c.estado = 'COMPLETADA'
           AND (c.completada_en AT TIME ZONE m.zona_horaria) >= m.mes
           AND (c.completada_en AT TIME ZONE m.zona_horaria) < m.mes + interval '1 month'
       ) co
       CROSS JOIN LATERAL (
         SELECT count(*)::int AS nuevos
         FROM clientes k
         WHERE k.empresa_id = m.empresa_id
           AND (k.created_at AT TIME ZONE m.zona_horaria) >= m.mes
           AND (k.created_at AT TIME ZONE m.zona_horaria) < m.mes + interval '1 month'
       ) cl
       ON CONFLICT (empresa_id, mes) DO UPDATE
         SET citas_creadas = EXCLUDED.citas_creadas, citas_panel = EXCLUDED.citas_panel, citas_cliente = EXCLUDED.citas_cliente,
             citas_completadas = EXCLUDED.citas_completadas, clientes_nuevos = EXCLUDED.clientes_nuevos, actualizado_en = now()`,
      [r.ahora, r.desdeMesesAtras, r.hastaMesesAtras],
    )
  ).rowCount ?? 0;

// Foto del equipo de hoy en la fila del mes en curso de cada negocio. Usa las mismas definiciones de la lista de
// negocios del superadmin (administradores, empleados y profesionales cobrados), así las cifras coinciden.
export const fotografiarEquipo = async (db: Consultable, ahora: Date) =>
  (
    await db.query(
      `INSERT INTO uso_mensual (empresa_id, mes, admins, empleados, profesionales_cobrados, equipo_medido_en)
       SELECT n.id, ${mesDe('n')}, n.administradores, n.empleados, n.cobrados, $1::timestamptz
       FROM ${NEGOCIOS}
       WHERE n.estado <> 'cancelado'
       ON CONFLICT (empresa_id, mes) DO UPDATE
         SET admins = EXCLUDED.admins, empleados = EXCLUDED.empleados, profesionales_cobrados = EXCLUDED.profesionales_cobrados,
             equipo_medido_en = EXCLUDED.equipo_medido_en, actualizado_en = now()`,
      [ahora],
    )
  ).rowCount ?? 0;

// ¿Ya se tomó la foto del equipo en las últimas 20 horas? (la tarea corre cada 15 minutos pero el uso se guarda una vez al día)
export const hayFotoReciente = async (db: Consultable, ahora: Date) =>
  (
    await db.query(
      `SELECT 1 FROM uso_mensual WHERE equipo_medido_en > $1::timestamptz - interval '20 hours' LIMIT 1`,
      [ahora],
    )
  ).rowCount === 1;

// ---- Lectura para el panel del superadmin ----

export const NIVELES = ['emprendedor', 'equipo', 'pro'] as const;

// Cada orden es una expresión fija de esta tabla: el texto que llega del cliente nunca se pega en el SQL
export const ORDENES = {
  citas: 'u.citas_creadas DESC',
  citas_panel: 'u.citas_panel DESC',
  citas_cliente: 'u.citas_cliente DESC',
  clientes_nuevos: 'u.clientes_nuevos DESC',
  profesionales: 'u.profesionales_cobrados DESC NULLS LAST',
  ultimo_acceso: 'acc.ultimo_acceso DESC NULLS LAST',
  nombre: 'n.nombre ASC',
} as const;
export type Orden = keyof typeof ORDENES;

export type FilaUso = {
  empresa_id: string;
  nombre: string;
  codigo_acceso: string;
  plan_equipo: string;
  estado: string;
  zona_horaria: string;
  mes: string;
  admins: number | null;
  empleados: number | null;
  profesionales_cobrados: number | null;
  citas_creadas: number;
  citas_panel: number;
  citas_cliente: number;
  citas_completadas: number;
  clientes_nuevos: number;
  actualizado_en: Date;
  equipo_medido_en: Date | null;
  ultimo_acceso: Date | null;
  sin_citas_30d: number;
};

const COLUMNAS_USO = `n.id AS empresa_id, n.nombre, n.codigo_acceso, n.plan_equipo, n.estado, n.zona_horaria,
  to_char(u.mes, 'YYYY-MM') AS mes, u.admins, u.empleados, u.profesionales_cobrados, u.citas_creadas, u.citas_panel,
  u.citas_cliente, u.citas_completadas, u.clientes_nuevos, u.actualizado_en, u.equipo_medido_en,
  acc.ultimo_acceso, sc.sin_citas_30d`;

// Último inicio de sesión correcto de cualquier cuenta del negocio (solo el instante) y profesionales cobrados que no
// tuvieron ninguna cita (sin contar canceladas) en los últimos 30 días, hoy incluido, en la zona del negocio
const UNIONES_USO = `
  CROSS JOIN LATERAL (
    SELECT max(t) AS ultimo_acceso FROM (
      SELECT max(b.ultimo_acceso_en) AS t FROM barberos b WHERE b.empresa_id = n.id
      UNION ALL
      SELECT max(x.ultimo_acceso_en) FROM usuarios x WHERE x.empresa_id = n.id
    ) a
  ) acc
  CROSS JOIN LATERAL (
    SELECT count(*)::int AS sin_citas_30d
    FROM barberos b
    WHERE b.empresa_id = n.id AND b.activo AND b.atiende_clientes
      AND NOT EXISTS (
        SELECT 1 FROM citas c
        WHERE c.barbero_id = b.id AND c.estado <> 'CANCELADA'
          AND c.fecha BETWEEN (now() AT TIME ZONE n.zona_horaria)::date - 29 AND (now() AT TIME ZONE n.zona_horaria)::date
      )
  ) sc`;

export type FiltrosUso = {
  mes: string;
  nivel?: string;
  estado?: string;
  orden: Orden;
  limite: number;
  desplazamiento: number;
};

export const listarUso = async (db: Consultable, f: FiltrosUso) =>
  (
    await db.query<FilaUso & { total: number }>(
      `SELECT ${COLUMNAS_USO}, count(*) OVER ()::int AS total
       FROM uso_mensual u
       JOIN ${NEGOCIOS} ON n.id = u.empresa_id
       ${UNIONES_USO}
       WHERE to_char(u.mes, 'YYYY-MM') = $1
         AND ($2::varchar IS NULL OR n.plan_equipo = $2)
         AND ($3::varchar IS NULL
              OR n.estado = $3
              OR ($3 = 'por_vencer' AND n.estado IN ('prueba', 'activo') AND n.dias IS NOT NULL AND n.dias <= $6::int))
       ORDER BY ${ORDENES[f.orden]}, n.nombre, n.id
       LIMIT $4 OFFSET $5`,
      [f.mes, f.nivel ?? null, f.estado ?? null, f.limite, f.desplazamiento, DIAS_POR_VENCER],
    )
  ).rows;

export type DatosNegocioUso = Pick<FilaUso, 'empresa_id' | 'nombre' | 'codigo_acceso' | 'plan_equipo' | 'estado' | 'zona_horaria' | 'ultimo_acceso' | 'sin_citas_30d'>;

export const buscarNegocioUso = async (db: Consultable, id: string) =>
  (
    await db.query<DatosNegocioUso & { mes_actual: string }>(
      `SELECT n.id AS empresa_id, n.nombre, n.codigo_acceso, n.plan_equipo, n.estado, n.zona_horaria,
              acc.ultimo_acceso, sc.sin_citas_30d,
              to_char(now() AT TIME ZONE n.zona_horaria, 'YYYY-MM') AS mes_actual
       FROM ${NEGOCIOS}
       ${UNIONES_USO}
       WHERE n.id = $1`,
      [id],
    )
  ).rows[0];

export type FilaSerie = Omit<FilaUso, 'empresa_id' | 'nombre' | 'codigo_acceso' | 'plan_equipo' | 'estado' | 'zona_horaria' | 'ultimo_acceso' | 'sin_citas_30d'>;

// Serie mensual de un negocio entre dos meses (AAAA-MM, ambos incluidos), del más antiguo al más reciente
export const serieDeUso = async (db: Consultable, empresaId: string, desde: string, hasta: string) =>
  (
    await db.query<FilaSerie>(
      `SELECT to_char(mes, 'YYYY-MM') AS mes, admins, empleados, profesionales_cobrados, citas_creadas, citas_panel,
              citas_cliente, citas_completadas, clientes_nuevos, actualizado_en, equipo_medido_en
       FROM uso_mensual
       WHERE empresa_id = $1 AND to_char(mes, 'YYYY-MM') BETWEEN $2 AND $3
       ORDER BY mes`,
      [empresaId, desde, hasta],
    )
  ).rows;

export type FilaCitasProfesional = { empresa_id: string; mes: string; barbero_id: string; nombre: string; citas: number };

// Citas creadas por profesional y mes (mes de la zona del negocio), para los negocios y el rango de meses indicados.
// Trae el nombre del profesional (del equipo, no de un cliente).
export const citasPorProfesional = async (db: Consultable, empresaIds: string[], desde: string, hasta: string) =>
  empresaIds.length === 0
    ? []
    : (
        await db.query<FilaCitasProfesional>(
          `SELECT c.empresa_id, to_char(date_trunc('month', c.created_at AT TIME ZONE e.zona_horaria), 'YYYY-MM') AS mes,
                  c.barbero_id, b.nombre, count(*)::int AS citas
           FROM citas c
           JOIN empresas e ON e.id = c.empresa_id
           JOIN barberos b ON b.id = c.barbero_id
           WHERE c.empresa_id = ANY($1::varchar[])
             AND to_char(date_trunc('month', c.created_at AT TIME ZONE e.zona_horaria), 'YYYY-MM') BETWEEN $2 AND $3
           GROUP BY c.empresa_id, 2, c.barbero_id, b.nombre
           ORDER BY c.empresa_id, 2, citas DESC, b.nombre, c.barbero_id`,
          [empresaIds, desde, hasta],
        )
      ).rows;
