/** The Campus procedures view. Buddy imports it; this connector no longer serves it. */
export const PROCEDURE_OBJECT = "w_procedures";

export const PROCEDURES_UNAVAILABLE =
  "Company procedures are not available through this connector.";

export function mentionsProcedures(sql: string): boolean {
  return sql.toLowerCase().includes(PROCEDURE_OBJECT);
}

export function isProcedureObject(name: string): boolean {
  return name.toLowerCase() === PROCEDURE_OBJECT;
}
