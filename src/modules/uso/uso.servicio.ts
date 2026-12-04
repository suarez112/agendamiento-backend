import type pg from 'pg';
import { PLANES } from '../../config/planes.js';
import { ZONA_PLATAFORMA } from '../../config/plataforma.js';
import { errores } from '../../shared/errores.js';
import { aIsoEnZona } from '../../shared/zonaHoraria.js';
import { registrarActividad } from '../superadmin/superadmin.repositorio.js';
import * as repositorio from './uso.repositorio.js';

type Sesion = { id: string; correo: string };
type Pagina = { pagina: number; limite: number };

const MAX_MESES_SERIE = 60;

const nivelDe = (id: string) => {
  const plan = PLANES.find((p) => p.id === id);
  return { id, nombre: plan?.nombre ?? id };
};

const mesesEntre = (desde: string, hasta: string) => {
  const [ad, md] = desde.split('-').map(Number);
  const [ah, mh] = hasta.split('-').map(Number);
  return (ah - ad) * 12 + (mh - md) + 1;
};

const mesMenos = (mes: string, n: number) => {
  const [a, m] = mes.split('-').map(Number);
  const total = a * 12 + (m - 1) - n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
};

const porProfesionalDe = (filas: repositorio.FilaCitasProfesional[]) =>
  filas.map((f) => ({ barberoId: f.barbero_id, nombre: f.nombre, citas: f.citas }));

const cifras = (f: repositorio.FilaSerie) => ({
  mes: f.mes,
  // null = no se midió ese mes (meses reconstruidos: el equipo solo se mide desde que existe la foto diaria)
  admins: f.admins,
  empleados: f.empleados,
  profesionalesCobrados: f.profesionales_cobrados,
  citasCreadas: f.citas_creadas,
  citasPanel: f.citas_panel,
  citasCliente: f.citas_cliente,
  citasCompletadas: f.citas_completadas,
  clientesNuevos: f.clientes_nuevos,
});

// Mes en curso de la plataforma (zona ZONA_PLATAFORMA), AAAA-MM
const mesActualDeLaPlataforma = async (pool: pg.Pool) => {
  return (await pool.query<{ mes: string }>(`SELECT to_char(now() AT TIME ZONE $1, 'YYYY-MM') AS mes`, [ZONA_PLATAFORMA])).rows[0].mes;
};

// Solo cifras por negocio: ninguna respuesta trae nombres ni teléfonos de clientes (el nombre de un profesional es del equipo)
export const crearServicioUso = ({ pool }: { pool: pg.Pool }) => ({
  async listar(
    sesion: Sesion,
    filtros: { mes?: string; nivel?: string; estado?: string; orden: repositorio.Orden },
    { pagina, limite }: Pagina,
  ) {
    const mes = filtros.mes ?? (await mesActualDeLaPlataforma(pool));
    const filas = await repositorio.listarUso(pool, {
      mes,
      nivel: filtros.nivel,
      estado: filtros.estado,
      orden: filtros.orden,
      limite,
      desplazamiento: (pagina - 1) * limite,
    });
    const porProfesional = await repositorio.citasPorProfesional(pool, filas.map((f) => f.empresa_id), mes, mes);
    await registrarActividad(pool, {
      superadminId: sesion.id,
      superadminCorreo: sesion.correo,
      accion: 'consultar_uso',
      detalle: { mes, nivel: filtros.nivel ?? null, estado: filtros.estado ?? null, orden: filtros.orden, pagina },
    });
    return {
      mes,
      total: filas[0]?.total ?? 0,
      pagina,
      limite,
      datos: filas.map((f) => ({
        negocio: { id: f.empresa_id, nombre: f.nombre, codigoAcceso: f.codigo_acceso, nivel: nivelDe(f.plan_equipo), estado: f.estado },
        ...cifras(f),
        porProfesional: porProfesionalDe(porProfesional.filter((p) => p.empresa_id === f.empresa_id)),
        // Profesionales cobrados (activos y que atienden clientes) sin citas, sin contar canceladas, en los últimos 30 días
        profesionalesCobradosSinCitas30d: f.sin_citas_30d,
        ultimoAcceso: f.ultimo_acceso ? aIsoEnZona(f.ultimo_acceso, f.zona_horaria) : null,
        actualizadoEn: aIsoEnZona(f.actualizado_en, f.zona_horaria),
        zonaHoraria: f.zona_horaria,
      })),
    };
  },

  async detalle(sesion: Sesion, empresaId: string, rango: { desde?: string; hasta?: string }) {
    const negocio = await repositorio.buscarNegocioUso(pool, empresaId);
    if (!negocio) throw errores.noEncontrado('Negocio no encontrado');
    // Sin fechas: los últimos 12 meses hasta el mes en curso del negocio
    const hasta = rango.hasta ?? negocio.mes_actual;
    const desde = rango.desde ?? mesMenos(hasta, 11);
    if (desde > hasta) throw errores.solicitudInvalida('El mes "desde" no puede ser posterior a "hasta"');
    if (mesesEntre(desde, hasta) > MAX_MESES_SERIE) throw errores.solicitudInvalida(`El rango no puede ser mayor que ${MAX_MESES_SERIE} meses`);

    const [serie, porProfesional] = await Promise.all([
      repositorio.serieDeUso(pool, empresaId, desde, hasta),
      repositorio.citasPorProfesional(pool, [empresaId], desde, hasta),
    ]);
    await registrarActividad(pool, {
      superadminId: sesion.id,
      superadminCorreo: sesion.correo,
      accion: 'consultar_uso',
      empresa: { id: negocio.empresa_id, codigo_acceso: negocio.codigo_acceso, nombre: negocio.nombre },
      detalle: { desde, hasta },
    });
    return {
      negocio: {
        id: negocio.empresa_id,
        nombre: negocio.nombre,
        codigoAcceso: negocio.codigo_acceso,
        nivel: nivelDe(negocio.plan_equipo),
        estado: negocio.estado,
      },
      desde,
      hasta,
      zonaHoraria: negocio.zona_horaria,
      profesionalesCobradosSinCitas30d: negocio.sin_citas_30d,
      ultimoAcceso: negocio.ultimo_acceso ? aIsoEnZona(negocio.ultimo_acceso, negocio.zona_horaria) : null,
      serie: serie.map((f) => ({
        ...cifras(f),
        porProfesional: porProfesionalDe(porProfesional.filter((p) => p.mes === f.mes)),
        equipoMedidoEn: f.equipo_medido_en ? aIsoEnZona(f.equipo_medido_en, negocio.zona_horaria) : null,
        actualizadoEn: aIsoEnZona(f.actualizado_en, negocio.zona_horaria),
      })),
    };
  },
});

export type ServicioUso = ReturnType<typeof crearServicioUso>;
