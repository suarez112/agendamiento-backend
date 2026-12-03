// Cobro por profesional y niveles automáticos, en pesos colombianos (COP).
// LOS PRECIOS NO ESTÁN AQUÍ: salen de la tarifa vigente (tabla tarifas, src/modules/tarifas/tarifas.ts), que el
// superadmin cambia sin tocar código. Estas funciones solo calculan con la tarifa que reciben.
// Se cobra por cada integrante activo que atiende clientes (incluida la cuenta de administración si activó
// "Yo también atiendo clientes"). Los administradores que no atienden no se cobran (hasta MAX_ADMINS_SIN_ATENDER).
// El precio anual sale solo: el mensual × 12 con el descuento anual de la tarifa.
// El nivel (Emprendedor, Equipo, Pro) sale solo de cuántos profesionales se cobran; sus funciones están
// en src/config/funciones.ts.

// Administradores que no atienden clientes (no se cobran) permitidos por negocio. No es un precio.
export const MAX_ADMINS_SIN_ATENDER = 2;

// Valores de una tarifa (una fila de la tabla tarifas). Precios y cargo mínimo en pesos enteros.
export type Tarifa = {
  id: string;
  precioPrimerProfesional: number;
  precioProfesionalAdicional: number;
  // Fracción: 0.1 = 10 %
  descuentoAnual: number;
  cargoProporcionalMinimo: number;
  maxProfesionales: number;
  vigenteDesde: Date;
};

// ÚNICO punto de redondeo del cobro: divide dos enteros y redondea a pesos enteros (mitad hacia arriba), con
// aritmética entera para que 0,1 o 0,15 de descuento no dejen errores de coma flotante.
export const dividirRedondeando = (numerador: number, denominador: number) => {
  if (!Number.isSafeInteger(numerador) || !Number.isSafeInteger(denominador) || numerador < 0 || denominador <= 0) {
    throw new Error('dividirRedondeando: se esperaban enteros no negativos');
  }
  return Math.floor((2 * numerador + denominador) / (2 * denominador));
};

// Pesos enteros a centavos enteros (lo que exige la pasarela)
export const aCentavos = (pesos: number) => {
  if (!Number.isSafeInteger(pesos) || pesos < 0) throw new Error('aCentavos: el monto debe ser un número entero de pesos');
  return pesos * 100;
};

// El descuento en diezmilésimas (0.1 → 1000): la tabla guarda hasta 4 decimales
const DIEZMIL = 10000;
const descuentoEnDiezmilesimas = (t: Tarifa) => Math.round(t.descuentoAnual * DIEZMIL);

// Comisión de la pasarela de pagos por transacción: porcentaje + valor fijo, y IVA sobre esa comisión
export const COMISION_PASARELA = { porcentaje: 0.0265, fijo: 700, iva: 0.19 } as const;

// Comisión estimada (con IVA) de cobrar una suma en una sola transacción
export const comisionPasarela = (bruto: number, transacciones = 1) =>
  Math.round((bruto * COMISION_PASARELA.porcentaje + COMISION_PASARELA.fijo * transacciones) * (1 + COMISION_PASARELA.iva));

// Niveles: "profesionalesDesde" y "cupo" (hasta) son el rango de profesionales cobrados de cada nivel
const DEFINICION = [
  { id: 'emprendedor', nombre: 'Emprendedor', personasDesde: 1, cupo: 1 },
  { id: 'equipo', nombre: 'Equipo', personasDesde: 2, cupo: 5 },
  { id: 'pro', nombre: 'Pro', personasDesde: 6, cupo: 10 },
] as const;

export type IdPlan = (typeof DEFINICION)[number]['id'];
export type Plan = (typeof DEFINICION)[number];
export type Periodo = 'mensual' | 'anual';

export const precioAnualDe = (t: Tarifa, precioMensual: number) =>
  dividirRedondeando(precioMensual * 12 * (DIEZMIL - descuentoEnDiezmilesimas(t)), DIEZMIL);

// Precio mensual del puesto k-ésimo (el 1.º es más caro que los adicionales)
export const precioPuestoMensual = (t: Tarifa, k: number) =>
  k <= 1 ? t.precioPrimerProfesional : t.precioProfesionalAdicional;

// Un negocio paga como mínimo un profesional
export const precioMensualPara = (t: Tarifa, profesionales: number) => {
  let total = 0;
  for (let k = 1; k <= Math.max(profesionales, 1); k++) total += precioPuestoMensual(t, k);
  return total;
};

export const precioPara = (t: Tarifa, profesionales: number, periodo: Periodo) => {
  const mensual = precioMensualPara(t, profesionales);
  return periodo === 'mensual' ? mensual : precioAnualDe(t, mensual);
};

// Precio de un solo puesto (el k-ésimo) en el periodo
export const precioPuesto = (t: Tarifa, k: number, periodo: Periodo) => {
  const mensual = precioPuestoMensual(t, k);
  return periodo === 'mensual' ? mensual : precioAnualDe(t, mensual);
};

// Cargo por agregar el puesto k-ésimo a mitad del periodo: proporcional a los días que faltan, con el mínimo de la tarifa
export const cargoProporcional = (t: Tarifa, k: number, periodo: Periodo, diasRestantes: number, diasPeriodo: number) =>
  Math.max(t.cargoProporcionalMinimo, dividirRedondeando(precioPuesto(t, k, periodo) * diasRestantes, diasPeriodo));

export const PLANES: readonly Plan[] = DEFINICION;

export const ID_PLANES = PLANES.map((p) => p.id) as [IdPlan, ...IdPlan[]];

export const buscarPlan = (id: string): Plan | undefined => PLANES.find((p) => p.id === id);

// Nivel que corresponde a esa cantidad de profesionales (con más de 10 se usa el más grande)
export const planParaPersonas = (personas: number): Plan =>
  PLANES.find((p) => p.cupo >= personas) ?? PLANES[PLANES.length - 1];

// Nivel que sigue (para invitar a subir); undefined si ya es el más grande
export const planSiguiente = (id: string): Plan | undefined => PLANES[PLANES.findIndex((p) => p.id === id) + 1];

// Posición del nivel de menor a mayor (para comparar niveles)
export const nivelDePlan = (id: string) => PLANES.findIndex((p) => p.id === id);

// Hasta cuántos profesionales llega un nivel. El último (Pro) llega al máximo de la tarifa: si el dueño sube el
// máximo a 15, Pro es "6 a 15" (planParaPersonas ya devuelve Pro con más de 10). Los demás niveles no cambian.
export const profesionalesHastaNivel = (plan: Plan, maxProfesionales: number) =>
  plan.id === PLANES[PLANES.length - 1].id ? Math.max(plan.personasDesde, maxProfesionales) : plan.cupo;
