import { z } from 'zod';
import { aceptacionOpcional } from '../legal/legal.js';
import { esFechaReal, hora12AMinutos } from './horas.js';

const FALTAN_DATOS = 'Faltan datos para agendar la cita';
const FORMATO_INCORRECTO = 'La fecha o la hora tienen un formato incorrecto';

const texto = (mensaje: string) => z.string({ error: mensaje }).trim().min(1, mensaje);
const identificador = (mensaje: string) => texto(mensaje).max(64, mensaje);

// Indicativo del país (solo dígitos). Si no llega queda sin definir: en una cita se usa el del
// país del negocio y, donde no hay negocio (cuenta de cliente), el de Colombia (57)
export const esquemaIndicativo = z
  .union([z.string(), z.number()], { error: 'El indicativo del país no es válido' })
  .nullish()
  .transform((v) => (v == null ? undefined : String(v).replace(/\D/g, '')))
  .refine((v) => v === undefined || /^\d{1,4}$/.test(v), 'El indicativo del país no es válido');

export const esquemaCrearCita = z.object(
  {
    empresaId: identificador(FALTAN_DATOS),
    barberoId: identificador(FALTAN_DATOS),
    servicioId: identificador(FALTAN_DATOS),
    fecha: texto(FALTAN_DATOS).refine(esFechaReal, FORMATO_INCORRECTO),
    hora: texto(FALTAN_DATOS).refine((h) => hora12AMinutos(h) !== null, FORMATO_INCORRECTO),
    // Obligatorios para el invitado. Un cliente con sesión usa los de su cuenta.
    nombre: texto(FALTAN_DATOS).max(100, 'El nombre es demasiado largo').optional(),
    // Se valida y se pasa a E.164 en el servicio, con el indicativo del país del negocio si no llega otro
    telefono: texto(FALTAN_DATOS).max(30, 'El teléfono no es válido').optional(),
    indicativo: esquemaIndicativo,
    // Política de Tratamiento de Datos y Términos y Condiciones
    ...aceptacionOpcional,
  },
  { error: FALTAN_DATOS },
);

export type DatosNuevaCita = z.output<typeof esquemaCrearCita>;

// Cita creada desde el panel por el personal. Cliente: uno existente (clienteId) o uno nuevo (nombre y teléfono).
// El negocio confirma que el cliente autorizó el tratamiento de sus datos.
export const SIN_AUTORIZACION_NEGOCIO =
  'Confirma que el cliente autorizó el tratamiento de sus datos en "autorizacion_registrada_por_negocio"';

export const esquemaCrearCitaPanel = z.object(
  {
    // Un empleado solo puede agendar para sí mismo (la sesión lo decide); un administrador elige al profesional
    barberoId: identificador(FALTAN_DATOS).optional(),
    servicioId: identificador(FALTAN_DATOS),
    fecha: texto(FALTAN_DATOS).refine(esFechaReal, FORMATO_INCORRECTO),
    hora: texto(FALTAN_DATOS).refine((h) => hora12AMinutos(h) !== null, FORMATO_INCORRECTO),
    clienteId: identificador('El identificador del cliente no es válido').optional(),
    nombre: texto(FALTAN_DATOS).max(100, 'El nombre es demasiado largo').optional(),
    telefono: texto(FALTAN_DATOS).max(30, 'El teléfono no es válido').optional(),
    indicativo: esquemaIndicativo,
    autorizacion_registrada_por_negocio: z.literal(true, { error: SIN_AUTORIZACION_NEGOCIO }),
  },
  { error: FALTAN_DATOS },
);

export type DatosCitaPanel = z.output<typeof esquemaCrearCitaPanel>;

export const esquemaHorasOcupadas = z.object({
  empresaId: identificador('Falta el identificador del negocio'),
});

// Horas disponibles de un profesional para un servicio en una fecha
export const esquemaHorasDisponibles = z.object({
  empresaId: identificador('Falta el identificador del negocio'),
  barberoId: identificador('Falta el identificador del profesional'),
  servicioId: identificador('Falta el identificador del servicio'),
  fecha: texto('Falta la fecha').refine(esFechaReal, 'La fecha debe tener el formato AAAA-MM-DD'),
});

// Horas libres para agendar desde el panel: la empresa sale de la sesión
export const esquemaHorasPanel = z.object({
  barberoId: identificador('Falta el identificador del profesional').optional(),
  servicioId: identificador('Falta el identificador del servicio'),
  fecha: texto('Falta la fecha').refine(esFechaReal, 'La fecha debe tener el formato AAAA-MM-DD'),
});

export const esquemaIdCita = z.object({
  id: identificador('Identificador de cita inválido'),
});

// Nueva fecha y hora de una cita que el cliente reprograma (mismo formato que al reservar)
const FALTA_NUEVA_HORA = 'Envía la nueva fecha y hora de la cita';

export const esquemaReprogramarCita = z.object(
  {
    fecha: texto(FALTA_NUEVA_HORA).refine(esFechaReal, FORMATO_INCORRECTO),
    hora: texto(FALTA_NUEVA_HORA).refine((h) => hora12AMinutos(h) !== null, FORMATO_INCORRECTO),
  },
  { error: FALTA_NUEVA_HORA },
);
