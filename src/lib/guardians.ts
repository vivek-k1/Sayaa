export interface GuardianContact {
  name: string;
  phone: string;
}

export function guardianPhones(contacts: GuardianContact[]): string[] {
  return contacts.map((item) => item.phone.trim()).filter(Boolean);
}

export function sanitizeContacts(value: unknown): GuardianContact[] {
  if (!Array.isArray(value)) return [];
  const contacts: GuardianContact[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const record = item as { name?: unknown; phone?: unknown };
    const phone = typeof record.phone === "string" ? record.phone.trim().slice(0, 20) : "";
    if (!phone) continue;
    const name = typeof record.name === "string" ? record.name.trim().slice(0, 40) : "";
    contacts.push({ name, phone });
    if (contacts.length === 3) break;
  }
  return contacts;
}
