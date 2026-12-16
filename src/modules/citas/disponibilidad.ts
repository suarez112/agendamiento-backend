// Cálculo de las horas en que un profesional puede recibir una cita. Funciones puras:
// trabajan con minutos desde la medianoche, sin base de datos ni Express.

// Cada cuántos minutos puede agendar un cliente (se elige por negocio)
export const INTERVALOS_MINUTOS = [10, 20, 30, 40, 50, 60];

// Un tramo de tiempo [inicio, fin) en minutos desde la medianoche. bloqueo: true si es un bloqueo del profesional
// (si no, es una cita). Las dos opciones son de cada bloqueo (migración 044; en una cita no aplican):
// * ofertaDesdeFin: true = tras este bloqueo se ofrece la hora en que termina; false (por defecto) = si termina
//   fuera de la malla, se ofrece desde la siguiente hora de la malla (los minutos sobrantes no se ofrecen).
// * permiteCruce: true = una cita puede empezar antes de este bloqueo y terminar dentro de él, como máximo cuando
//   termina; nunca empezar dentro.
export type Tramo = { inicio: number; fin: number; bloqueo?: boolean; ofertaDesdeFin?: boolean; permiteCruce?: boolean };

export type HoraDisponible = {
  inicio: number;
  // Queda pegada a la cita, bloqueo, apertura o cierre de al lado: no deja huecos (recomendada)
  pegada: boolean;
};

// Lo libre del horario del negocio una vez quitadas las citas y los bloqueos
export const huecosLibres = (apertura: number, cierre: number, ocupados: Tramo[]): Tramo[] => {
  const huecos: Tramo[] = [];
  let desde = apertura;
  for (const t of [...ocupados].sort((a, b) => a.inicio - b.inicio)) {
    if (t.inicio > desde) huecos.push({ inicio: desde, fin: Math.min(t.inicio, cierre) });
    desde = Math.max(desde, t.fin);
    if (desde >= cierre) break;
  }
  if (desde < cierre) huecos.push({ inicio: desde, fin: cierre });
  return huecos.filter((h) => h.fin > h.inicio);
};

type Entrada = {
  apertura: number;
  cierre: number;
  // Citas (no canceladas) y bloqueos del profesional ese día
  ocupados: Tramo[];
  // Duración del servicio elegido
  duracion: number;
  intervalo: number;
  // El servicio más corto que ofrece el negocio: un hueco menor no se podría vender
  servicioMasCorto: number;
  // No ofrecer horas anteriores a esta (para hoy: el momento actual)
  desde?: number;
  // false (panel del negocio): no se ocultan las horas que dejarían un hueco corto; las pegadas siguen marcadas
  ocultarHuecosCortos?: boolean;
};

// 1. Siempre se ofrecen las horas "pegadas" (si el servicio cabe completo): el inicio de
//    cada espacio libre (apertura o fin de una cita o bloqueo) y la hora en que el
//    servicio termina justo cuando empieza lo siguiente (otra cita, un bloqueo o el cierre).
// 2. En el resto del espacio libre se ofrecen las horas del intervalo (contadas desde la apertura), salvo las que
//    dejarían, antes o después del servicio, un hueco menor que el servicio más corto
//    (salvo en el panel del negocio, que las muestra todas).
export const calcularHoras = (e: Entrada): HoraDisponible[] => {
  const horas = new Map<number, boolean>();
  const agregar = (inicio: number, pegada: boolean) => horas.set(inicio, (horas.get(inicio) ?? false) || pegada);
  const ocultar = e.ocultarHuecosCortos ?? true;
  // La malla del intervalo cuenta desde la apertura del día (apertura 9:00 y 40 min: 9:00, 9:40, 10:20…), no desde
  // la medianoche. Con una apertura múltiplo del intervalo (8:00 con 30 min) da las mismas horas que la medianoche.
  const siguienteDeLaMalla = (m: number) => e.apertura + Math.ceil((m - e.apertura) / e.intervalo) * e.intervalo;

  for (const { inicio: desde, fin: hasta } of huecosLibres(e.apertura, e.cierre, e.ocupados)) {
    // Hasta dónde puede terminar una cita que empiece en este espacio: el inicio de lo que sigue (cita, bloqueo o
    // cierre) o, si ese bloqueo permite el cruce, su fin (sin pasar por encima de una cita, de otro bloqueo ni del
    // cierre: con dos bloqueos seguidos solo se entra en el primero, y solo si él lo permite)
    let limite = e.cierre;
    for (const t of e.ocupados) {
      if (t.inicio >= hasta) limite = Math.min(limite, t.bloqueo && t.permiteCruce ? t.fin : t.inicio);
    }
    const ultimo = limite - e.duracion; // la hora en que el servicio termina justo en el límite
    const ultimoSinCruce = hasta - e.duracion; // la hora en que termina justo cuando empieza lo siguiente
    const ultimoInicio = Math.min(ultimo, hasta - 1); // nunca se empieza dentro de lo que sigue

    // Malla normal: un espacio que empieza al terminar un bloqueo sin ofertaDesdeFin (no una cita ni la apertura) se
    // ofrece desde la siguiente hora de la malla; la hora en que termina solo se ofrece si ya cae en la malla. Si
    // varios bloqueos terminan a la vez, basta uno sin la opción para seguir la malla (gana el más estricto).
    const terminanAqui = e.ocupados.filter((t) => t.fin === desde);
    const sigueLaMalla =
      desde !== e.apertura &&
      terminanAqui.some((t) => t.bloqueo && !t.ofertaDesdeFin) &&
      !terminanAqui.some((t) => !t.bloqueo);
    const inicioOferta = sigueLaMalla ? siguienteDeLaMalla(desde) : desde;

    if (ultimoInicio < inicioOferta) continue;
    if (inicioOferta === desde) agregar(desde, true);
    if (ultimo <= ultimoInicio) agregar(ultimo, true);
    if (ultimoSinCruce >= inicioOferta) agregar(ultimoSinCruce, true);
    // Con cruce, el servicio también puede terminar justo donde empieza otra cita o bloqueo que se monta sobre el
    // bloqueo en que entra (bloqueos superpuestos): esa hora también es pegada
    for (const t of e.ocupados) {
      const inicio = t.inicio - e.duracion;
      if (t.inicio > hasta && t.inicio < limite && inicio >= inicioOferta && inicio <= ultimoInicio) agregar(inicio, true);
    }
    for (let inicio = siguienteDeLaMalla(inicioOferta); inicio <= ultimoInicio; inicio += e.intervalo) {
      // Lo que queda sin vender antes (desde donde se ofrece) y después (hasta el límite; 0 si la cita ya entra en el
      // bloqueo: lo que queda es tiempo bloqueado, no un hueco libre)
      const huecoAntes = inicio - inicioOferta;
      const huecoDespues = inicio + e.duracion >= hasta ? 0 : ultimo - inicio;
      const sirveAntes = !ocultar || huecoAntes === 0 || huecoAntes >= e.servicioMasCorto;
      const sirveDespues = !ocultar || huecoDespues === 0 || huecoDespues >= e.servicioMasCorto;
      if (sirveAntes && sirveDespues) agregar(inicio, false);
    }
  }

  return [...horas]
    .filter(([inicio]) => inicio >= (e.desde ?? 0))
    .sort(([a], [b]) => a - b)
    .map(([inicio, pegada]) => ({ inicio, pegada }));
};
