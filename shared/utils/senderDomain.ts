export function applySenderDomain(email: string, domain: string): string {
  const at = email.lastIndexOf('@')
  if (at <= 0) return email
  return `${email.slice(0, at)}@${domain}`
}
